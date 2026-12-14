import { AircraftSpec } from '../data/aircraft';
import { FlightState } from './aerodynamics';
import { DamageModelState } from './damage';
import {
  Vec3,
  clamp,
  qInvRotateVec,
  qRotateVec,
  smoothstep,
  v3Add,
  v3Cross,
  v3Dot,
  v3Norm,
  v3Scale,
  v3Sub,
} from './math';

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
 * War Thunder 360° Unlimited Mouse Aim + Zero-Deadzone Cascaded Bank-to-Turn Instructor.
 * - Uses an orthonormal (aimDir, aimUp) frame with zero Euler pitch limits (seamless vertical loops).
 * - Anti-windup pitch trim integrator locks the aircraft nose crosshair crisply onto the aim circle.
 * - When W/S/Q/E manual controls are held, aimDir stays parked where the mouse placed it while keyboard
 *   commands take clean direct control without fighting or porpoising.
 */
export class WarThunderInstructor {
  public aimDir: Vec3;
  public aimUp: Vec3;
  private pitchTrimI = 0.02;
  private yawTrimI = 0;

  constructor(initialDir: Vec3 = { x: 0, y: 0, z: -1 }) {
    this.aimDir = v3Norm(initialDir);
    this.aimUp = { x: 0, y: 1, z: 0 };
    this.reorthogonalizeUp();
  }

  private reorthogonalizeUp(): void {
    const proj = v3Dot(this.aimUp, this.aimDir);
    let ortho = v3Sub(this.aimUp, v3Scale(this.aimDir, proj));
    if (v3Dot(ortho, ortho) < 1e-6) {
      const ref: Vec3 = Math.abs(this.aimDir.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
      const r = v3Norm(v3Cross(this.aimDir, ref));
      ortho = v3Norm(v3Cross(r, this.aimDir));
    } else {
      ortho = v3Norm(ortho);
    }
    this.aimUp = ortho;
  }

  public syncToNose(state: FlightState): void {
    this.aimDir = v3Norm(qRotateVec(state.quat, { x: 0, y: 0, z: -1 }));
    this.aimUp = v3Norm(qRotateVec(state.quat, { x: 0, y: 1, z: 0 }));
    this.pitchTrimI = 0.02;
    this.yawTrimI = 0;
    this.reorthogonalizeUp();
  }

  /**
   * Rotate world aim frame freely 360° in all axes (zero zenith/nadir clamp):
   * - yawDeltaRad > 0 moves aim toward aimRight
   * - pitchDeltaRad > 0 moves aim toward aimUp (passes seamlessly through +/-90° and inverted 180°)
   */
  public rotateAimByDelta(yawDeltaRad: number, pitchDeltaRad: number): void {
    if (Math.abs(yawDeltaRad) < 1e-8 && Math.abs(pitchDeltaRad) < 1e-8) return;

    const aimRight = v3Norm(v3Cross(this.aimDir, this.aimUp));
    const dirYaw = v3Norm(
      v3Add(v3Scale(this.aimDir, Math.cos(yawDeltaRad)), v3Scale(aimRight, Math.sin(yawDeltaRad))),
    );

    const cosP = Math.cos(pitchDeltaRad);
    const sinP = Math.sin(pitchDeltaRad);
    this.aimDir = v3Norm(v3Add(v3Scale(dirYaw, cosP), v3Scale(this.aimUp, sinP)));
    this.aimUp = v3Norm(v3Sub(v3Scale(this.aimUp, cosP), v3Scale(dirYaw, sinP)));
    this.reorthogonalizeUp();
  }

  public update(
    state: FlightState,
    spec: AircraftSpec,
    damage: DamageModelState,
    manual: ManualAxes,
    dt = 1 / 120,
  ): InstructorOutput {
    if (damage.destroyed) {
      return { roll: 0, pitch: 0, yaw: 0 };
    }

    const manualPitchActive = Math.abs(manual.pitch) > 0.05;
    const manualRollActive = Math.abs(manual.roll) > 0.05;
    const manualYawActive = Math.abs(manual.yaw) > 0.05;

    // Gentle upright horizon bias ONLY when near level upright flight (never fights loops/inverted dives)
    if (!manualPitchActive && !manualRollActive && Math.abs(this.aimDir.y) < 0.72 && this.aimUp.y > 0.30) {
      const blend = clamp(dt * 1.35, 0, 0.25);
      this.aimUp = v3Add(v3Scale(this.aimUp, 1 - blend), { x: 0, y: blend, z: 0 });
      this.reorthogonalizeUp();
    }

    const targetLocal = qInvRotateVec(state.quat, this.aimDir);
    const aimUpLocal = qInvRotateVec(state.quat, this.aimUp);
    const vBody = qInvRotateVec(state.quat, state.vel);

    const forwardDist = Math.max(0.05, -targetLocal.z);
    // Horizontal error: positive if target is to the RIGHT (+X)
    const yawErr = Math.atan2(targetLocal.x, forwardDist);
    // Vertical error: positive if target is UP (+Y) in body frame
    let pitchErr = Math.atan2(targetLocal.y, -targetLocal.z);
    if (targetLocal.z > 0 && targetLocal.y >= -0.15) {
      // Target is behind us: pull cleanly up into an Immelmann/turn instead of nosing down randomly
      pitchErr = Math.abs(pitchErr);
    }
    const angleOff = Math.acos(clamp(-targetLocal.z, -1, 1));

    // On ground: keep wings strictly level against tarmac, steer crisply toward mouse aim circle, rotate when pulled up
    if (state.isOnGround) {
      const upLocal = qInvRotateVec(state.quat, { x: 0, y: 1, z: 0 });
      const levelRollErr = Math.atan2(upLocal.x, Math.max(0.1, upLocal.y));
      const rollGround = manualRollActive
        ? manual.roll
        : clamp(levelRollErr * 2.4 + state.angVel.z * 0.45, -0.65, 0.65);
      const yawGround = manualYawActive
        ? manual.yaw
        : clamp(yawErr * 2.4 + state.angVel.y * 0.75, -1.0, 1.0);
      const pitchGround = manualPitchActive
        ? manual.pitch
        : state.iasKmh > 105 && pitchErr > 0.01
          ? clamp(pitchErr * 3.2, -0.25, 0.9)
          : clamp(pitchErr * 1.4, -0.22, 0.35);
      return {
        roll: rollGround,
        pitch: pitchGround,
        yaw: yawGround,
      };
    }

    // 1. Pitch Control: True direct manual W/S override OR cascaded rate + anti-windup trim integrator
    let pitchCmd: number;
    if (manualPitchActive) {
      pitchCmd = manual.pitch;
      this.pitchTrimI *= Math.exp(-2.5 * dt);
    } else {
      const uprightForTrim = aimUpLocal.y > 0.65;
      if (
        uprightForTrim &&
        Math.abs(pitchErr) < 0.22 &&
        !state.isStalling &&
        Math.abs(state.gLoad) < spec.maxGLimit * 0.80
      ) {
        this.pitchTrimI = clamp(this.pitchTrimI + clamp(pitchErr, -0.14, 0.14) * dt * 1.15, -0.35, 0.40);
      } else {
        this.pitchTrimI = clamp(this.pitchTrimI * Math.exp(-1.2 * dt), -0.35, 0.40);
      }
      const desiredPitchRate = clamp(pitchErr * 4.2, -2.35, 2.35);
      const rawPitch = (desiredPitchRate - state.angVel.x) * 1.32 + this.pitchTrimI;

      const posAoACap = clamp((spec.stallAngleDeg - 2.0 - state.aoaDeg) / 5.0, 0, 1);
      const posGCap = clamp((spec.maxGLimit * 0.90 - state.gLoad) / 2.6, 0, 1);
      const posLimit = Math.min(posAoACap, posGCap);

      const negAoACap = clamp((spec.stallAngleDeg - 3.2 + state.aoaDeg) / 5.0, 0, 1);
      const negGCap = clamp((Math.abs(spec.minGLimit) * 0.88 + state.gLoad) / 2.4, 0, 1);
      const negLimit = Math.min(negAoACap, negGCap);

      pitchCmd = rawPitch >= 0 ? Math.min(rawPitch, posLimit) : Math.max(rawPitch, -negLimit);
      pitchCmd = clamp(pitchCmd, -1, 1);
    }

    // 2. Roll Control: zero deadzone cascaded bank-to-turn (holds steady plane during manual W/S/Q/E)
    let rollCmd = 0;
    if (manualRollActive) {
      rollCmd = manual.roll;
    } else if (manualPitchActive || manualYawActive) {
      rollCmd = clamp(state.angVel.z * 0.45, -0.35, 0.35);
    } else {
      const pureGentleDip =
        targetLocal.y < 0 &&
        Math.abs(targetLocal.x) < Math.max(0.03, Math.abs(targetLocal.y) * 0.38) &&
        angleOff < 0.30;
      const turnWeight = pureGentleDip ? 0 : smoothstep(0.025, 0.18, angleOff);

      const lateralLen = Math.hypot(targetLocal.x, targetLocal.y);
      const turnUpX = lateralLen > 0.004 ? targetLocal.x / lateralLen : aimUpLocal.x;
      const turnUpY = lateralLen > 0.004 ? targetLocal.y / lateralLen : aimUpLocal.y;

      let desiredUpX = aimUpLocal.x * (1 - turnWeight) + turnUpX * turnWeight;
      const desiredUpY = aimUpLocal.y * (1 - turnWeight) + turnUpY * turnWeight;

      // Subtle bank bias even for small horizontal circle offsets (1°-8°)
      if (Math.abs(targetLocal.x) > 0.015 && aimUpLocal.y > 0.25 && angleOff < 0.22) {
        desiredUpX += clamp(targetLocal.x * 1.6, -0.45, 0.45);
      }

      // Full [-pi, +pi] quadrant (zero flip when inverted or pitching over zenith)
      const rollErr = Math.atan2(desiredUpX, desiredUpY);
      const desiredRollRate = clamp(-rollErr * 4.6, -3.5, 3.5); // angVel.z < 0 = roll right
      rollCmd = clamp((state.angVel.z - desiredRollRate) * 0.58, -1, 1);

      if (damage.parts.wing_l.detached && !damage.parts.wing_r.detached) {
        rollCmd = clamp(rollCmd + 0.22, -1, 1);
      } else if (damage.parts.wing_r.detached && !damage.parts.wing_l.detached) {
        rollCmd = clamp(rollCmd - 0.22, -1, 1);
      }
    }

    // 3. Coordinated Turn Rudder: precision fine-aim yaw rate + integrator + gentle sideslip damping
    let yawCmd = 0;
    if (manualYawActive) {
      yawCmd = manual.yaw;
      this.yawTrimI *= Math.exp(-3.0 * dt);
    } else {
      const beta = Math.atan2(vBody.x, Math.max(12, -vBody.z));
      if (Math.abs(yawErr) < 0.20 && !manualPitchActive && aimUpLocal.y > 0.65) {
        this.yawTrimI = clamp(this.yawTrimI + clamp(yawErr, -0.12, 0.12) * dt * 1.8, -0.28, 0.28);
      } else {
        this.yawTrimI *= Math.exp(-2.0 * dt);
      }
      const desiredYawRate = !manualPitchActive ? -clamp(yawErr * 5.2, -1.25, 1.25) : 0;
      const yawRateTerm = (state.angVel.y - desiredYawRate) * 0.95;
      const slipCancel = beta * (angleOff > 0.16 ? 1.4 : 0.45);
      yawCmd = clamp(yawRateTerm + slipCancel + this.yawTrimI, -0.95, 0.95);
    }

    return {
      roll: rollCmd,
      pitch: pitchCmd,
      yaw: yawCmd,
    };
  }
}
