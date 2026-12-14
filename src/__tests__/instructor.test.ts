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
    expect(out.pitch).toBe(-0.8);
  });
});
