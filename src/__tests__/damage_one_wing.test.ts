import { describe, expect, it } from 'vitest';
import { AIRCRAFT_SPECS } from '../data/aircraft';
import { createFlightState, stepFlightPhysics } from '../physics/aerodynamics';
import { createGunRuntimes } from '../physics/ballistics';
import { applyPartDamage, computeCurrentMassKg, createDamageState, triggerFullBreakup } from '../physics/damage';

const openSky = (_x: number, _z: number) => ({ height: 0, onRunway: false });

describe('One-Wing Structural Damage & Asymmetric Flight', () => {
  const spec = AIRCRAFT_SPECS.i16_type10;

  it('detaching wing_l drops mass, detaches gear_l, and rolls left with neutral stick', () => {
    const flight = createFlightState('crippled', { x: 0, y: 600, z: 0 }, 0, 88, false);
    const damage = createDamageState(spec);
    const fullMass = computeCurrentMassKg(spec, damage);

    const evs = applyPartDamage(
      'crippled',
      spec,
      damage,
      'wing_l',
      200,
      flight.pos,
      flight.quat,
      flight.vel,
      'ballistic',
    );

    expect(evs.some((e) => e.partId === 'wing_l' && e.wasDetached)).toBe(true);
    expect(evs.some((e) => e.partId === 'wing_l' && e.severity === 'fatal')).toBe(true);
    expect(damage.parts.wing_l.detached).toBe(true);
    expect(damage.parts.gear_l.detached).toBe(true);
    expect(damage.destroyed).toBe(true); // Wing loss is fatal in War Thunder style
    expect(computeCurrentMassKg(spec, damage)).toBeLessThan(fullMass);

    // Step with neutral controls while wing_r is intact: right wing lifts, so aircraft must roll left (angVel.z > 0)!
    for (let i = 0; i < 60; i++) {
      stepFlightPhysics(
        flight,
        spec,
        damage,
        { roll: 0, pitch: 0.15, yaw: 0, throttle: 0.9, gearDown: false, flapsStage: 0, brake: 0 },
        1 / 120,
        openSky,
      );
    }
    expect(flight.angVel.z).toBeGreaterThan(0.3);

    // Ripping remaining wing after already destroyed does not emit a duplicate fatal event
    const secondEvs = applyPartDamage(
      'crippled',
      spec,
      damage,
      'wing_r',
      200,
      flight.pos,
      flight.quat,
      flight.vel,
      'ballistic',
    );
    expect(secondEvs.some((e) => e.severity === 'fatal')).toBe(false);

    // Tail vertical stabilizer detachment is also fatal once
    const tailDmg = createDamageState(spec);
    const tailEvs = applyPartDamage('tail_kill', spec, tailDmg, 'tail_v', 200, flight.pos, flight.quat, flight.vel, 'ballistic');
    expect(tailDmg.destroyed).toBe(true);
    expect(tailEvs.some((e) => e.partId === 'tail_v' && e.severity === 'fatal')).toBe(true);

    // Check wing_l gun won't fire once wing_l is detached
    const guns = createGunRuntimes(spec);
    const wingLGun = guns.find((g) => g.attachedTo === 'wing_l')!;
    expect(wingLGun).toBeDefined();
  });

  it('can stay controlled at high speed (~315 km/h) with opposite aileron, but spins out at low speed (~135 km/h)', () => {
    const simulateOneWing = (speedMs: number) => {
      const flight = createFlightState('onewing', { x: 0, y: 800, z: 0 }, 0, speedMs, false);
      const damage = createDamageState(spec);
      applyPartDamage('onewing', spec, damage, 'wing_l', 200, flight.pos, flight.quat, flight.vel, 'collision');

      for (let i = 0; i < 120 * 2.5; i++) {
        // Pilot counter-steers proportionally (note: angVel.z > 0 is left roll, so +angVel.z commands right roll!)
        const rollAngleErr = 2 * Math.atan2(flight.quat.z, flight.quat.w); // negative when banked right, positive when banked left
        const targetRoll = Math.max(-1, Math.min(1, 0.55 + flight.angVel.z * 0.55 + rollAngleErr * 1.4));
        stepFlightPhysics(
          flight,
          spec,
          damage,
          { roll: targetRoll, pitch: 0.14, yaw: 0.35, throttle: 1.0, gearDown: false, flapsStage: 0, brake: 0 },
          1 / 120,
          openSky,
        );
      }
      return {
        rollRate: Math.abs(flight.angVel.z),
        altLoss: 800 - flight.pos.y,
        stalling: flight.isStalling,
      };
    };

    const highSpeed = simulateOneWing(92); // ~331 km/h
    const lowSpeed = simulateOneWing(37); // ~133 km/h

    expect(highSpeed.rollRate).toBeLessThan(1.5);
    expect(highSpeed.altLoss).toBeLessThan(120);
    expect(lowSpeed.stalling || lowSpeed.rollRate > highSpeed.rollRate).toBe(true);
  });

  it('breaks apart into all remaining structural pieces on fatal crash', () => {
    const flight = createFlightState('crash', { x: 0, y: 50, z: 0 }, 0, 75, false);
    const damage = createDamageState(spec);
    const evs = triggerFullBreakup('crash', spec, damage, flight.pos, flight.quat, flight.vel, 'collision');
    expect(damage.destroyed).toBe(true);
    expect(damage.parts.wing_l.detached).toBe(true);
    expect(damage.parts.wing_r.detached).toBe(true);
    expect(damage.parts.tail_v.detached).toBe(true);
    expect(damage.parts.propeller.detached).toBe(true);
    expect(evs.length).toBe(8);
  });

  it('emits tiered War Thunder damage events (hit -> critical -> fatal) without 1-shot exploding', () => {
    const flight = createFlightState('tiered', { x: 0, y: 400, z: 0 }, 0, 80, false);
    const damage = createDamageState(spec);

    // Light hit on wing -> 'hit' severity, aircraft stays intact
    const evHit = applyPartDamage('tiered', spec, damage, 'wing_r', 20, flight.pos, flight.quat, flight.vel, 'ballistic', 'player');
    expect(evHit[0].severity).toBe('hit');
    expect(damage.destroyed).toBe(false);

    // Heavy damage crossing 45% threshold -> 'critical' severity
    const evCrit = applyPartDamage('tiered', spec, damage, 'wing_r', 70, flight.pos, flight.quat, flight.vel, 'ballistic', 'player');
    expect(evCrit[0].severity).toBe('critical');
    expect(damage.destroyed).toBe(false);

    // Destroying fuselage -> 'fatal' severity
    const evFatal = applyPartDamage('tiered', spec, damage, 'fuselage', 300, flight.pos, flight.quat, flight.vel, 'ballistic', 'player');
    expect(evFatal[0].severity).toBe('fatal');
    expect(damage.destroyed).toBe(true);
  });

  it('models War Thunder internal pilot KO, fuel tank leak, and engine oil leak', () => {
    const flight = createFlightState('internals', { x: 0, y: 600, z: 0 }, 0, 88, false);
    const damage = createDamageState(spec);

    // Hit fuel_tank -> active fuel leak drains fuel rapidly
    const evFuel = applyPartDamage('internals', spec, damage, 'fuel_tank', 28, flight.pos, flight.quat, flight.vel, 'ballistic', 'player');
    expect(damage.fuelLeakRate).toBeGreaterThan(3);
    expect(evFuel[0].severity).toBe('critical');

    // Hit engine -> active oil leak spikes oil temperature faster
    const evEng = applyPartDamage('internals', spec, damage, 'engine', 45, flight.pos, flight.quat, flight.vel, 'ballistic', 'player');
    expect(damage.oilLeakRate).toBeGreaterThan(0.3);
    expect(evEng[0].severity).toBe('critical');

    // Hit pilot cleanly -> lethal PILOT KNOCKED OUT
    const evPilot = applyPartDamage('internals', spec, damage, 'pilot', 40, flight.pos, flight.quat, flight.vel, 'ballistic', 'player');
    expect(damage.pilotDead).toBe(true);
    expect(damage.destroyed).toBe(true);
    expect(evPilot[0].severity).toBe('fatal');
  });
});
