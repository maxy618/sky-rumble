import { describe, expect, it } from 'vitest';
import { AIRCRAFT_SPECS } from '../data/aircraft';
import { createFlightState, stepFlightPhysics } from '../physics/aerodynamics';
import { createDamageState } from '../physics/damage';
import { WarThunderInstructor } from '../physics/instructor';

const flatGround = (_x: number, _z: number) => ({ height: 10, onRunway: true });
const openSky = (_x: number, _z: number) => ({ height: 0, onRunway: false });

describe('I-16 Type 10 Aerodynamics', () => {
  const spec = AIRCRAFT_SPECS.i16_type10;

  it('accelerates down the runway and lifts off cleanly with nose-up pitch', () => {
    const flight = createFlightState('test', { x: 0, y: 11.4, z: 350 }, 0, 0, true);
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
          flapsStage: 2, // Takeoff flaps
          brake: 0,
        },
        dt,
        flatGround,
      );
      if (!flight.isOnGround && flight.pos.y > 14) {
        liftedOff = true;
        liftoffSpeedKmh = flight.iasKmh;
        break;
      }
    }

    expect(liftedOff).toBe(true);
    expect(liftoffSpeedKmh).toBeGreaterThan(105);
    expect(liftoffSpeedKmh).toBeLessThan(185);
  });

  it('reaches realistic sea-level and 3160m top speeds for I-16 Type 10', () => {
    const runCruiseAtAlt = (altM: number) => {
      const flight = createFlightState('cruise', { x: 0, y: altM, z: 0 }, 0, 100, false);
      const damage = createDamageState(spec);
      const inst = new WarThunderInstructor({ x: 0, y: 0.015, z: -1 });
      const dt = 1 / 120;

      for (let i = 0; i < 120 * 22; i++) {
        // Gentle altitude-hold pitch bias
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
    // 1. Stall test
    const slowFlight = createFlightState('stall', { x: 0, y: 600, z: 0 }, 0, 29, false); // ~104 km/h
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

    // 2. Overspeed Vne wing rip test (low-altitude steep dive > 700 km/h IAS)
    const diveFlight = createFlightState('dive', { x: 0, y: 1200, z: 0 }, 0, 218, false); // ~734 km/h IAS!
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
});
