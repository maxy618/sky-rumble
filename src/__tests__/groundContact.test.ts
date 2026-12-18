import { describe, expect, it } from 'vitest';
import { AIRCRAFT_SPECS } from '../data/aircraft';
import { createFlightState, stepFlightPhysics } from '../physics/aerodynamics';
import { createDamageState } from '../physics/damage';
import { getGroundPose } from '../physics/groundContact';
import { qRotateVec } from '../physics/math';
import { RUNWAY_SURFACE_Y } from '../world/islandTerrain';

const runwayGround = () => ({ height: RUNWAY_SURFACE_Y, onRunway: true });
const dt = 1 / 120;

function tireBottoms(specId: keyof typeof AIRCRAFT_SPECS, flight: ReturnType<typeof createFlightState>) {
  const c = AIRCRAFT_SPECS[specId].groundContact;
  const mainL = flight.pos.y + qRotateVec(flight.quat, { x: -c.mainX, y: c.mainBottomY, z: c.mainZ }).y;
  const mainR = flight.pos.y + qRotateVec(flight.quat, { x: c.mainX, y: c.mainBottomY, z: c.mainZ }).y;
  const tail = flight.pos.y + qRotateVec(flight.quat, { x: 0, y: c.tailBottomY, z: c.tailZ }).y;
  return { mainL, mainR, tail };
}

describe.each(['i16_type10', 'i153', 'lagg3_11'] as const)(
  '%s ground contact matches its visual landing gear',
  (specId) => {
    const spec = AIRCRAFT_SPECS[specId];

    it('spawns at its own taildragger pitch and height, then rests with tyres flush on the runway', () => {
      const pose = getGroundPose(spec);
      const flight = createFlightState(
        specId,
        { x: 0, y: RUNWAY_SURFACE_Y + pose.spawnHeightM, z: 345 },
        0,
        0,
        true,
        spec,
      );
      const damage = createDamageState(spec);

      // Initial pose already has all tyres at/above the runway (no sunk tail).
      const start = tireBottoms(specId, flight);
      expect(Math.abs(start.mainL - RUNWAY_SURFACE_Y)).toBeLessThan(0.04);
      expect(Math.abs(start.mainR - RUNWAY_SURFACE_Y)).toBeLessThan(0.04);
      expect(start.tail).toBeGreaterThanOrEqual(RUNWAY_SURFACE_Y - 0.04);
      expect(start.tail).toBeLessThanOrEqual(RUNWAY_SURFACE_Y + 0.06);

      for (let i = 0; i < 240; i++) {
        stepFlightPhysics(
          flight,
          spec,
          damage,
          { roll: 0, pitch: 0, yaw: 0, throttle: 0, gearDown: true, flapsStage: 0, brake: 1 },
          dt,
          runwayGround,
        );
      }

      const settled = tireBottoms(specId, flight);
      for (const y of [settled.mainL, settled.mainR, settled.tail]) {
        expect(y).toBeGreaterThanOrEqual(RUNWAY_SURFACE_Y - 0.05);
        expect(y).toBeLessThanOrEqual(RUNWAY_SURFACE_Y + 0.06);
      }
      expect(Math.hypot(flight.vel.x, flight.vel.z)).toBeLessThan(0.2);
    });
  },
);

describe('taildragger stance geometry', () => {
  it('uses a shallower pitch for the longer LaGG-3 than the stubby I-16', () => {
    const i16 = getGroundPose(AIRCRAFT_SPECS.i16_type10);
    const i153 = getGroundPose(AIRCRAFT_SPECS.i153);
    const lagg = getGroundPose(AIRCRAFT_SPECS.lagg3_11);
    expect(i16.pitchRad).toBeCloseTo(0.2856, 3);
    expect(lagg.pitchRad).toBeLessThan(0.2);
    expect(lagg.pitchRad).toBeGreaterThan(0.12);
    expect(i153.pitchRad).toBeGreaterThan(0.12);
    expect(i153.pitchRad).toBeLessThan(0.22);
    expect(lagg.spawnHeightM).toBeGreaterThan(i16.spawnHeightM + 0.08);
  });
});
