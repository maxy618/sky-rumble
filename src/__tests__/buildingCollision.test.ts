import { describe, expect, it } from 'vitest';
import { AIRCRAFT_SPECS } from '../data/aircraft';
import { createFlightState, stepFlightPhysics } from '../physics/aerodynamics';
import { resolveBuildingCollisions } from '../physics/buildingCollision';
import { createDamageState } from '../physics/damage';
import { WarThunderInstructor } from '../physics/instructor';
import { qFromYawPitchRoll, qRotateVec } from '../physics/math';
import { ColliderWorld } from '../world/colliderWorld';

const openSky = (_x: number, _z: number) => ({ height: 0, onRunway: false });

describe('Building collision: OBB footprints, swept hull, AI parity', () => {
  const spec = AIRCRAFT_SPECS.i16_type10;

  it('OBB collider covers rotated corners that an axis-aligned box misses', () => {
    const cw = new ColliderWorld();
    // House 14x12 rotated 45° at origin, height 0..16.
    cw.addBoxOriented('house45', 0, 0, 7.6, 6.6, Math.PI / 4, -2, 16);
    // Local corner (7.6, 6.6) rotated +45deg lands at world (10.04, -0.71): a point
    // just inside that corner must hit, though an axis-aligned 7.6 box would miss it.
    const corner = { x: 9.3, y: 8, z: -0.66 };
    const hit = cw.queryPointCollisionDetailed(corner, 0.8);
    expect(hit).not.toBeNull();
    expect(hit!.collider.id).toBe('house45');
    // Push-out must move the point OUT of the oriented box.
    const pushed = { x: corner.x + hit!.pushOut.x, y: corner.y + hit!.pushOut.y, z: corner.z + hit!.pushOut.z };
    expect(cw.queryPointCollisionDetailed(pushed, 0.8)).toBeNull();
    // Far away: no hit.
    expect(cw.queryPointCollisionDetailed({ x: 40, y: 8, z: 0 }, 0.8)).toBeNull();
  });

  it('fast aircraft cannot tunnel through a thin house wall (swept resolver)', () => {
    const cw = new ColliderWorld();
    cw.addBoxOriented('wall_house', 0, 0, 7.6, 6.6, 0, -2, 16);
    const flight = createFlightState('player', { x: -30, y: 10, z: 0 }, 0, 0, false);
    flight.quat = qFromYawPitchRoll(Math.PI / 2, 0, 0); // nose toward +X
    flight.vel = { x: 210, y: 0, z: 0 };
    const damage = createDamageState(spec);
    const host = { id: 'player', spec, flight, damage };
    let collided = false;
    for (let i = 0; i < 120; i++) {
      const prev = { ...flight.pos };
      flight.pos.x += flight.vel.x * (1 / 120);
      flight.pos.y += flight.vel.y * (1 / 120);
      flight.pos.z += flight.vel.z * (1 / 120);
      const evs = resolveBuildingCollisions(cw, host, prev);
      if (evs.length > 0) collided = true;
      // The nose (prop sample at z=-2.55 local) must never end up deep inside.
      const nose = { x: flight.pos.x, y: flight.pos.y, z: flight.pos.z };
      const fwd = qRotateVec(flight.quat, { x: 0, y: 0, z: -1 });
      nose.x += fwd.x * 2.55; nose.y += fwd.y * 2.55; nose.z += fwd.z * 2.55;
      expect(nose.x).toBeLessThanOrEqual(7.6 + 0.8);
      if (collided) break;
    }
    expect(collided).toBe(true);
  });

  it('wing clip against a tower face detaches the struck wing', () => {
    const cw = new ColliderWorld();
    cw.addBoxOriented('tower', 0, 0, 16, 16, 0.3, -4, 120);
    const flight = createFlightState('player', { x: -14, y: 60, z: 0 }, 0, 0, false);
    flight.quat = qFromYawPitchRoll(0, 0, 0); // nose -Z, wings along X
    flight.vel = { x: 40, y: 0, z: -30 };
    const damage = createDamageState(spec);
    const host = { id: 'player', spec, flight, damage };
    let detached = false;
    for (let i = 0; i < 120; i++) {
      const prev = { ...flight.pos };
      flight.pos.x += flight.vel.x * (1 / 120);
      flight.pos.y += flight.vel.y * (1 / 120);
      flight.pos.z += flight.vel.z * (1 / 120);
      const evs = resolveBuildingCollisions(cw, host, prev);
      if (evs.some((e) => e.wasDetached)) detached = true;
      if (detached) break;
    }
    expect(detached).toBe(true);
    expect(damage.parts.wing_l.detached || damage.parts.wing_r.detached).toBe(true);
  });

  it('bullet segment sweep hits a thin OBB wall between endpoints', () => {
    const cw = new ColliderWorld();
    cw.addBoxOriented('thin_house', 0, 0, 6.6, 5.6, 0.9, -2, 14);
    const hit = cw.querySegmentHit({ x: -14, y: 8, z: -14 }, { x: 14, y: 8, z: 14 }, () => -10);
    expect(hit).not.toBeNull();
    expect(hit!.hit).toBe(true);
    const miss = cw.querySegmentHit({ x: -14, y: 40, z: -14 }, { x: 14, y: 40, z: 14 }, () => -10);
    expect(miss).toBeNull();
  });
});

describe('Cockpit loop: mouse loop completes without spin, manual S does not chatter', () => {
  const spec = AIRCRAFT_SPECS.i16_type10;

  it('mouse-pitched full loop: nose rotates through vertical and back without roll spin', () => {
    const flight = createFlightState('looper', { x: 0, y: 1600, z: 0 }, 0, 132, false);
    const damage = createDamageState(spec);
    const inst = new WarThunderInstructor({ x: 0, y: 0.015, z: -1 });
    const dt = 1 / 120;
    let maxAbsRollCmd = 0;
    let sawVertical = false;
    let sawInverted = false;
    // Drive the aim circle up/over/back down: total pitch rotation 2π over ~5 s.
    const totalSteps = 120 * 7;
    for (let i = 0; i < totalSteps; i++) {
      inst.rotateAimByDelta(0, (2 * Math.PI) / totalSteps);
      const cmd = inst.update(flight, spec, damage, { roll: 0, pitch: 0, yaw: 0 }, dt);
      if (Math.abs(flight.quat.y) < 0.999) maxAbsRollCmd = Math.max(maxAbsRollCmd, Math.abs(cmd.roll));
      stepFlightPhysics(
        flight, spec, damage,
        { roll: cmd.roll, pitch: cmd.pitch, yaw: cmd.yaw, throttle: 1.0, gearDown: false, flapsStage: 0, brake: 0 },
        dt, openSky,
      );
      const fwd = qRotateVec(flight.quat, { x: 0, y: 0, z: -1 });
      if (fwd.y > 0.9) sawVertical = true;
      if (fwd.y < -0.9) sawInverted = true;
    }
    expect(sawVertical).toBe(true);
    expect(sawInverted).toBe(true);
    // No sustained roll spin while looping (brief transients at the very top are OK).
    expect(maxAbsRollCmd).toBeLessThan(0.95);
    expect(Number.isFinite(flight.pos.x + flight.pos.y + flight.pos.z)).toBe(true);
    expect(flight.pos.y).toBeGreaterThan(200);
  });

  it('held manual pitch (S key loop) keeps stick sign without fore-aft chatter', () => {
    const flight = createFlightState('manual', { x: 0, y: 900, z: 0 }, 0, 95, false);
    const damage = createDamageState(spec);
    const inst = new WarThunderInstructor({ x: 0, y: 0.015, z: -1 });
    const dt = 1 / 120;
    let prevSign = 0;
    let signFlips = 0;
    let minCmd = Infinity;
    for (let i = 0; i < 120 * 4; i++) {
      const cmd = inst.update(flight, spec, damage, { roll: 0, pitch: 1, yaw: 0 }, dt);
      const s = cmd.pitch > 0.02 ? 1 : cmd.pitch < -0.02 ? -1 : 0;
      if (s !== 0) {
        if (prevSign !== 0 && s !== prevSign) signFlips++;
        prevSign = s;
      }
      minCmd = Math.min(minCmd, cmd.pitch);
      stepFlightPhysics(
        flight, spec, damage,
        { roll: cmd.roll, pitch: cmd.pitch, yaw: cmd.yaw, throttle: 1.0, gearDown: false, flapsStage: 0, brake: 0 },
        dt, openSky,
      );
    }
    expect(signFlips).toBeLessThanOrEqual(1);
    expect(minCmd).toBeGreaterThan(-0.05);
  });
});
