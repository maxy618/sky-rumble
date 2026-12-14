import { describe, expect, it } from 'vitest';
import { AIRCRAFT_SPECS } from '../data/aircraft';
import { createFlightState } from '../physics/aerodynamics';
import { createDamageState } from '../physics/damage';
import { WarThunderInstructor } from '../physics/instructor';

describe('War Thunder Mouse Aim + Instructor', () => {
  const spec = AIRCRAFT_SPECS.i16_type10;

  it('banks into a 45-degree right turn instead of flat-yawing', () => {
    const flight = createFlightState('inst', { x: 0, y: 400, z: 0 }, 0, 85, false);
    const damage = createDamageState(spec);
    // Aim 45 degrees to the right (+X, -Z) and slightly up
    const instructor = new WarThunderInstructor({ x: 0.707, y: 0.12, z: -0.707 });

    const out = instructor.update(flight, spec, damage, { roll: 0, pitch: 0, yaw: 0 });
    expect(out.roll).toBeGreaterThan(0.45); // Positive roll = drop right wing
    expect(out.pitch).toBeGreaterThan(0.05);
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
