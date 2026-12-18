import { describe, expect, it } from 'vitest';
import { AIRCRAFT_SPECS } from '../data/aircraft';
import {
  hasLiftedOff,
  runwayLaunchPose,
  SPAWN_GHOST_SEC,
  takeoffControls,
  takeoffRotateKmh,
} from '../physics/airfieldTakeoff';
import { createFlightState, stepFlightPhysics } from '../physics/aerodynamics';
import { createDamageState } from '../physics/damage';
import { AIRFIELDS, queryTerrainForPhysics } from '../world/islandTerrain';

const blueBase = AIRFIELDS.find((a) => a.id === 'allied_main')!;
const redBase = AIRFIELDS.find((a) => a.id === 'enemy_main')!;

describe('Team runway departures & post-spawn ghost window', () => {
  it('each team starts on its OWN airfield with staggered lanes/rows, tyres on the deck', () => {
    const spec = AIRCRAFT_SPECS.i16_type10;
    const blue = Array.from({ length: 9 }, (_, i) => runwayLaunchPose('blue', i, spec, blueBase));
    const red = Array.from({ length: 10 }, (_, i) => runwayLaunchPose('red', i, spec, redBase));

    expect(blue.every((l) => l.pos.z > 0 && l.pos.z >= blueBase.minZ && l.pos.z <= blueBase.maxZ)).toBe(true);
    expect(red.every((l) => l.pos.z < 0 && l.pos.z >= redBase.minZ && l.pos.z <= redBase.maxZ)).toBe(true);
    expect(blue.every((l) => Math.abs(l.pos.x - blueBase.cx) <= 28)).toBe(true);
    expect(red.every((l) => Math.abs(l.pos.x - redBase.cx) <= 28)).toBe(true);
    expect(blue.every((l) => l.yaw === blueBase.spawnYaw)).toBe(true);
    expect(red.every((l) => l.yaw === redBase.spawnYaw)).toBe(true);

    for (let i = 0; i < 2; i++) {
      const d = Math.hypot(blue[i].pos.x - blue[i + 2].pos.x, blue[i].pos.z - blue[i + 2].pos.z);
      expect(d).toBeGreaterThanOrEqual(29);
      expect(blue[i + 2].launchDelaySec).toBeCloseTo(blue[i].launchDelaySec + 0.8, 5);
    }
    expect(Math.abs(blue[0].pos.x - blue[1].pos.x)).toBeCloseTo(18, 5);
    expect(queryTerrainForPhysics(blue[0].pos.x, blue[0].pos.z).onRunway).toBe(true);
    expect(queryTerrainForPhysics(red[0].pos.x, red[0].pos.z).onRunway).toBe(true);
    expect(SPAWN_GHOST_SEC).toBe(10);
  });

  it('rotates at a wing-loading-derived speed, full power, gear/flaps down until airborne', () => {
    const rotate = takeoffRotateKmh(AIRCRAFT_SPECS.i16_type10);
    expect(rotate).toBeGreaterThanOrEqual(105);
    expect(rotate).toBeLessThanOrEqual(140);
    expect(takeoffRotateKmh(AIRCRAFT_SPECS.lagg3_11)).toBeGreaterThan(rotate);

    const roll = takeoffControls({ iasKmh: rotate - 10 }, rotate);
    expect(roll.throttle).toBe(1);
    expect(roll.gearDown).toBe(true);
    expect(roll.flapsStage).toBe(2);
    expect(roll.brake).toBe(0);
    expect(roll.pitch).toBe(0);
    expect(takeoffControls({ iasKmh: rotate + 2 }, rotate).pitch).toBeGreaterThan(0);
    expect(hasLiftedOff({ isOnGround: true, pos: { x: 0, y: 22, z: 0 } }, 20.175)).toBe(false);
    expect(hasLiftedOff({ isOnGround: false, pos: { x: 0, y: 24, z: 0 } }, 20.175)).toBe(true);
  });

  it.each([
    ['i16_type10', blueBase, 0],
    ['i153', blueBase, 1],
    ['lagg3_11', redBase, 0],
    ['i16_type10', redBase, 1],
  ] as const)('%s accelerates and lifts off %s runway #%i within 14 s', (id, base, idx) => {
    const spec = AIRCRAFT_SPECS[id];
    const launch = runwayLaunchPose(base.team, idx, spec, base);
    const flight = createFlightState(`test_${id}`, launch.pos, launch.yaw, 0, true, spec);
    const damage = createDamageState(spec);
    const rotate = takeoffRotateKmh(spec);
    const dt = 1 / 120;
    let liftOffAt = -1;
    for (let i = 0; i < 14 * 120; i++) {
      stepFlightPhysics(flight, spec, damage, takeoffControls(flight, rotate), dt, queryTerrainForPhysics);
      if (hasLiftedOff(flight, base.elevation + 0.175)) {
        liftOffAt = i * dt;
        break;
      }
    }

    expect(damage.destroyed).toBe(false);
    expect(liftOffAt).toBeGreaterThan(2);
    expect(liftOffAt).toBeLessThan(14);
    const along = base.team === 'blue' ? launch.pos.z - flight.pos.z : flight.pos.z - launch.pos.z;
    expect(along).toBeGreaterThan(90);
    expect(flight.pos.y).toBeGreaterThan(base.elevation + 2.5);
    expect(Math.abs(flight.pos.x - base.cx)).toBeLessThan(28);
  });
});
