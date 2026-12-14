import { AircraftSpec } from '../data/aircraft';
import { FlightState } from './aerodynamics';
import { DamageModelState } from './damage';
import {
  Vec3,
  clamp,
  lerp,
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
  private smoothPosLimScale = 1;
  private smoothNegLimScale = 1;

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
    if (Math.abs(this.aimDir.y) < 0.85) {
      const targetUp = v3Norm({
        x: -this.aimDir.x * this.aimDir.y,
        y: 1 - this.aimDir.y * this.aimDir.y,
        z: -this.aimDir.z * this.aimDir.y,
      });
      this.aimUp = targetUp;
    } else {
      this.aimUp = v3Norm(qRotateVec(state.quat, { x: 0, y: 1, z: 0 }));
    }
    this.pitchTrimI = 0.02;
    this.yawTrimI = 0;
    this.smoothPosLimScale = 1;
    this.smoothNegLimScale = 1;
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

    // Unconditional smooth horizon-uprighting roll relaxation whenever not manually rolling/looping
    if (!manualPitchActive && !manualRollActive && Math.abs(this.aimDir.y) < 0.86) {
      const horizLen = Math.hypot(-this.aimDir.x * this.aimDir.y, 1 - this.aimDir.y * this.aimDir.y, -this.aimDir.z * this.aimDir.y) || 1;
      const targetUp: Vec3 = {
        x: (-this.aimDir.x * this.aimDir.y) / horizLen,
        y: (1 - this.aimDir.y * this.aimDir.y) / horizLen,
        z: (-this.aimDir.z * this.aimDir.y) / horizLen,
      };
      const aimRight = v3Norm(v3Cross(this.aimDir, this.aimUp));
      let rollErr = Math.atan2(v3Dot(aimRight, targetUp), v3Dot(this.aimUp, targetUp));
      if (Math.abs(rollErr) > 3.05) {
        rollErr = Math.PI;
      }
      const step = clamp(rollErr, -3.4 * dt, 3.4 * dt);
      const cosS = Math.cos(step);
      const sinS = Math.sin(step);
      this.aimUp = v3Norm(v3Add(v3Scale(this.aimUp, cosS), v3Scale(aimRight, sinS)));
      this.reorthogonalizeUp();
    }

    const targetLocal = qInvRotateVec(state.quat, this.aimDir);
    const aimUpLocal = qInvRotateVec(state.quat, this.aimUp);
    const vBody = qInvRotateVec(state.quat, state.vel);
    const beta = Math.atan2(vBody.x, Math.max(12, -vBody.z));

    const angleOff = Math.acos(clamp(-targetLocal.z, -1, 1));
    const forwardDist = Math.max(0.08, -targetLocal.z);
    const yawErr = Math.atan2(targetLocal.x, forwardDist);
    let pitchErr = Math.atan2(targetLocal.y, -targetLocal.z);
    if (targetLocal.z > 0) {
      pitchErr =
        targetLocal.y >= -0.25
          ? Math.max(0.65, Math.abs(pitchErr))
          : -Math.max(0.5, Math.abs(pitchErr));
    }

    // On ground: keep wings strictly level against tarmac during roll-out, steer crisply toward
    // mouse aim circle, rotate when pulled up, and flex ailerons with mouse while parked (< 20 km/h).
    if (state.isOnGround) {
      const upLocal = qInvRotateVec(state.quat, { x: 0, y: 1, z: 0 });
      const levelRollErr = Math.atan2(upLocal.x, Math.max(0.1, upLocal.y));
      const parkedAileron = state.iasKmh < 20 ? clamp(targetLocal.x * 1.4, -0.6, 0.6) : 0;
      const rollGround = manualRollActive
        ? manual.roll
        : state.iasKmh < 20
          ? lerp(clamp(levelRollErr * 2.4 + state.angVel.z * 0.45, -0.65, 0.65), parkedAileron, 0.75)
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

    if (state.gLocActive) {
      this.pitchTrimI *= Math.exp(-3.5 * dt);
      this.yawTrimI *= Math.exp(-3.5 * dt);
      this.smoothPosLimScale = 1;
      this.smoothNegLimScale = 1;
      return {
        roll: clamp(state.angVel.z * 0.25, -0.2, 0.2),
        pitch: clamp(-state.angVel.x * 0.35, -0.2, 0.2),
        yaw: 0,
      };
    }

    const effectiveStallDeg = lerp(spec.stallAngleDeg, spec.stallAngleDeg + 2.5, state.flapsPos);

    // 1. Roll Alignment First (zero deadzone bank-to-turn, holds plane locked during manual W/S/Q/E)
    let rollErr = 0;
    let rollCmd = 0;
    if (manualRollActive) {
      rollCmd = manual.roll;
    } else if (manualPitchActive || manualYawActive) {
      // Smoothly blend wings-level lock (straight loops when mouse centered) with mouse-aim roll
      // steering when Q/W/E/S is held and the aim circle is deflected laterally.
      const lockRollCmd = clamp(state.angVel.z * 0.90, -0.75, 0.75);
      const mouseSteerWeight = smoothstep(0.06, 0.24, Math.abs(targetLocal.x));
      if (mouseSteerWeight > 0) {
        const lateralAngle = Math.atan2(targetLocal.x, Math.max(0.20, Math.abs(targetLocal.z) + 0.10));
        const desiredRollRate = clamp(-lateralAngle * 3.8, -3.2, 3.2);
        const mouseRollCmd = clamp((state.angVel.z - desiredRollRate) * 0.62, -1, 1);
        rollCmd = lerp(lockRollCmd, mouseRollCmd, mouseSteerWeight);
      } else {
        rollCmd = lockRollCmd;
      }
    } else {
      const pureGentleDip =
        targetLocal.y < 0 &&
        Math.abs(targetLocal.x) < Math.max(0.035, Math.abs(targetLocal.y) * 0.42) &&
        angleOff < 0.30;
      const turnWeight = pureGentleDip ? 0 : smoothstep(0.04, 0.24, angleOff);

      const lateralLen = Math.hypot(targetLocal.x, targetLocal.y);
      let turnUpX = lateralLen > 0.004 ? targetLocal.x / lateralLen : aimUpLocal.x;
      let turnUpY = lateralLen > 0.004 ? targetLocal.y / lateralLen : aimUpLocal.y;
      if (targetLocal.z > 0.25 && lateralLen < 0.25) {
        turnUpY = Math.max(0.4, turnUpY);
        const tl = Math.hypot(turnUpX, turnUpY) || 1;
        turnUpX /= tl;
        turnUpY /= tl;
      }

      let desiredUpX = aimUpLocal.x * (1 - turnWeight) + turnUpX * turnWeight;
      const desiredUpY = aimUpLocal.y * (1 - turnWeight) + turnUpY * turnWeight;

      if (angleOff < 0.22 && aimUpLocal.y > 0.35 && Math.abs(targetLocal.x) > 0.012) {
        desiredUpX += clamp(targetLocal.x * 1.35, -0.38, 0.38);
      }

      rollErr = Math.atan2(desiredUpX, desiredUpY);
      const desiredRollRate = clamp(-rollErr * 4.2, -3.4, 3.4);
      rollCmd = clamp((state.angVel.z - desiredRollRate) * 0.62, -1, 1);

      if (damage.parts.wing_l.detached && !damage.parts.wing_r.detached) {
        rollCmd = clamp(rollCmd + 0.22, -1, 1);
      } else if (damage.parts.wing_r.detached && !damage.parts.wing_l.detached) {
        rollCmd = clamp(rollCmd - 0.22, -1, 1);
      }
    }

    // 2. Smooth Critically-Damped AoA & G-Load Pitch Ceiling (instant stick response + zero bang-bang chatter!)
    const aoaPosRoom = effectiveStallDeg - 1.0 - state.aoaDeg;
    const aoaNegRoom = effectiveStallDeg - 1.8 + state.aoaDeg;
    const gPosRoom = spec.maxGLimit * 0.94 - state.gLoad;
    const gNegRoom = Math.abs(spec.minGLimit) * 0.88 + state.gLoad;

    const rawPosLim = Math.min(smoothstep(-0.6, 4.2, aoaPosRoom), smoothstep(-0.4, 2.0, gPosRoom));
    const rawNegLim = Math.min(smoothstep(-0.6, 4.2, aoaNegRoom), smoothstep(-0.4, 1.8, gNegRoom));
    this.smoothPosLimScale = lerp(this.smoothPosLimScale, rawPosLim, 1 - Math.exp(-12 * dt));
    this.smoothNegLimScale = lerp(this.smoothNegLimScale, rawNegLim, 1 - Math.exp(-12 * dt));

    const maxPosRate = 1.42 * this.smoothPosLimScale;
    const maxNegRate = 1.28 * this.smoothNegLimScale;

    let pitchCmd: number;
    if (manualPitchActive) {
      const desRate = manual.pitch >= 0 ? manual.pitch * maxPosRate : manual.pitch * maxNegRate;
      this.pitchTrimI *= Math.exp(-2.5 * dt);
      pitchCmd = clamp((desRate - state.angVel.x) * 1.45 + 0.16 * manual.pitch, -1, 1);
      if (manual.pitch > 0.1) pitchCmd = Math.max(0, pitchCmd);
      else if (manual.pitch < -0.1) pitchCmd = Math.min(0, pitchCmd);
    } else {
      const rollAlign = lerp(
        1.0,
        Math.max(0.22, Math.cos(clamp(rollErr, -1.57, 1.57))),
        smoothstep(0.22, 0.55, angleOff),
      );
      if (angleOff < 0.24 && !state.isStalling && Math.abs(state.gLoad) < spec.maxGLimit * 0.80) {
        this.pitchTrimI = clamp(this.pitchTrimI + clamp(pitchErr, -0.14, 0.14) * dt * 1.65, -0.40, 0.45);
      } else {
        this.pitchTrimI = clamp(this.pitchTrimI * Math.exp(-0.8 * dt), -0.40, 0.45);
      }
      const pitchGain = lerp(3.3, 5.4, smoothstep(0.20, 0.04, angleOff));
      const desiredPitchRate = clamp(pitchErr * pitchGain * rollAlign, -maxNegRate, maxPosRate);
      pitchCmd = clamp((desiredPitchRate - state.angVel.x) * 1.48 + this.pitchTrimI, -1, 1);
    }

    // 3. Fine-Aim Gated Rudder (eliminates 180° yaw thrashing + damps sideslip in clean vertical/banked turns)
    let yawCmd = 0;
    if (manualYawActive) {
      yawCmd = manual.yaw;
      this.yawTrimI *= Math.exp(-3.0 * dt);
    } else if (manualPitchActive) {
      yawCmd = clamp(state.angVel.y * 0.90 + beta * 1.25, -0.65, 0.65);
      this.yawTrimI *= Math.exp(-3.0 * dt);
    } else {
      const fineYawGate = smoothstep(0.32, 0.08, angleOff);
      const yawErrFine = Math.atan2(targetLocal.x, Math.max(0.30, -targetLocal.z));
      if (angleOff < 0.24) {
        this.yawTrimI = clamp(this.yawTrimI + clamp(yawErrFine, -0.10, 0.10) * dt * 2.2, -0.30, 0.30);
      } else {
        this.yawTrimI *= Math.exp(-2.5 * dt);
      }
      const desiredYawRate = -clamp(yawErrFine * 5.6, -1.1, 1.1) * fineYawGate;
      const yawRateTerm = (state.angVel.y - desiredYawRate) * 1.05;
      const slipCancel = beta * lerp(1.55, 0.40, fineYawGate);
      yawCmd = clamp(yawRateTerm + slipCancel + this.yawTrimI * fineYawGate, -0.95, 0.95);
    }

    return {
      roll: rollCmd,
      pitch: pitchCmd,
      yaw: yawCmd,
    };
  }
}
