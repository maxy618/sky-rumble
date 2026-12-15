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

    // 3. Gear & Flaps overspeed structural rip: sustained ~460 km/h IAS (velocity pinned
    // each step to isolate the stress mechanic from drag decay) tears both off in seconds.
    const overGear = createFlightState('gear_rip', { x: 0, y: 500, z: 0 }, 0, 128, true);
    const overGearDmg = createDamageState(spec);
    for (let i = 0; i < 120 * 6.0; i++) {
      const fwd = qRotateVec(overGear.quat, { x: 0, y: 0, z: -1 });
      const spd = 460 / 3.6;
      overGear.vel = { x: fwd.x * spd, y: fwd.y * spd, z: fwd.z * spd };
      stepFlightPhysics(
        overGear,
        spec,
        overGearDmg,
        { roll: 0, pitch: 0, yaw: 0, throttle: 1.0, gearDown: true, flapsStage: 2, brake: 0 },
        1 / 120,
        openSky,
      );
      if (overGearDmg.parts.gear_l.detached && overGear.flapsDamaged) break;
    }
    expect(overGearDmg.parts.gear_l.detached).toBe(true);
    expect(overGear.flapsDamaged).toBe(true);
  });

  it('loads flaps progressively: survives brief 300 km/h landing-flap overspeed, rips at extreme speed', () => {
    // ~308 km/h (86 m/s) with Stage-2 flaps at low altitude: as flaps extend over ~1.6s,
    // dynamic-pressure fatigue builds up over seconds but a brief excursion + retraction survives.
    const mild = createFlightState('flap_mild', { x: 0, y: 60, z: 0 }, 0, 86, false);
    const mildDmg = createDamageState(spec);
    for (let i = 0; i < 120 * 2.2; i++) {
      const thr = mild.iasKmh < 308 ? 1.0 : 0.35;
      stepFlightPhysics(mild, spec, mildDmg, { roll: 0, pitch: 0, yaw: 0, throttle: thr, gearDown: false, flapsStage: 2, brake: 0 }, 1 / 120, openSky);
    }
    expect(mild.flapsDamaged).toBe(false);
    expect(mild.flapsStress).toBeGreaterThan(0);
    for (let i = 0; i < 120 * 2.0; i++) {
      stepFlightPhysics(mild, spec, mildDmg, { roll: 0, pitch: 0, yaw: 0, throttle: 0.4, gearDown: true, flapsStage: 0, brake: 0 }, 1 / 120, openSky);
    }
    expect(mild.flapsStress).toBe(0);
    expect(mild.flapsDamaged).toBe(false);

    // Extreme overspeed (600 km/h, Stage-2 flaps): tears off in well under a second of load.
    // Throttle pumped to hold speed against the huge flap drag at that velocity.
    // Real-game scenario: player presses F (Stage-2 flaps) at ~600 km/h in level flight.
    // Flaps take ~1s to travel out; the load then tears them off quickly at that speed.
    const wild = createFlightState('flap_wild', { x: 0, y: 500, z: 0 }, 0, 167, true);
    const wildDmg = createDamageState(spec);
    for (let i = 0; i < 120 * 4; i++) {
      stepFlightPhysics(wild, spec, wildDmg, { roll: 0, pitch: 0, yaw: 0, throttle: 1.0, gearDown: false, flapsStage: 2, brake: 0 }, 1 / 120, openSky);
      if (wild.flapsDamaged) break;
    }
    // At 600 km/h the load tears the flaps off during the deployment itself (within the
    // 4s window) — extreme overspeed must NOT be survivable, unlike the mild case above.
    expect(wild.flapsDamaged).toBe(true);
    // Sustained overspeed pins the load: hold ~430 km/h IAS by resetting velocity each
    // step (isolates the stress mechanic from drag decay). Flaps must tear off within
    // seconds of sustained load at that speed (limit 285 km/h).
    const pinned = createFlightState('flap_pinned', { x: 0, y: 500, z: 0 }, 0, 111, true);
    const pinnedDmg = createDamageState(spec);
    pinned.flapsPos = 1;
    let ripTime2 = -1;
    for (let i = 0; i < 120 * 6; i++) {
      const fwd = qRotateVec(pinned.quat, { x: 0, y: 0, z: -1 });
      const spd = 430 / 3.6;
      pinned.vel = { x: fwd.x * spd, y: fwd.y * spd, z: fwd.z * spd };
      stepFlightPhysics(pinned, spec, pinnedDmg, { roll: 0, pitch: 0, yaw: 0, throttle: 0.6, gearDown: false, flapsStage: 2, brake: 0 }, 1 / 120, openSky);
      if (pinned.flapsDamaged) { ripTime2 = i / 120; break; }
    }
    expect(pinned.flapsDamaged).toBe(true);
    expect(ripTime2).toBeGreaterThan(0);
    expect(ripTime2).toBeLessThan(6.0);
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

  it('decelerates and scrapes fuselage non-lethally on smooth runway belly landing, syncs ripped gear, and triggers G-LOC', () => {
    // 1. Controlled gear-up runway belly landing at ~165 km/h (46 m/s)
    const belly = createFlightState('belly', { x: 0, y: RUNWAY_SURFACE_Y + 0.80, z: 0 }, 0, 46, false);
    const bellyDmg = createDamageState(spec);
    const initFuseHp = bellyDmg.parts.fuselage.hp;
    let sawScrape = false;
    for (let i = 0; i < 120 * 3.0; i++) {
      stepFlightPhysics(
        belly,
        spec,
        bellyDmg,
        { roll: 0, pitch: 0.05, yaw: 0, throttle: 0, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        runwayGround,
      );
      if (belly.bellyScraping) sawScrape = true;
    }
    const finalSpd = Math.hypot(belly.vel.x, belly.vel.z);
    expect(sawScrape).toBe(true);
    expect(finalSpd).toBeLessThan(26); // Decelerated > 20 m/s in 3s!
    expect(bellyDmg.parts.fuselage.hp).toBeLessThan(initFuseHp);
    expect(bellyDmg.destroyed).toBe(false);

    // 2. Detached landing gear forces gearDown=false and gearPos=0
    const noGear = createFlightState('nogear', { x: 0, y: 400, z: 0 }, 0, 50, true);
    const noGearDmg = createDamageState(spec);
    noGearDmg.parts.gear_l.detached = true;
    noGearDmg.parts.gear_r.detached = true;
    stepFlightPhysics(
      noGear,
      spec,
      noGearDmg,
      { roll: 0, pitch: 0, yaw: 0, throttle: 0.6, gearDown: true, flapsStage: 0, brake: 0 },
      1 / 120,
      openSky,
    );
    expect(noGear.gearPos).toBe(0);
    expect(noGear.gearDown).toBe(false);

    // 3. Cumulative G-LOC blackout triggers above 5.2G and recovers at 1G
    const gloc = createFlightState('gloc', { x: 0, y: 1200, z: 0 }, 0, 145, false);
    const glocDmg = createDamageState(spec);
    for (let i = 0; i < 120 * 3.0; i++) {
      const spd = Math.hypot(gloc.vel.x, gloc.vel.y, gloc.vel.z) || 145;
      gloc.vel = {
        x: (gloc.vel.x / spd) * 145,
        y: (gloc.vel.y / spd) * 145,
        z: (gloc.vel.z / spd) * 145,
      };
      stepFlightPhysics(
        gloc,
        spec,
        glocDmg,
        { roll: 0, pitch: 0.65, yaw: 0, throttle: 1.0, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        openSky,
      );
      if (gloc.gLocActive) break;
    }
    expect(gloc.gLocActive).toBe(true);
    expect(gloc.gBlackout).toBeGreaterThanOrEqual(0.95);

    gloc.angVel = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < 120 * 3.0; i++) {
      stepFlightPhysics(
        gloc,
        spec,
        glocDmg,
        { roll: 0, pitch: 0, yaw: 0, throttle: 0.8, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        openSky,
      );
    }
    expect(gloc.gLocActive).toBe(false);
    expect(gloc.gBlackout).toBeLessThan(0.45);
  });

  it('drains G-stamina under sustained high-G, keeps conscious blackout reactive, and unloads on true G-LOC', () => {
    // 1. Sustained ~6G pull at 145 m/s drains stamina and builds blackout while still conscious.
    const tired = createFlightState('gstam', { x: 0, y: 1200, z: 0 }, 0, 145, false);
    const tiredDmg = createDamageState(spec);
    let sawConsciousBlackout = false;
    for (let i = 0; i < 120 * 6.0; i++) {
      const spd = Math.hypot(tired.vel.x, tired.vel.y, tired.vel.z) || 145;
      tired.vel = {
        x: (tired.vel.x / spd) * 145,
        y: (tired.vel.y / spd) * 145,
        z: (tired.vel.z / spd) * 145,
      };
      stepFlightPhysics(
        tired,
        spec,
        tiredDmg,
        { roll: 0, pitch: 0.65, yaw: 0, throttle: 1.0, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        openSky,
      );
      if (!tired.gLocActive && tired.gBlackout > 0.45 && tired.gBlackout < 0.9) sawConsciousBlackout = true;
      if (tired.gLocActive) break;
    }
    expect(tired.gStamina).toBeLessThan(0.85);
    expect(sawConsciousBlackout).toBe(true);

    // 2. Conscious blackout (not G-LOC): instructor must still answer a roll input.
    const conscious = createFlightState('gconscious', { x: 0, y: 1200, z: 0 }, 0, 120, false);
    const consciousDmg = createDamageState(spec);
    conscious.gBlackout = 0.65;
    conscious.gLocActive = false;
    const instC = new WarThunderInstructor({ x: 0, y: 0.015, z: -1 });
    const cmdC = instC.update(conscious, spec, consciousDmg, { roll: 1, pitch: 0, yaw: 0 }, 1 / 120);
    expect(Math.abs(cmdC.roll)).toBeGreaterThan(0.05);

    // 3. True unconsciousness (G-LOC): controls relax to near-neutral damping only.
    const uncons = createFlightState('gloc2', { x: 0, y: 1200, z: 0 }, 0, 120, false);
    const unconsDmg = createDamageState(spec);
    uncons.gBlackout = 1.0;
    uncons.gLocActive = true;
    uncons.angVel = { x: 0, y: 0, z: 0 };
    const instU = new WarThunderInstructor({ x: 0, y: 0.015, z: -1 });
    const cmdU = instU.update(uncons, spec, unconsDmg, { roll: 1, pitch: 1, yaw: 0 }, 1 / 120);
    expect(Math.abs(cmdU.roll)).toBeLessThanOrEqual(0.25);
    expect(Math.abs(cmdU.pitch)).toBeLessThanOrEqual(0.25);

    // 4. Dropping the G unloads the pilot: stamina recovers and G-LOC clears.
    tired.gLocActive = false;
    tired.gBlackout = 0.2;
    tired.gStamina = 0.4;
    tired.angVel = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < 120 * 6.0; i++) {
      stepFlightPhysics(
        tired,
        spec,
        tiredDmg,
        { roll: 0, pitch: 0, yaw: 0, throttle: 0.8, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        openSky,
      );
    }
    expect(tired.gStamina).toBeGreaterThan(0.4);
    expect(tired.gLocActive).toBe(false);
  });
});
