import { AircraftSpec } from '../data/aircraft';
import { FlightState } from './aerodynamics';
import { DamageModelState } from './damage';
import { Vec3, clamp, qInvRotateVec, qRotateVec, v3Norm } from './math';

export interface ManualAxes {
  /** -1 (left) to +1 (right), 0 when idle */
  roll: number;
  /** -1 (nose down) to +1 (nose up), 0 when idle */
  pitch: number;
  /** -1 (yaw left) to +1 (yaw right), 0 when idle */
  yaw: number;
}

export interface InstructorOutput {
  roll: number;
  pitch: number;
  yaw: number;
}

/**
 * War Thunder Mouse Aim + Zero-Drift Bank-to-Turn Instructor.
 * - Rudder NEVER slams sideways to drift the plane; it cancels sideslip (turn coordination)
 *   and provides only subtle fine alignment within 8 degrees.
 * - Turns are executed authentically by rolling wing lift toward the target circle and pulling elevator.
 */
export class WarThunderInstructor {
  public aimDir: Vec3;

  constructor(initialDir: Vec3 = { x: 0, y: 0, z: -1 }) {
    this.aimDir = v3Norm(initialDir);
  }

  public syncToNose(state: FlightState): void {
    this.aimDir = v3Norm(qRotateVec(state.quat, { x: 0, y: 0, z: -1 }));
  }

  /**
   * Rotate world aimDir:
   * - yawDeltaRad > 0 moves aim RIGHT (clockwise viewed from above)
   * - pitchDeltaRad > 0 moves aim UP
   */
  public rotateAimByDelta(yawDeltaRad: number, pitchDeltaRad: number): void {
    const curPitch = Math.asin(clamp(this.aimDir.y, -0.995, 0.995));
    const curYaw = Math.atan2(this.aimDir.x, -this.aimDir.z); // 0 = -Z, +pi/2 = +X (right)
    const nextPitch = clamp(curPitch + pitchDeltaRad, -1.42, 1.42);
    const nextYaw = curYaw + yawDeltaRad;
    const cosP = Math.cos(nextPitch);
    this.aimDir = {
      x: Math.sin(nextYaw) * cosP,
      y: Math.sin(nextPitch),
      z: -Math.cos(nextYaw) * cosP,
    };
  }

  public update(
    state: FlightState,
    spec: AircraftSpec,
    damage: DamageModelState,
    manual: ManualAxes,
  ): InstructorOutput {
    const manualPitchActive = Math.abs(manual.pitch) > 0.05;
    const manualRollActive = Math.abs(manual.roll) > 0.05;
    const manualYawActive = Math.abs(manual.yaw) > 0.05;

    if (manualPitchActive || manualYawActive) {
      this.syncToNose(state);
    }

    const targetLocal = qInvRotateVec(state.quat, this.aimDir);
    const worldUpLocal = qInvRotateVec(state.quat, { x: 0, y: 1, z: 0 });
    const vBody = qInvRotateVec(state.quat, state.vel);

    const forwardDist = Math.max(0.05, -targetLocal.z);
    // Horizontal error: positive if target is to the RIGHT (+X)
    const yawErr = Math.atan2(targetLocal.x, forwardDist);
    // Vertical error: positive if target is UP (+Y) in body frame
    const pitchErr = Math.atan2(targetLocal.y, forwardDist);
    const totalAngleErr = Math.hypot(yawErr, pitchErr);

    // On ground before liftoff speed, keep wings level and steer gently with tailwheel/rudder
    if (state.isOnGround && state.iasKmh < 105) {
      return {
        roll: manualRollActive ? manual.roll : 0,
        pitch: manualPitchActive ? manual.pitch : clamp(pitchErr * 1.2, -0.2, 0.35),
        yaw: manualYawActive ? manual.yaw : clamp(yawErr * 1.4, -0.65, 0.65),
      };
    }

    // 1. Crisp Elevator Pull (body Y error -> positive pitch)
    let pitchCmd = clamp(pitchErr * 3.2 - state.angVel.x * 0.38, -1, 1);
    if (!manualPitchActive) {
      if (state.aoaDeg > spec.stallAngleDeg - 1.5 && pitchCmd > 0) {
        const margin = clamp((spec.stallAngleDeg - state.aoaDeg) / 2.0, -0.25, 1);
        pitchCmd = Math.min(pitchCmd, margin);
      }
      if (state.gLoad > spec.maxGLimit * 0.90 && pitchCmd > 0) {
        pitchCmd *= 0.22;
      }
    } else {
      pitchCmd = manual.pitch;
    }

    // 2. Authentic Bank-to-Turn Roll (aligns +Y lift vector into turn direction!)
    let rollCmd = 0;
    if (manualRollActive) {
      rollCmd = manual.roll;
    } else {
      const turnWeight = clamp((totalAngleErr - 0.045) * 4.5, 0, 1);
      // Lateral component in XY plane pointing toward target
      const lateralLen = Math.hypot(targetLocal.x, targetLocal.y);
      const turnUpX = lateralLen > 0.01 ? targetLocal.x / lateralLen : 0;
      const turnUpY = lateralLen > 0.01 ? clamp(targetLocal.y / lateralLen, -0.15, 1) : 1;

      const desiredUpX = worldUpLocal.x * (1 - turnWeight * 0.92) + turnUpX * turnWeight * 0.92;
      const desiredUpY = worldUpLocal.y * (1 - turnWeight * 0.72) + Math.max(0.08, turnUpY) * turnWeight * 0.72;

      const rollErr = Math.atan2(desiredUpX, Math.max(0.05, desiredUpY));
      rollCmd = clamp(rollErr * 2.4 + state.angVel.z * 0.36, -1, 1);

      if (damage.parts.wing_l.detached && !damage.parts.wing_r.detached) {
        rollCmd = clamp(rollCmd + 0.25, -1, 1);
      } else if (damage.parts.wing_r.detached && !damage.parts.wing_l.detached) {
        rollCmd = clamp(rollCmd - 0.25, -1, 1);
      }
    }

    // 3. Coordinated Turn Rudder: cancel sideslip beta (positive vBody.x -> yaw right to align nose!), plus fine aim
    let yawCmd = 0;
    if (manualYawActive) {
      yawCmd = manual.yaw;
    } else {
      const beta = Math.atan2(vBody.x, Math.max(12, -vBody.z));
      const slipCancel = beta * 3.2;
      const fineAim = Math.abs(yawErr) < 0.14 ? clamp(yawErr * 0.85, -0.18, 0.18) : 0;
      yawCmd = clamp(slipCancel + fineAim + state.angVel.y * 0.18, -0.45, 0.45);
    }

    return {
      roll: rollCmd,
      pitch: pitchCmd,
      yaw: yawCmd,
    };
  }
}
