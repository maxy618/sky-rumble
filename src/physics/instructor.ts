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
 * War Thunder Mouse Aim + Instructor controller.
 * - Direct keyboard overrides (W/S pitch, A/D roll, Q/E yaw) immediately take control.
 * - When mouse aim leads the nose, Instructor banks the wings into the turn so lift pulls
 *   the nose smoothly into the target circle, then levels out on alignment.
 */
export class WarThunderInstructor {
  public aimDir: Vec3;

  constructor(initialDir: Vec3 = { x: 0, y: 0, z: -1 }) {
    this.aimDir = v3Norm(initialDir);
  }

  public syncToNose(state: FlightState): void {
    this.aimDir = v3Norm(qRotateVec(state.quat, { x: 0, y: 0, z: -1 }));
  }

  public rotateAimByDelta(yawDeltaRad: number, pitchDeltaRad: number): void {
    // Rotate aimDir around world Y by yawDeltaRad, and pitch around aim-right
    const up = { x: 0, y: 1, z: 0 };
    // Right = aimDir x up
    const rx = this.aimDir.y * up.z - this.aimDir.z * up.y;
    const ry = this.aimDir.z * up.x - this.aimDir.x * up.z;
    const rz = this.aimDir.x * up.y - this.aimDir.y * up.x;
    const rLen = Math.hypot(rx, ry, rz) || 1;
    const right = { x: rx / rLen, y: ry / rLen, z: rz / rLen };

    // Apply small yaw and pitch rotations cleanly
    const curPitch = Math.asin(clamp(this.aimDir.y, -0.995, 0.995));
    const curYaw = Math.atan2(this.aimDir.x, -this.aimDir.z); // 0 = -Z, +pi/2 = +X
    const nextPitch = clamp(curPitch + pitchDeltaRad, -1.42, 1.42);
    const nextYaw = curYaw + yawDeltaRad;
    const cosP = Math.cos(nextPitch);
    this.aimDir = {
      x: Math.sin(nextYaw) * cosP,
      y: Math.sin(nextPitch),
      z: -Math.cos(nextYaw) * cosP,
    };
    void right;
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

    // If user steers manually in pitch/yaw, keep aim reticle synced with the nose!
    if (manualPitchActive || manualYawActive) {
      this.syncToNose(state);
    }

    // Transform aim vector and world up into body local coordinates
    const targetLocal = qInvRotateVec(state.quat, this.aimDir);
    const worldUpLocal = qInvRotateVec(state.quat, { x: 0, y: 1, z: 0 });

    const forwardDist = Math.max(0.05, -targetLocal.z);
    // Horizontal error: positive if target is to the RIGHT (+X)
    const yawErr = Math.atan2(targetLocal.x, forwardDist);
    // Vertical error: positive if target is UP (+Y) in body frame
    const pitchErr = Math.atan2(targetLocal.y, forwardDist);
    const totalAngleErr = Math.hypot(yawErr, pitchErr);

    // On runway before liftoff speed, keep wings level and steer gently with rudder
    if (state.isOnGround && state.iasKmh < 105) {
      return {
        roll: manualRollActive ? manual.roll : 0,
        pitch: manualPitchActive ? manual.pitch : clamp(pitchErr * 1.4, -0.35, 0.55),
        yaw: manualYawActive ? manual.yaw : clamp(yawErr * 1.8, -0.8, 0.8),
      };
    }

    // 1. Pitch command (body Y error -> elevator)
    let pitchCmd = clamp(pitchErr * 2.4 - state.angVel.x * 0.42, -1, 1);

    // Instructor anti-stall & G-limiter (disabled when holding manual W/S!)
    if (!manualPitchActive) {
      if (state.aoaDeg > spec.stallAngleDeg - 2.0 && pitchCmd > 0) {
        const margin = clamp((spec.stallAngleDeg - state.aoaDeg) / 2.0, -0.2, 1);
        pitchCmd = Math.min(pitchCmd, margin);
      }
      if (state.gLoad > spec.maxGLimit * 0.88 && pitchCmd > 0) {
        pitchCmd *= 0.25;
      }
    } else {
      pitchCmd = manual.pitch;
    }

    // 2. Coordinated Bank-to-Turn Roll command
    let rollCmd = 0;
    if (manualRollActive) {
      rollCmd = manual.roll;
    } else {
      // Desired up vector in body space: blend world-up (leveling) with target-sideways-turn pull!
      // When target is off to +X, we want body +Y to roll toward +X (clockwise roll -> positive rollCmd!).
      const turnWeight = clamp((totalAngleErr - 0.04) * 3.8, 0, 1);
      // Lateral component in XY plane pointing toward target
      const desiredUpBodyX = worldUpLocal.x * (1 - turnWeight * 0.72) + clamp(targetLocal.x * 3.2, -1, 1) * turnWeight;
      const desiredUpBodyY = Math.max(0.15, worldUpLocal.y * (1 - turnWeight * 0.5) + clamp(targetLocal.y * 2.2, -0.5, 1) * turnWeight);
      // Roll angle error: positive when desiredUpBodyX > 0 (need to roll RIGHT to align +Y with +X!)
      const rollErr = Math.atan2(desiredUpBodyX, desiredUpBodyY);
      // Note: state.angVel.z is NEGATIVE for right roll, so damping adds +state.angVel.z
      rollCmd = clamp(rollErr * 1.85 + state.angVel.z * 0.32, -1, 1);

      // Gentle trim assistance if one wing is lost (still requires high speed & skill!)
      if (damage.parts.wing_l.detached && !damage.parts.wing_r.detached) {
        rollCmd = clamp(rollCmd + 0.22, -1, 1);
      } else if (damage.parts.wing_r.detached && !damage.parts.wing_l.detached) {
        rollCmd = clamp(rollCmd - 0.22, -1, 1);
      }
    }

    // 3. Yaw command (fine aiming & turn coordination)
    let yawCmd = 0;
    if (manualYawActive) {
      yawCmd = manual.yaw;
    } else {
      // state.angVel.y is NEGATIVE when turning right, so damping adds +state.angVel.y
      yawCmd = clamp(yawErr * 2.0 + state.angVel.y * 0.35, -0.75, 0.75);
    }

    return {
      roll: rollCmd,
      pitch: pitchCmd,
      yaw: yawCmd,
    };
  }
}
