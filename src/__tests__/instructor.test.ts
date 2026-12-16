import { describe, expect, it } from 'vitest';
import { AIRCRAFT_SPECS } from '../data/aircraft';
import { createFlightState, stepFlightPhysics } from '../physics/aerodynamics';
import { createDamageState } from '../physics/damage';
import { WarThunderInstructor } from '../physics/instructor';
import { qInvRotateVec, qRotateVec } from '../physics/math';

const openSky = (_x: number, _z: number) => ({ height: 0, onRunway: false });

describe('War Thunder Mouse Aim + Zero-Drift Instructor', () => {
  const spec = AIRCRAFT_SPECS.i16_type10;

  it('rotates aimDir RIGHT on positive yawDelta and UP on positive pitchDelta (no inversion)', () => {
    const instructor = new WarThunderInstructor({ x: 0, y: 0, z: -1 });
    instructor.rotateAimByDelta(0.25, 0);
    expect(instructor.aimDir.x).toBeGreaterThan(0.2);

    const inst2 = new WarThunderInstructor({ x: 0, y: 0, z: -1 });
    inst2.rotateAimByDelta(0, 0.25);
    expect(inst2.aimDir.y).toBeGreaterThan(0.2);
  });

  it('banks into a 45-degree right turn instead of flat-yawing', () => {
    const flight = createFlightState('inst', { x: 0, y: 400, z: 0 }, 0, 85, false);
    const damage = createDamageState(spec);
    const instructor = new WarThunderInstructor({ x: 0.707, y: 0.12, z: -0.707 });

    const out = instructor.update(flight, spec, damage, { roll: 0, pitch: 0, yaw: 0 });
    expect(out.roll).toBeGreaterThan(0.45);
    expect(out.pitch).toBeGreaterThan(0.05);
  });

  it('executes a banked right turn with minimal lateral sideslip (zero car-like drift)', () => {
    const flight = createFlightState('bank_turn', { x: 0, y: 500, z: 0 }, 0, 90, false);
    const damage = createDamageState(spec);
    // Aim 60 deg right (+X, -Z)
    const instructor = new WarThunderInstructor({ x: 0.866, y: 0.03, z: -0.5 });

    let maxBankRad = 0;
    let maxSlipDeg = 0;
    for (let i = 0; i < 120 * 2.5; i++) {
      const out = instructor.update(flight, spec, damage, { roll: 0, pitch: 0, yaw: 0 });
      stepFlightPhysics(
        flight,
        spec,
        damage,
        { roll: out.roll, pitch: out.pitch, yaw: out.yaw, throttle: 0.95, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        openSky,
      );
      const rightWorld = qRotateVec(flight.quat, { x: 1, y: 0, z: 0 });
      maxBankRad = Math.max(maxBankRad, Math.abs(Math.asin(Math.max(-1, Math.min(1, -rightWorld.y)))));
      const vBody = qInvRotateVec(flight.quat, flight.vel);
      const slipDeg = Math.abs((Math.atan2(vBody.x, Math.max(10, -vBody.z)) * 180) / Math.PI);
      maxSlipDeg = Math.max(maxSlipDeg, slipDeg);
    }

    const fwdFinal = qRotateVec(flight.quat, { x: 0, y: 0, z: -1 });
    expect(fwdFinal.x).toBeGreaterThan(0.5); // Turned right!
    expect(maxBankRad).toBeGreaterThan(0.6); // Banked > 34 deg into turn
    expect(maxSlipDeg).toBeLessThan(12); // Zero sideways drifting!
  });

  it('respects manual A/D roll and W/S pitch overrides immediately', () => {
    const flight = createFlightState('inst_override', { x: 0, y: 400, z: 0 }, 0, 85, false);
    const damage = createDamageState(spec);
    const instructor = new WarThunderInstructor({ x: 0.7, y: 0.1, z: -0.7 });

    const out = instructor.update(flight, spec, damage, { roll: -1, pitch: -0.8, yaw: 0 });
    expect(out.roll).toBe(-1);
    expect(out.pitch).toBeLessThan(-0.55);
  });

  it('keeps aimDir parked during manual S pitch pull without porpoising', () => {
    const flight = createFlightState('loop_s', { x: 0, y: 900, z: 0 }, 0, 105, false);
    const damage = createDamageState(spec);
    const parkedDir = { x: 0, y: 0, z: -1 };
    const instructor = new WarThunderInstructor(parkedDir);

    let signFlips = 0;
    let prevRate = 0;
    for (let i = 0; i < 120 * 2.5; i++) {
      const out = instructor.update(flight, spec, damage, { roll: 0, pitch: 1, yaw: 0 }, 1 / 120);
      stepFlightPhysics(
        flight,
        spec,
        damage,
        { roll: out.roll, pitch: out.pitch, yaw: out.yaw, throttle: 1.0, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        openSky,
      );
      if (i > 25 && Math.sign(flight.angVel.x) !== Math.sign(prevRate) && Math.abs(flight.angVel.x) > 0.08) {
        signFlips++;
      }
      prevRate = flight.angVel.x;
    }

    // Circle stays parked where the mouse left it!
    expect(instructor.aimDir.x).toBeCloseTo(parkedDir.x, 4);
    expect(instructor.aimDir.y).toBeCloseTo(parkedDir.y, 4);
    expect(instructor.aimDir.z).toBeCloseTo(parkedDir.z, 4);
    // Smooth sustained nose-up pull with zero oscillation flips!
    expect(signFlips).toBe(0);
    expect(flight.angVel.x).toBeGreaterThan(0.35);
  });

  it('rotates aimDir seamlessly 360 degrees over zenith (+90°) and converges cleanly on diagonal targets', () => {
    const inst = new WarThunderInstructor({ x: 0, y: 0, z: -1 });
    // Pitch straight up +126 degrees past zenith (+90 deg) -> inverted (+Z)
    inst.rotateAimByDelta(0, 2.2);
    expect(inst.aimDir.z).toBeGreaterThan(0.5);
    expect(inst.aimUp.y).toBeLessThan(-0.5);

    // Diagonal target convergence without pitch oscillation
    const flight = createFlightState('diag', { x: 0, y: 600, z: 0 }, 0, 95, false);
    const damage = createDamageState(spec);
    const diagInst = new WarThunderInstructor({ x: 0.45, y: -0.35, z: -0.82 });
    let errFinal = 999;
    for (let i = 0; i < 120 * 3.0; i++) {
      const out = diagInst.update(flight, spec, damage, { roll: 0, pitch: 0, yaw: 0 }, 1 / 120);
      stepFlightPhysics(
        flight,
        spec,
        damage,
        { roll: out.roll, pitch: out.pitch, yaw: out.yaw, throttle: 0.9, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        openSky,
      );
      const fwd = qRotateVec(flight.quat, { x: 0, y: 0, z: -1 });
      errFinal = Math.acos(Math.max(-1, Math.min(1, fwd.x * diagInst.aimDir.x + fwd.y * diagInst.aimDir.y + fwd.z * diagInst.aimDir.z)));
    }
    expect(errFinal).toBeLessThan(0.18);
  });

  it('remains steady without jittering during inverted flight', () => {
    const flight = createFlightState('inv', { x: 0, y: 800, z: 0 }, 0, 95, false);
    const damage = createDamageState(spec);
    // Roll 180 deg inverted
    flight.quat = { x: 0, y: 0, z: 1, w: 0 };
    const inst = new WarThunderInstructor({ x: 0, y: -0.25, z: -0.968 });
    inst.aimUp = { x: 0, y: -1, z: 0 };

    let maxPitchFlip = 0;
    let lastPitch = 0;
    for (let i = 0; i < 180; i++) {
      const out = inst.update(flight, spec, damage, { roll: 0, pitch: 0, yaw: 0 }, 1 / 120);
      if (i > 10) {
        maxPitchFlip = Math.max(maxPitchFlip, Math.abs(out.pitch - lastPitch));
      }
      lastPitch = out.pitch;
      stepFlightPhysics(
        flight,
        spec,
        damage,
        { roll: out.roll, pitch: out.pitch, yaw: out.yaw, throttle: 0.9, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        openSky,
      );
    }
    expect(maxPitchFlip).toBeLessThan(0.15);
  });

  it('tracks small, medium, vertical, and diagonal mouse-aim offsets to < 1.5° without oscillation', () => {
    const cases: Array<[number, number]> = [
      [5, 0],
      [15, 0],
      [0, 10],
      [0, -10],
      [20, 15],
    ];
    for (const [yawDeg, pitchDeg] of cases) {
      const f = createFlightState('track', { x: 0, y: 400, z: 0 }, 0, 83, false);
      const d = createDamageState(spec);
      const inst = new WarThunderInstructor({ x: 0, y: 0, z: -1 });
      inst.rotateAimByDelta((yawDeg * Math.PI) / 180, (pitchDeg * Math.PI) / 180);

      for (let i = 0; i < 120 * 3.0; i++) {
        const out = inst.update(f, spec, d, { roll: 0, pitch: 0, yaw: 0 }, 1 / 120);
        stepFlightPhysics(
          f,
          spec,
          d,
          { roll: out.roll, pitch: out.pitch, yaw: out.yaw, throttle: 0.9, gearDown: false, flapsStage: 0, brake: 0 },
          1 / 120,
          openSky,
        );
      }

      const nose = qRotateVec(f.quat, { x: 0, y: 0, z: -1 });
      const errDeg = (Math.acos(Math.max(-1, Math.min(1, nose.x * inst.aimDir.x + nose.y * inst.aimDir.y + nose.z * inst.aimDir.z))) * 180) / Math.PI;
      expect(errDeg).toBeLessThan(1.5);
    }
  });

  it('executes diagonal 60/35, 165-deg pullback, S-loop (zero roll), and zoomed 3-deg aim with zero oscillation', () => {
    const runEval = (
      setup: (inst: WarThunderInstructor) => void,
      manualPitch: number,
      sec: number,
    ) => {
      const f = createFlightState('eval', { x: 0, y: 1200, z: 0 }, 0, 92, false);
      f.throttle = 0.9;
      const d = createDamageState(spec);
      const inst = new WarThunderInstructor({ x: 0, y: 0, z: -1 });
      inst.syncToNose(f);
      setup(inst);

      let pitchSignFlips = 0;
      let yawSignFlips = 0;
      let prevWx = 0;
      let prevWy = 0;
      let maxAbsRollRate = 0;
      const dt = 1 / 120;
      for (let i = 0; i < Math.round(sec * 120); i++) {
        const out = inst.update(f, spec, d, { roll: 0, pitch: manualPitch, yaw: 0 }, dt);
        stepFlightPhysics(
          f,
          spec,
          d,
          { roll: out.roll, pitch: out.pitch, yaw: out.yaw, throttle: 0.95, gearDown: false, flapsStage: 0, brake: 0 },
          dt,
          openSky,
        );
        if (i > 12) {
          if (Math.abs(f.angVel.x) > 0.06) {
            if (prevWx !== 0 && Math.sign(f.angVel.x) !== Math.sign(prevWx)) pitchSignFlips++;
            prevWx = f.angVel.x;
          }
          if (Math.abs(f.angVel.y) > 0.04) {
            if (prevWy !== 0 && Math.sign(f.angVel.y) !== Math.sign(prevWy)) yawSignFlips++;
            prevWy = f.angVel.y;
          }
        }
        maxAbsRollRate = Math.max(maxAbsRollRate, Math.abs(f.angVel.z));
      }
      const nose = qRotateVec(f.quat, { x: 0, y: 0, z: -1 });
      const errDeg = (Math.acos(Math.max(-1, Math.min(1, nose.x * inst.aimDir.x + nose.y * inst.aimDir.y + nose.z * inst.aimDir.z))) * 180) / Math.PI;
      return { pitchSignFlips, yawSignFlips, maxAbsRollRate, errDeg };
    };

    const diag = runEval((inst) => inst.rotateAimByDelta((60 * Math.PI) / 180, (35 * Math.PI) / 180), 0, 7.0);
    expect(diag.pitchSignFlips).toBe(0);
    expect(diag.yawSignFlips).toBe(0);
    expect(diag.errDeg).toBeLessThan(0.6);

    const pull165 = runEval((inst) => inst.rotateAimByDelta((165 * Math.PI) / 180, (12 * Math.PI) / 180), 0, 10.0);
    expect(pull165.pitchSignFlips).toBe(0);
    expect(pull165.yawSignFlips).toBe(0);

    const holdS = runEval(() => {}, 1.0, 4.0);
    expect(holdS.pitchSignFlips).toBe(0);
    expect(holdS.maxAbsRollRate).toBeLessThan(0.08);

    const zoomed = runEval((inst) => inst.rotateAimByDelta((3 * Math.PI) / 180, (2 * Math.PI) / 180), 0, 2.5);
    expect(zoomed.pitchSignFlips).toBe(0);
    expect(zoomed.yawSignFlips).toBe(0);
    expect(zoomed.errDeg).toBeLessThan(0.3);
  });

  it('fully ignores mouse aim while holding W/S/Q/E (manual override), wings stay level', () => {
    const damage = createDamageState(spec);

    // Centered mouse + holding S -> near-zero roll
    const fCenter = createFlightState('qwes_center', { x: 0, y: 600, z: 0 }, 0, 90, false);
    const instCenter = new WarThunderInstructor({ x: 0, y: 0, z: -1 });
    const outCenter = instCenter.update(fCenter, spec, damage, { roll: 0, pitch: 1, yaw: 0 }, 1 / 120);
    expect(Math.abs(outCenter.roll)).toBeLessThan(0.05);

    // Aim deflected right + holding S, W, Q, or E -> mouse is IGNORED:
    // roll stays at pure damping (~0 from rest), never banks toward aim.
    for (const axes of [
      { roll: 0, pitch: 1, yaw: 0 },   // S
      { roll: 0, pitch: -1, yaw: 0 },  // W
      { roll: 0, pitch: 0, yaw: -1 },  // Q
      { roll: 0, pitch: 0, yaw: 1 },   // E
    ]) {
      const f = createFlightState('qwes_right', { x: 0, y: 600, z: 0 }, 0, 90, false);
      const inst = new WarThunderInstructor({ x: 0.707, y: 0, z: -0.707 });
      const out = inst.update(f, spec, damage, axes, 1 / 120);
      expect(Math.abs(out.roll)).toBeLessThan(0.05);
    }
  });

  it('executes a mouse down-loop and a manual W down-loop without spin or reversal', () => {
    const damage = createDamageState(spec);
    const dt = 1 / 120;

    // Mouse: sweep the aim circle downward (like the player dragging the
    // mouse down through a full loop). Must reach vertical-down, pass
    // inverted (nose up after -270deg), and never reverse the elevator.
    {
      const f = createFlightState('mouse_down', { x: 0, y: 3000, z: 0 }, 0, 132, false);
      const inst = new WarThunderInstructor({ x: 0, y: -0.015, z: -1 });
      let minFwdY = 2;
      let maxFwdY = -2;
      let pitchSum = 0;
      let reversals = 0;
      let prevCmd = 0;
      const steps = 120 * 14;
      for (let i = 0; i < steps; i++) {
        inst.rotateAimByDelta(0, (-2 * Math.PI) / steps);
        const out = inst.update(f, spec, damage, { roll: 0, pitch: 0, yaw: 0 }, dt);
        pitchSum += f.angVel.x * dt;
        stepFlightPhysics(f, spec, damage, { ...out, throttle: 1.0, gearDown: false, flapsStage: 0, brake: 0 }, dt, openSky);
        const fwd = qRotateVec(f.quat, { x: 0, y: 0, z: -1 });
        minFwdY = Math.min(minFwdY, fwd.y);
        maxFwdY = Math.max(maxFwdY, fwd.y);
        if (i > 60 && out.pitch > 0.05 && prevCmd < -0.2) reversals++;
        prevCmd = out.pitch;
      }
      expect(minFwdY).toBeLessThan(-0.9); // reached vertical-down
      // Down-loop completion: the nose must rotate through vertical-down,
      // past inverted, and exit the bottom climbing (fwd.y back above 0).
      // It need not reach vertical-up: once the sweep ends the aim parks
      // forward and pulls the nose to level — that is correct behavior.
      expect(maxFwdY).toBeGreaterThan(0.0); // exited the bottom nose-up
      expect(reversals).toBe(0);
      expect(Math.abs(f.angVel.z)).toBeLessThan(2.0); // no spin divergence
    }

    // Manual W: hold nose-down. Must loop down cleanly with no spin.
    // Fresh damage state: the mouse block above runs 14 s at WEP and would
    // otherwise leave overheat damage that weakens this block's engine.
    {
      const damageW = createDamageState(spec);
      const f = createFlightState('manual_w', { x: 0, y: 3000, z: 0 }, 0, 132, false);
      const inst = new WarThunderInstructor({ x: 0, y: 0, z: -1 });
      inst.syncToNose(f);
      let pitchSum = 0;
      let reversals = 0;
      let prevCmd = 0;
      for (let i = 0; i < 120 * 14; i++) {
        const out = inst.update(f, spec, damageW, { roll: 0, pitch: -1, yaw: 0 }, dt);
        pitchSum += f.angVel.x * dt;
        stepFlightPhysics(f, spec, damageW, { ...out, throttle: 1.0, gearDown: false, flapsStage: 0, brake: 0 }, dt, openSky);
        if (i > 15 && out.pitch > 0.05 && prevCmd < -0.2) reversals++;
        prevCmd = out.pitch;
        expect(Math.abs(f.angVel.z)).toBeLessThan(2.5);
      }
      expect(pitchSum).toBeLessThan(-4.2);
      expect(reversals).toBe(0);
    }
  });

  it('first-person mouse aim: aim circle never springs back, and a down-loop with mouse pauses/wiggles stays continuous (no rocking/spin)', () => {
    const damage = createDamageState(spec);
    const dt = 1 / 120;

    // 1. Aim frame is purely pilot-driven: 3 seconds of idle frames after
    //    dragging the circle 120° down must not move aimDir at all.
    {
      const f = createFlightState('aim_idle', { x: 0, y: 900, z: 0 }, 0, 110, false);
      const inst = new WarThunderInstructor({ x: 0, y: 0, z: -1 });
      for (let i = 0; i < 240; i++) inst.rotateAimByDelta(0, (-0.05 * Math.PI) / 180);
      const snap = { ...inst.aimDir };
      for (let i = 0; i < 360; i++) inst.update(f, spec, damage, { roll: 0, pitch: 0, yaw: 0 }, dt);
      expect(inst.aimDir.x).toBeCloseTo(snap.x, 6);
      expect(inst.aimDir.y).toBeCloseTo(snap.y, 6);
      expect(inst.aimDir.z).toBeCloseTo(snap.z, 6);
    }

    // 2. Full cockpit down-loop at 60 Hz mouse events with real-world pauses:
    //    mouse held down slowly, paused mid-loop, a tiny upward wiggle, then
    //    held down again. Nose must rotate through vertical-down and inverted
    //    with the elevator never flipping sign and no spin divergence.
    {
      const f = createFlightState('hood_down_loop', { x: 0, y: 3500, z: 0 }, 0, 135, false);
      const inst = new WarThunderInstructor({ x: 0, y: 0, z: -1 });
      inst.syncToNose(f);
      let minFwdY = 2;
      let reversals = 0;
      let prevCmd = 0;
      let maxRollRate = 0;
      let rotated = 0;
      let lastWx = 0;
      let lastFwdY = 0;
      const totalFrames = 120 * 16;
      for (let i = 0; i < totalFrames; i++) {
        // Mouse event every other physics frame (60 Hz mouse on 120 Hz sim).
        if (i % 2 === 0) {
          if (i < 120 * 5) {
            inst.rotateAimByDelta(0, (-2.2 * Math.PI) / (120 * 5)); // steady drag down
          } else if (i >= 120 * 6 && i < 120 * 7) {
            inst.rotateAimByDelta(0, (0.25 * Math.PI) / 120); // brief upward wiggle
          } else if (i >= 120 * 8 && i < 120 * 10) {
            inst.rotateAimByDelta(0, (-0.35 * Math.PI) / 240); // drag down again
          }
          // 5–6 s, 7–8 s, 10–16 s: mouse held still (pauses)
        }
        const out = inst.update(f, spec, damage, { roll: 0, pitch: 0, yaw: 0 }, dt);
        rotated += f.angVel.x * dt;
        stepFlightPhysics(f, spec, damage, { ...out, throttle: 1.0, gearDown: false, flapsStage: 0, brake: 0 }, dt, openSky);
        const fwd = qRotateVec(f.quat, { x: 0, y: 0, z: -1 });
        minFwdY = Math.min(minFwdY, fwd.y);
        if (Math.abs(out.pitch) > 0.25) {
          if (prevCmd !== 0 && Math.sign(out.pitch) !== Math.sign(prevCmd)) reversals++;
          prevCmd = out.pitch;
        }
        maxRollRate = Math.max(maxRollRate, Math.abs(f.angVel.z));
        lastWx = f.angVel.x;
        lastFwdY = fwd.y;
      }
      expect(minFwdY).toBeLessThan(-0.95); // reached vertical-down
      // Kept rotating nose-down past inverted (~180°) and exited the bottom of
      // the loop climbing again, even with the mouse parked for most of it.
      expect(rotated).toBeLessThan(-Math.PI * 1.1);
      expect(lastFwdY).toBeGreaterThan(0.2);
      expect(reversals).toBe(0); // never rocked back into an up-pull
      expect(maxRollRate).toBeLessThan(2.2); // no spin divergence
      expect(Number.isFinite(lastWx)).toBe(true);
    }
  });

  it('sustains high-G pull smoothly without pitch-slap chatter and relaxes stick during G-LOC', () => {
    const damage = createDamageState(spec);
    const f = createFlightState('high_g', { x: 0, y: 900, z: 0 }, 0, 118, false);
    const inst = new WarThunderInstructor({ x: 0, y: 0.9, z: -0.4 });
    let cmdReversals = 0;
    let prevCmd = 0;
    for (let i = 0; i < 120 * 2.5; i++) {
      const fwd = qRotateVec(f.quat, { x: 0, y: 0, z: -1 });
      f.vel = { x: fwd.x * 118, y: fwd.y * 118, z: fwd.z * 118 };
      const out = inst.update(f, spec, damage, { roll: 0, pitch: 1, yaw: 0 }, 1 / 120);
      stepFlightPhysics(f, spec, damage, { ...out, throttle: 1.0, gearDown: false, flapsStage: 0, brake: 0 }, 1 / 120, openSky);
      if (i > 15 && out.pitch < -0.05 && prevCmd > 0.2) cmdReversals++;
      prevCmd = out.pitch;
    }
    expect(cmdReversals).toBe(0);

    // G-LOC limp recovery commands
    f.gLocActive = true;
    f.angVel = { x: 0.4, y: 0.2, z: -0.3 };
    const limp = inst.update(f, spec, damage, { roll: 1, pitch: 1, yaw: 1 }, 1 / 120);
    expect(Math.abs(limp.pitch)).toBeLessThan(0.25);
    expect(limp.yaw).toBe(0);
  });
});
