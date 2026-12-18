import { describe, expect, it } from 'vitest';
import { applyAimConeLimit, computeScreenAimLimitRad } from '../physics/aimLimit';
import { WarThunderInstructor } from '../physics/instructor';
import { v3Dot, v3Norm } from '../physics/math';

function angleOff(inst: WarThunderInstructor, nose: { x: number; y: number; z: number }): number {
  const dot = v3Dot(inst.aimDir, nose);
  return Math.acos(Math.max(-1, Math.min(1, dot)));
}

describe('touch aim cone keeps the reticle on-screen', () => {
  it('derives a cone that fits inside phone landscape viewports', () => {
    const wide = computeScreenAimLimitRad(58, 844 / 390, 844, 390);
    const short = computeScreenAimLimitRad(58, 720 / 360, 720, 360);
    const tall = computeScreenAimLimitRad(58, 390 / 844, 390, 844);
    expect(wide).toBeGreaterThan(0.2);
    expect(wide).toBeLessThan((58 * Math.PI) / 360);
    expect(short).toBeGreaterThan(0.2);
    // Same FOV but a shorter screen leaves less vertical room.
    expect(short).toBeLessThan(wide);
    // Portrait crops horizontally much harder.
    expect(tall).toBeLessThan(short);
  });

  it('pulls an off-cone aim direction smoothly back to the limit and holds it there', () => {
    const nose = { x: 0, y: 0, z: -1 };
    const limit = computeScreenAimLimitRad(58, 844 / 390, 844, 390);
    const inst = new WarThunderInstructor(v3Norm(nose));
    inst.rotateAimByDelta(1.15, 0.5);
    expect(angleOff(inst, nose)).toBeGreaterThan(limit * 2);

    let prev = angleOff(inst, nose);
    for (let i = 0; i < 180; i++) {
      applyAimConeLimit(inst, nose, limit, 1 / 120, 10);
      const now = angleOff(inst, nose);
      expect(now).toBeLessThanOrEqual(prev + 1e-6);
      expect(now).toBeGreaterThanOrEqual(limit - (2 * Math.PI) / 180);
      prev = now;
    }
    expect(prev).toBeLessThanOrEqual(limit + 1e-3);
    expect(prev).toBeGreaterThanOrEqual(limit - (2 * Math.PI) / 180);
  });
});
