import { AircraftSpec } from '../data/aircraft';
import { FlightState } from './aerodynamics';
import { DamageModelState } from './damage';
import {
  Quat,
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
  /** Seconds since the user last pitched the aim circle with the mouse; horizon
   *  relaxation of aimUp must stay OFF during an active loop, otherwise the
   *  aim frame twists around the nose axis and the aircraft spins at the top. */
  private aimPitchIdleSec = 99;
  private sinceGroundSec = 99;
  /** Previous-frame aim direction, to measure how fast the mouse is
   *  sweeping the aim circle (loop chase feedforward). */
  private prevAimDir: Vec3 | null = null;
  /** Latched loop direction (+1 up-loop, -1 down-loop) from the last strong
   *  aim sweep. When the mouse stops at loop exit the instantaneous sweep
   *  vanishes, but the aircraft (lagging ~180deg behind) still needs the
   *  correct rotation direction to complete the loop instead of reversing. */
  private lastLoopDirSign = 0;
  private lastLoopDirAgeSec = 99;
  /** Seconds spent continuously under heavy G (greyout/blackout zone). Control
   *  authority degrades with exposure time on top of the instant blackout
   *  level: a sustained hard pull progressively heavies the stick far beyond
   *  what the momentary blackout value alone would suggest. */
  private gExposureSec = 0;
  /** Last aircraft attitude seen by update()/syncToNose(); lets the soft
   *  aim-radius limit in rotateAimByDelta measure the nose-to-circle angle
   *  between physics steps. */
  private lastQuat: Quat = { x: 0, y: 0, z: 0, w: 1 };
  /** Soft aim-radius limit applies ONLY in cockpit view (set by main.ts from
   *  the camera mode); chase/tight keep the free WT-style circle. */
  public softLimitEnabled = false;
  private lastSoftLimitMs = 0;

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
    this.lastQuat = { ...state.quat };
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
    this.prevAimDir = null;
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
    if (Math.abs(pitchDeltaRad) > 1e-6) this.aimPitchIdleSec = 0;

    const aimRight = v3Norm(v3Cross(this.aimDir, this.aimUp));
    const dirYaw = v3Norm(
      v3Add(v3Scale(this.aimDir, Math.cos(yawDeltaRad)), v3Scale(aimRight, Math.sin(yawDeltaRad))),
    );

    const cosP = Math.cos(pitchDeltaRad);
    const sinP = Math.sin(pitchDeltaRad);
    this.aimDir = v3Norm(v3Add(v3Scale(dirYaw, cosP), v3Scale(this.aimUp, sinP)));
    this.aimUp = v3Norm(v3Sub(v3Scale(this.aimUp, cosP), v3Scale(dirYaw, sinP)));
    this.reorthogonalizeUp();

    // Soft screen-radius limit (cockpit view only, user request): past ~52 deg
    // off the nose the circle meets gentle springy resistance and drifts back
    // toward the nose when the pilot stops pushing. It must never fight an
    // active drag (loops!) — the spring only acts on the excess the pilot is
    // NOT currently adding, scaled by real elapsed time, not per-call.
    if (this.softLimitEnabled) {
      const nowMs = performance.now();
      const dtCall = Math.min(0.05, Math.max(0, (nowMs - this.lastSoftLimitMs) / 1000));
      this.lastSoftLimitMs = nowMs;
      const noseLocal = qInvRotateVec(this.lastQuat, this.aimDir);
      const offAngle = Math.acos(clamp(-noseLocal.z, -1, 1));
      const SOFT = 0.91; // ~52 deg: resistance starts
      const HARD = 1.22; // ~70 deg: spring is strong
      if (offAngle > SOFT && dtCall > 0) {
        const excess = Math.min(offAngle - SOFT, HARD - SOFT);
        const pull = excess * excess * 2.2; // rad/s spring (gentle), grows quadratically
        const noseWorld = qRotateVec(this.lastQuat, { x: 0, y: 0, z: -1 });
        const toAim = v3Norm(v3Sub(this.aimDir, v3Scale(noseWorld, v3Dot(this.aimDir, noseWorld))));
        const stepRad = pull * dtCall;
        const moved = v3Norm(v3Add(v3Scale(this.aimDir, Math.cos(stepRad)), v3Scale(toAim, -Math.sin(stepRad))));
        this.aimDir = moved;
        this.reorthogonalizeUp();
      }
    }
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

    // Seconds since the wheels last touched: drives the takeoff assist below.
    this.lastQuat = { ...state.quat };
    if (state.isOnGround) this.sinceGroundSec = 0;
    else this.sinceGroundSec += dt;

    const manualPitchActive = Math.abs(manual.pitch) > 0.05;
    const manualRollActive = Math.abs(manual.roll) > 0.05;
    const manualYawActive = Math.abs(manual.yaw) > 0.05;

    // Gentle horizon-uprighting of the aim frame ONLY in near-level flight with
    // the nose already close to the aim circle and no recent mouse pitch input.
    // During a loop/vertical maneuver the transported aimUp must be left alone:
    // forcing it toward world-up twists the frame and spins the aircraft.
    this.aimPitchIdleSec += dt;
    const noseLocalPre = qInvRotateVec(state.quat, this.aimDir);
    const preAngleOff = Math.acos(clamp(-noseLocalPre.z, -1, 1));
    if (
      !manualPitchActive && !manualRollActive &&
      Math.abs(this.aimDir.y) < 0.6 && preAngleOff < 0.35 && this.aimPitchIdleSec > 0.6
    ) {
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
      const step = clamp(rollErr, -1.2 * dt, 1.2 * dt);
      const cosS = Math.cos(step);
      const sinS = Math.sin(step);
      this.aimUp = v3Norm(v3Add(v3Scale(this.aimUp, cosS), v3Scale(aimRight, sinS)));
      this.reorthogonalizeUp();
    }

    const targetLocal = qInvRotateVec(state.quat, this.aimDir);
    const aimUpLocal = qInvRotateVec(state.quat, this.aimUp);
    // How fast the mouse is sweeping the aim circle right now (rad/s).
    // Zero for a parked/static aim, so chase feedforward below can never
    // disturb precision tracking, manual flight, or static-target tests.
    let aimRate = 0;
    if (this.prevAimDir && dt > 0) {
      const cosA = clamp(v3Dot(this.prevAimDir, this.aimDir), -1, 1);
      aimRate = Math.acos(cosA) / dt;
    }
    // Signed aim pitch sweep (rad/s, + = sweeping up): cross(prev, cur) along
    // the AIM FRAME's right axis (roll-invariant — the body right axis flips
    // sign if the aircraft rolls during loop transit, which reversed the
    // pitchErr sign hack and snapped the elevator positive at loop exit).
    // Picks the loop direction when the aim sits behind the nose, where
    // pitchErr's sign is ambiguous (down-loop transit).
    let aimSweepPitch = 0;
    if (this.prevAimDir && dt > 0) {
      const aimRightWorld = v3Norm(v3Cross(this.aimDir, this.aimUp));
      aimSweepPitch = v3Dot(v3Cross(this.prevAimDir, this.aimDir), aimRightWorld) / dt;
    }
    this.prevAimDir = { x: this.aimDir.x, y: this.aimDir.y, z: this.aimDir.z };
    // Latch the loop direction while the sweep is strong; forget it after
    // 1.5 s of calm so ordinary behind-nose aims use the geometric sign.
    this.lastLoopDirAgeSec += dt;
    if (aimSweepPitch > 0.12) {
      this.lastLoopDirSign = 1;
      this.lastLoopDirAgeSec = 0;
    } else if (aimSweepPitch < -0.12) {
      this.lastLoopDirSign = -1;
      this.lastLoopDirAgeSec = 0;
    } else if (this.lastLoopDirAgeSec > 1.5) {
      this.lastLoopDirSign = 0;
    }
    const vBody = qInvRotateVec(state.quat, state.vel);
    const beta = Math.atan2(vBody.x, Math.max(12, -vBody.z));

    const angleOff = Math.acos(clamp(-targetLocal.z, -1, 1));
    const forwardDist = Math.max(0.08, -targetLocal.z);
    const yawErr = Math.atan2(targetLocal.x, forwardDist);
    let pitchErr = Math.atan2(targetLocal.y, -targetLocal.z);
    if (targetLocal.z > 0) {
      // Aim behind the nose (loop transit): the loop direction comes from the
      // actual mouse sweep, not from targetLocal.y — the old y-based sign
      // forced positive pitch and reversed down-loops back upward.
      const sweepSign =
        aimSweepPitch > 0.12 ? 1 : aimSweepPitch < -0.12 ? -1 : this.lastLoopDirSign;
      pitchErr =
        sweepSign !== 0
          ? sweepSign * Math.max(0.5, Math.abs(pitchErr))
          : targetLocal.y >= -0.25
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
        : state.iasKmh > 105
          ? clamp(0.8 + pitchErr * 2.0 - state.angVel.x * 0.45, -0.22, 1.0)
          : clamp(pitchErr * 1.4 - state.angVel.x * 0.3, -0.22, 0.35);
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
        roll: clamp(state.angVel.z * 0.25, -0.25, 0.25),
        pitch: clamp(-state.angVel.x * 0.35, -0.25, 0.25),
        yaw: 0,
      };
    }

    const effectiveStallDeg = lerp(spec.stallAngleDeg, spec.stallAngleDeg + 2.5, state.flapsPos);
    // Conscious greyout/blackout: authority degrades with BOTH the instant
    // blackout level AND continuous exposure time under load. The longer the
    // hard pull lasts, the heavier the stick gets (down to ~8% authority),
    // recovering over ~1.5 s once the G comes off.
    const absBlackout = Math.abs(state.gBlackout);
    if (absBlackout > 0.2) this.gExposureSec += dt;
    else this.gExposureSec = Math.max(0, this.gExposureSec - dt * 0.7);
    const exposureFade = clamp(this.gExposureSec / 2.5, 0, 1);
    const gAuthority =
      1.0 -
      0.95 * Math.max(smoothstep(0.15, 0.75, absBlackout), exposureFade * smoothstep(0.08, 0.45, absBlackout));
    // Pitch keeps a hard authority floor: even fully blacked out the pilot
    // must still be able to rotate the nose through vertical (a loop pulls
    // 8-10 G at entry, so a ~0.05 authority would freeze the loop; probe:
    // 0.35 stalls the nose at fwdY -0.89 just short of inverted, 0.5
    // completes it). Roll and yaw take the full degradation.
    const pitchAuthority = Math.max(gAuthority, 0.5);

    // 1. Roll Alignment First (zero deadzone bank-to-turn, holds plane locked during manual W/S/Q/E)
    let rollErr = 0;
    let rollCmd = 0;
    if (manualRollActive) {
      rollCmd = manual.roll * lerp(1.0, gAuthority, 0.92);
    } else if (manualPitchActive || manualYawActive) {
      // FULL MANUAL OVERRIDE: while S/W/Q/E is held the mouse aim is ignored
      // completely — no mouse-steer roll blend, no aim-driven bank. Wings stay
      // locked level (pure damping) and only the keyboard axes act, so the
      // aim circle can never roll the aircraft toward a spin on keys.
      rollCmd = clamp(state.angVel.z * 0.90, -0.75, 0.75);
    } else {
      const pureGentleDip =
        targetLocal.y < 0 &&
        Math.abs(targetLocal.x) < Math.max(0.035, Math.abs(targetLocal.y) * 0.42) &&
        angleOff < 0.30;
      // Aim straight below the nose (down-loop entry): turnUp=(0,-1) would
      // give rollErr=PI and the instructor rolls 180 degrees instead of
      // pitching down. Suppress turn steering for pure-vertical-below aims
      // at ANY angle so the pitch channel owns the maneuver.
      const pureVerticalBelow =
        targetLocal.y < 0 && Math.abs(targetLocal.x) < 0.35 * Math.abs(targetLocal.y);
      // Aim nearly straight below the nose (down-loop geometry): bank-to-
      // turn steering is meaningless there — turnUp points down and rollErr
      // approaches PI, so the instructor rolls instead of pitching. Pitch +
      // yaw own pure-vertical aiming. Diagonal below-nose targets (large
      // lateral component) keep bank-to-turn steering.
      const aimBelowNose =
        targetLocal.y < 0 && Math.abs(targetLocal.x) < 0.55 * Math.abs(targetLocal.y);
      const turnWeight =
        pureGentleDip || pureVerticalBelow || aimBelowNose ? 0 : smoothstep(0.04, 0.24, angleOff);

      const lateralLen = Math.hypot(targetLocal.x, targetLocal.y);
      let turnUpX = lateralLen > 0.004 ? targetLocal.x / lateralLen : aimUpLocal.x;
      let turnUpY = lateralLen > 0.004 ? targetLocal.y / lateralLen : aimUpLocal.y;
      // Near convergence the lateral direction is pure noise (dividing by a
      // near-zero length): blend turnUp back to the transported aimUp so
      // rollErr cannot spin up from numerical jitter at the target.
      {
        const latW = smoothstep(0.01, 0.06, lateralLen);
        turnUpX = lerp(aimUpLocal.x, turnUpX, latW);
        turnUpY = lerp(aimUpLocal.y, turnUpY, latW);
        const tl2 = Math.hypot(turnUpX, turnUpY) || 1;
        turnUpX /= tl2;
        turnUpY /= tl2;
      }
      if (targetLocal.z > 0.25 && lateralLen < 0.25) {
        // Aim is behind the nose (top of a loop): keep the CURRENT bank instead
        // of forcing wings-level — forcing level here spins the aircraft.
        turnUpX = lerp(turnUpX, aimUpLocal.x, 0.75);
        turnUpY = lerp(turnUpY, aimUpLocal.y, 0.75);
        const tl = Math.hypot(turnUpX, turnUpY) || 1;
        turnUpX /= tl;
        turnUpY /= tl;
      }

      let desiredUpX = aimUpLocal.x * (1 - turnWeight) + turnUpX * turnWeight;
      const desiredUpY = aimUpLocal.y * (1 - turnWeight) + turnUpY * turnWeight;

      if (angleOff < 0.22 && aimUpLocal.y > 0.35 && Math.abs(targetLocal.x) > 0.03) {
        desiredUpX += clamp(targetLocal.x * 1.35, -0.38, 0.38) * smoothstep(0.03, 0.1, Math.abs(targetLocal.x));
      }

      rollErr = Math.atan2(desiredUpX, desiredUpY);
      // Gentle roll authority in the fine-aim regime: full-rate roll chase
      // near the target spins the aircraft up (wz 2.6 rad/s seen in probes).
      const rollRateCap = lerp(1.1, 3.4, smoothstep(0.1, 0.3, angleOff));
      const desiredRollRate = clamp(-rollErr * 4.2, -rollRateCap, rollRateCap) * gAuthority;
      rollCmd = clamp((state.angVel.z - desiredRollRate) * 0.62, -1, 1);
      // Aim far behind the nose (top of a loop): freeze bank steering to
      // pure damping. Chasing roll alignment here saturates the ailerons,
      // spins the aircraft and steals pitch energy at the worst moment.
      if (angleOff > 2.2) {
        rollCmd = clamp(state.angVel.z * 0.85, -0.6, 0.6);
      }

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

    const rawPosLim = Math.min(smoothstep(-1.2, 5.0, aoaPosRoom), smoothstep(-0.6, 3.0, gPosRoom));
    const rawNegLim = Math.min(smoothstep(-1.2, 5.0, aoaNegRoom), smoothstep(-0.6, 2.6, gNegRoom));
    this.smoothPosLimScale = lerp(this.smoothPosLimScale, rawPosLim, 1 - Math.exp(-5 * dt));
    this.smoothNegLimScale = lerp(this.smoothNegLimScale, rawNegLim, 1 - Math.exp(-5 * dt));

    const maxPosRate = 1.42 * this.smoothPosLimScale * pitchAuthority;
    const maxNegRate = 1.28 * this.smoothNegLimScale * pitchAuthority;

    let pitchCmd: number;
    if (manualPitchActive) {
      // Critically-damped rate servo for the manual stick. Probe-verified
      // against raw aerodynamics (scratch_matrix2): the old form fed the
      // AoA/G limiter into desRate AND applied a hard AoA cap, so stick gain
      // was modulated twice at loop frequency -> limit cycle ("stick
      // breathing" on full S/W). Fix: FIXED rate target (limiter never enters
      // the manual path), moderate feedforward + weak rate feedback, and a
      // single gentle AoA cap that starts late (0.68*stall) so it trims
      // deflection near the stall without ever collapsing authority.
      // Full stick sustains ~0.9 rad/s through the loop with zero sign flips.
      // Negative elevator needs LESS deflection than positive for the same
      // rate (camber + redout): raw probes show -0.7 sustains -0.5 rad/s
      // cleanly while -1.0 stalls the wing and spins. So nose-down uses a
      // gentler feedforward and a reachable rate target — never saturates.
      const negFF = manual.pitch < 0 ? 0.60 : 0.65;
      const negRate = manual.pitch < 0 ? 0.95 : 1.1;
      const desRate = manual.pitch * negRate * pitchAuthority;
      this.pitchTrimI *= Math.exp(-2.5 * dt);
      pitchCmd = clamp(negFF * manual.pitch + (desRate - state.angVel.x) * 0.26, -1, 1);
      const aoaCapPos = smoothstep(effectiveStallDeg * 0.68, effectiveStallDeg * 0.98, state.aoaDeg);
      const aoaCapNeg = smoothstep(effectiveStallDeg * 0.68, effectiveStallDeg * 0.98, -state.aoaDeg);
      if (pitchCmd > 0) pitchCmd *= 1 - 0.40 * aoaCapPos;
      else pitchCmd *= 1 - 0.40 * aoaCapNeg;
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
      // Loop-chase feedforward: when the player is actively sweeping the
      // aim circle around (mouse loop), the AoA/G limiter crushes
      // maxPosRate to ~0.5 (gLoad 8-10 at loop entry), the base servo goes
      // negative and the nose lags ever further behind. Fix: while the
      // mouse is actively sweeping the aim circle, the chase feedforward
      // FLOORS the elevator in the sweep direction (probe-verified:
      // constant 0.7 deflection completes the loop, servo-limited 0.6
      // does not). Parked aim => aimRate 0 => zero effect. Stall unload
      // keeps the floor from holding the wing stalled through the top.
      const chaseMag = clamp(aimRate * 1.25, 0, 0.72) * smoothstep(0.35, 0.8, angleOff);
      if (chaseMag > 0.02) {
        const dir = Math.sign(pitchErr || 1);
        // Nose-down floor capped at 0.66 at normal speeds: raw probes show
        // -0.7 loops cleanly but -1.0 stalls the wing into a spin. At high
        // IAS (down-loop exit dive, 600+ km/h) elevator compress cuts
        // authority ~40%, so the cap rises with speed to keep the same
        // effective deflection. Up keeps the full 0.72.
        const negCap = 0.66 + 0.34 * smoothstep(480, 700, state.iasKmh);
        // Slow drags produce a weak proportional floor, but the aircraft
        // still needs loop-capable deflection to follow: guarantee a
        // minimum floor while the player is actively sweeping far off-nose.
        const minFloor = aimRate > 0.25 && angleOff > 0.8 ? 0.55 : 0;
        const mag =
          dir > 0 ? Math.max(chaseMag, minFloor) : Math.min(Math.max(chaseMag, minFloor), negCap);
        // Stall unload keeps the nose from hanging stalled through the top,
        // but only mildly: at 0.62 the loop-top nose stalls at fwdY -0.89
        // and never reaches inverted (probe-verified). 0.85 still unloads
        // while letting the rotation complete.
        const floor = state.isStalling ? mag * 0.85 : mag;
        pitchCmd = dir > 0 ? Math.max(pitchCmd, floor) : Math.min(pitchCmd, -floor);
      }
      if (
        this.sinceGroundSec < 6 &&
        state.iasKmh > 110 &&
        state.vel.y < 3.5 &&
        state.gLoad < 1.6 &&
        !state.isStalling
      ) {
        pitchCmd = clamp(Math.max(pitchCmd, 0.72), -1, 1);
      }
    }

    // 3. Fine-Aim Gated Rudder (eliminates 180° yaw thrashing + damps sideslip in clean vertical/banked turns)
    let yawCmd = 0;
    if (manualYawActive) {
      yawCmd = manual.yaw * gAuthority;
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
