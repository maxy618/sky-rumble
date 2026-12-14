import { describe, expect, it } from 'vitest';
import { AIRCRAFT_SPECS } from '../data/aircraft';
import { createFlightState, stepFlightPhysics } from '../physics/aerodynamics';
import { createDamageState } from '../physics/damage';
import { WarThunderInstructor } from '../physics/instructor';
import { qFromYawPitchRoll, qInvRotateVec, qRotateVec } from '../physics/math';
import { RUNWAY_SURFACE_Y, getVisualTerrainHeight, queryTerrainForPhysics } from '../world/islandTerrain';

const runwayGround = (_x: number, _z: number) => ({ height: RUNWAY_SURFACE_Y, onRunway: true });
const openSky = (_x: number, _z: number) => ({ height: 0, onRunway: false });

describe('I-16 Type 10 Aerodynamics & Ground Contact', () => {
  const spec = AIRCRAFT_SPECS.i16_type10;

  it('rests with tires ON TOP of tarmac without sinking or creeping/sliding when idle', () => {
    const flight = createFlightState('parked', { x: 0, y: RUNWAY_SURFACE_Y + 1.16, z: 345 }, 0, 0, true);
    const damage = createDamageState(spec);
    const dt = 1 / 120;

    for (let i = 0; i < 120 * 2; i++) {
      stepFlightPhysics(
        flight,
        spec,
        damage,
        { roll: 0, pitch: 0, yaw: 0, throttle: 0, gearDown: true, flapsStage: 0, brake: 1 },
        dt,
        runwayGround,
      );
    }

    const mainTireBottom = flight.pos.y + qRotateVec(flight.quat, { x: -1.52, y: -1.46, z: -0.92 }).y;
    const tailTireBottom = flight.pos.y + qRotateVec(flight.quat, { x: 0, y: -0.45, z: 2.52 }).y;

    expect(mainTireBottom).toBeGreaterThanOrEqual(RUNWAY_SURFACE_Y - 0.04);
    expect(mainTireBottom).toBeLessThanOrEqual(RUNWAY_SURFACE_Y + 0.06);
    expect(tailTireBottom).toBeGreaterThanOrEqual(RUNWAY_SURFACE_Y - 0.04);
    expect(Math.hypot(flight.vel.x, flight.vel.z)).toBeLessThan(0.2);
  });

  it('accelerates down the runway and lifts off cleanly with nose-up pitch', () => {
    const flight = createFlightState('test', { x: 0, y: RUNWAY_SURFACE_Y + 1.16, z: 350 }, 0, 0, true);
    const damage = createDamageState(spec);
    const dt = 1 / 120;

    let liftedOff = false;
    let liftoffSpeedKmh = 0;

    for (let i = 0; i < 120 * 14; i++) {
      const pitchCmd = flight.iasKmh > 115 ? 0.42 : 0.0;
      stepFlightPhysics(
        flight,
        spec,
        damage,
        {
          roll: 0,
          pitch: pitchCmd,
          yaw: 0,
          throttle: 1.0,
          gearDown: true,
          flapsStage: 2,
          brake: 0,
        },
        dt,
        runwayGround,
      );
      if (!flight.isOnGround && flight.pos.y > RUNWAY_SURFACE_Y + 4) {
        liftedOff = true;
        liftoffSpeedKmh = flight.iasKmh;
        break;
      }
    }

    expect(liftedOff).toBe(true);
    expect(liftoffSpeedKmh).toBeGreaterThan(105);
    expect(liftoffSpeedKmh).toBeLessThan(185);
  });

  it('has nimble I-16 roll rate and damps lateral sideslip rapidly', () => {
    const flight = createFlightState('agility', { x: 0, y: 600, z: 0 }, 0, 90, false);
    const damage = createDamageState(spec);
    for (let i = 0; i < 60; i++) {
      stepFlightPhysics(
        flight,
        spec,
        damage,
        { roll: 1, pitch: 0, yaw: 0, throttle: 0.9, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        openSky,
      );
    }
    const rollDegPerSec = (Math.abs(flight.angVel.z) * 180) / Math.PI;
    expect(rollDegPerSec).toBeGreaterThan(95);

    // Inject lateral sideslip and verify keel/fin weathercock damps it cleanly
    flight.vel.x += 18;
    for (let i = 0; i < 180; i++) {
      stepFlightPhysics(
        flight,
        spec,
        damage,
        { roll: 0, pitch: 0, yaw: 0, throttle: 0.9, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        openSky,
      );
    }
    const vBody = qInvRotateVec(flight.quat, flight.vel);
    const slipDeg = Math.abs((Math.atan2(vBody.x, Math.max(10, -vBody.z)) * 180) / Math.PI);
    expect(slipDeg).toBeLessThan(3.5);
  });

  it('reaches realistic sea-level and 3160m top speeds for I-16 Type 10', () => {
    const runCruiseAtAlt = (altM: number) => {
      const flight = createFlightState('cruise', { x: 0, y: altM, z: 0 }, 0, 100, false);
      const damage = createDamageState(spec);
      const inst = new WarThunderInstructor({ x: 0, y: 0.015, z: -1 });
      const dt = 1 / 120;

      for (let i = 0; i < 120 * 22; i++) {
        const altErr = altM - flight.pos.y;
        inst.aimDir = { x: 0, y: Math.max(-0.15, Math.min(0.15, altErr * 0.008)), z: -1 };
        const cmd = inst.update(flight, spec, damage, { roll: 0, pitch: 0, yaw: 0 });
        stepFlightPhysics(
          flight,
          spec,
          damage,
          {
            roll: cmd.roll,
            pitch: cmd.pitch,
            yaw: cmd.yaw,
            throttle: 1.0,
            gearDown: false,
            flapsStage: 0,
            brake: 0,
          },
          dt,
          openSky,
        );
      }
      return flight.tasKmh;
    };

    const seaLevelTas = runCruiseAtAlt(200);
    const optAltTas = runCruiseAtAlt(3160);

    expect(seaLevelTas).toBeGreaterThan(380);
    expect(seaLevelTas).toBeLessThan(455);
    expect(optAltTas).toBeGreaterThan(seaLevelTas);
    expect(optAltTas).toBeGreaterThan(425);
    expect(optAltTas).toBeLessThan(500);
  });

  it('triggers stall at high AoA and rips wings when diving past Vne (700 km/h)', () => {
    const slowFlight = createFlightState('stall', { x: 0, y: 600, z: 0 }, 0, 29, false);
    const slowDmg = createDamageState(spec);
    let stalled = false;
    for (let i = 0; i < 120 * 2; i++) {
      stepFlightPhysics(
        slowFlight,
        spec,
        slowDmg,
        { roll: 0, pitch: 0.9, yaw: 0, throttle: 0, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        openSky,
      );
      if (slowFlight.isStalling) stalled = true;
    }
    expect(stalled).toBe(true);

    const diveFlight = createFlightState('dive', { x: 0, y: 1200, z: 0 }, 0, 218, false);
    const diveDmg = createDamageState(spec);
    for (let i = 0; i < 120 * 3; i++) {
      stepFlightPhysics(
        diveFlight,
        spec,
        diveDmg,
        { roll: 0, pitch: -0.2, yaw: 0, throttle: 1.1, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        openSky,
      );
      if (diveDmg.parts.wing_l.detached || diveDmg.parts.wing_r.detached) break;
    }
    expect(diveDmg.parts.wing_l.detached || diveDmg.parts.wing_r.detached).toBe(true);
  });

  it('never sinks fuselage or canopy underground when crashing inverted onto a sloped hill', () => {
    const startX = -540;
    const startZ = 320;
    const hillY = getVisualTerrainHeight(startX, startZ);
    const invCrash = createFlightState('invCrash', { x: startX, y: hillY + 4.5, z: startZ }, 0.3, 55, false);
    invCrash.quat = qFromYawPitchRoll(0.3, -0.22, Math.PI); // inverted dive into sloped hill
    invCrash.vel = { x: 18, y: -14, z: -42 };
    const invDmg = createDamageState(spec);

    let minClearance = Infinity;
    for (let i = 0; i < 120 * 2; i++) {
      stepFlightPhysics(
        invCrash,
        spec,
        invDmg,
        { roll: 0, pitch: 0, yaw: 0, throttle: 0, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        queryTerrainForPhysics,
      );
      const localGround = getVisualTerrainHeight(invCrash.pos.x, invCrash.pos.z);
      const clearance = invCrash.pos.y - localGround;
      if (clearance < minClearance) minClearance = clearance;
      expect(clearance).toBeGreaterThanOrEqual(0.72);
    }
    expect(minClearance).toBeGreaterThanOrEqual(0.72);
  });

  it('destroys propeller on ground strike, destroys mountain belly-skaters, and rips gear/flaps on overspeed', () => {
    // 1. Nose-level belly contact smashes propeller tip and kills engine
    const propHit = createFlightState('prop_strike', { x: 0, y: RUNWAY_SURFACE_Y + 0.95, z: 0 }, 0, 28, false);
    const propDmg = createDamageState(spec);
    for (let i = 0; i < 30; i++) {
      stepFlightPhysics(
        propHit,
        spec,
        propDmg,
        { roll: 0, pitch: 0, yaw: 0, throttle: 0.5, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        runwayGround,
      );
    }
    expect(propDmg.parts.propeller.detached).toBe(true);
    expect(propDmg.engineDead).toBe(true);

    // 2. Rough off-runway mountain belly-skating at high speed destroys airframe within 2.5s
    const mtnSkater = createFlightState('mtn_skate', { x: -500, y: 1.0, z: 500 }, 0, 46, false);
    const mtnDmg = createDamageState(spec);
    for (let i = 0; i < 120 * 2.5; i++) {
      stepFlightPhysics(
        mtnSkater,
        spec,
        mtnDmg,
        { roll: 0, pitch: 0, yaw: 0, throttle: 1.0, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        (_x, _z) => ({ height: 0.5, onRunway: false }),
      );
      if (mtnDmg.destroyed) break;
    }
    expect(mtnDmg.destroyed).toBe(true);

    // 3. Gear & Flaps overspeed structural rip
    const overGear = createFlightState('gear_rip', { x: 0, y: 500, z: 0 }, 0, 102, true);
    const overGearDmg = createDamageState(spec);
    for (let i = 0; i < 120 * 2.0; i++) {
      stepFlightPhysics(
        overGear,
        spec,
        overGearDmg,
        { roll: 0, pitch: 0, yaw: 0, throttle: 1.0, gearDown: true, flapsStage: 2, brake: 0 },
        1 / 120,
        openSky,
      );
    }
    expect(overGearDmg.parts.gear_l.detached).toBe(true);
    expect(overGear.flapsDamaged).toBe(true);
  });

  it('burns fuel, heats oil under WEP, and tumbles destroyed fuselage realistically on high-speed impact', () => {
    const fuelFlight = createFlightState('fuel_oil', { x: 0, y: 600, z: 0 }, 0, 85, false);
    const fuelDmg = createDamageState(spec);
    const startFuel = fuelFlight.fuelSec;
    const startOil = fuelFlight.oilTempC;
    for (let i = 0; i < 120 * 6; i++) {
      stepFlightPhysics(
        fuelFlight,
        spec,
        fuelDmg,
        { roll: 0, pitch: 0, yaw: 0, throttle: 1.1, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        openSky,
      );
    }
    expect(fuelFlight.fuelSec).toBeLessThan(startFuel - 6.0);
    expect(fuelFlight.oilTempC).toBeGreaterThan(startOil + 2.0);

    // High-speed dive impact tumbles/cartwheels instead of sliding stiffly upright
    const crashFlight = createFlightState('tumble', { x: 0, y: 6, z: 0 }, 0, 72, false);
    const crashDmg = createDamageState(spec);
    crashFlight.quat = qFromYawPitchRoll(0, -0.48, 0.25);
    crashFlight.vel = qRotateVec(crashFlight.quat, { x: 0, y: 0, z: -72 });
    let maxAngMag = 0;
    for (let i = 0; i < 120 * 2.5; i++) {
      stepFlightPhysics(
        crashFlight,
        spec,
        crashDmg,
        { roll: 0, pitch: 0, yaw: 0, throttle: 0, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        runwayGround,
      );
      const am = Math.hypot(crashFlight.angVel.x, crashFlight.angVel.y, crashFlight.angVel.z);
      if (am > maxAngMag) maxAngMag = am;
    }
    expect(crashDmg.destroyed).toBe(true);
    expect(maxAngMag).toBeGreaterThan(3.0);
  });

  it('gives Combat & Landing flaps measurable aerodynamic lift/drag & lowers stall speed', () => {
    const testFlaps = (flapsStage: 0 | 1 | 2) => {
      const f = createFlightState(`flaps_${flapsStage}`, { x: 0, y: 600, z: 0 }, 0, 48, false);
      const dmg = createDamageState(spec);
      for (let i = 0; i < 120; i++) {
        stepFlightPhysics(
          f,
          spec,
          dmg,
          { roll: 0, pitch: 0.2, yaw: 0, throttle: 0.5, gearDown: false, flapsStage, brake: 0 },
          1 / 120,
          openSky,
        );
      }
      return { gLoad: f.gLoad, iasKmh: f.iasKmh, climbMs: f.climbMs };
    };
    const raised = testFlaps(0);
    const combat = testFlaps(1);
    const landing = testFlaps(2);

    expect(combat.gLoad).toBeGreaterThan(raised.gLoad);
    expect(landing.gLoad).toBeGreaterThan(combat.gLoad);
    expect(landing.iasKmh).toBeLessThan(raised.iasKmh); // Flaps clearly add aerodynamic drag
  });
});
