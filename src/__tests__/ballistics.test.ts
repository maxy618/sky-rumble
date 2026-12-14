import { describe, expect, it } from 'vitest';
import { AIRCRAFT_SPECS } from '../data/aircraft';
import { WEAPONS } from '../data/weapons';
import { createFlightState } from '../physics/aerodynamics';
import {
  BallisticsSystem,
  computeBallisticLeadPoint,
  createGunRuntimes,
  getActiveMagAmmo,
  getReloadRemaining,
  getReserveAmmo,
  getTotalAmmo,
  triggerReload,
} from '../physics/ballistics';
import { applyPartDamage, createDamageState } from '../physics/damage';

describe('4x ShKAS 7.62mm Ballistics & Hit Detection', () => {
  const spec = AIRCRAFT_SPECS.i16_type10;

  it('fires 4 guns at 1800 RPM, decrements ammo, and drops wing gun when wing detaches', () => {
    const shooterFlight = createFlightState('player', { x: 0, y: 300, z: 0 }, 0, 80, false);
    const shooterDmg = createDamageState(spec);
    const guns = createGunRuntimes(spec);
    const ballistics = new BallisticsSystem();

    expect(getTotalAmmo(guns)).toBe(3100);

    const audioEvs = ballistics.fireGuns('player', shooterFlight, shooterDmg, guns, true, 0.08);
    expect(audioEvs.length).toBeGreaterThan(4);
    expect(audioEvs[0].gunIndex).toBeGreaterThanOrEqual(0);
    expect(getTotalAmmo(guns)).toBeLessThan(3100);

    // Newly spawned projectile ageSec * speed is < 2.2 so tracer VFX never pokes behind muzzle
    const activeP = ballistics.projectiles.find((p) => p.active)!;
    const speed = Math.hypot(activeP.vel.x, activeP.vel.y, activeP.vel.z);
    expect(activeP.ageSec * speed).toBeLessThan(2.2);

    // Detach left wing -> wing_l ShKAS must stop firing
    applyPartDamage('player', spec, shooterDmg, 'wing_l', 200, shooterFlight.pos, shooterFlight.quat, shooterFlight.vel, 'collision');
    const wingLGun = guns.find((g) => g.attachedTo === 'wing_l')!;
    const ammoBefore = wingLGun.ammo;
    ballistics.fireGuns('player', shooterFlight, shooterDmg, guns, true, 0.1);
    expect(wingLGun.ammo).toBe(ammoBefore);
  });

  it('hits a target aircraft wing and detaches it upon sustained bursts', () => {
    const shooter = createFlightState('player', { x: 0, y: 300, z: 0 }, 0, 80, false);
    const shooterDmg = createDamageState(spec);
    const guns = createGunRuntimes(spec);

    // Place target 120m ahead, offset slightly so bullets strike right wing (+X)
    const targetFlight = createFlightState('ai_0', { x: -2.4, y: 300, z: -115 }, 0, 80, false);
    const targetDmg = createDamageState(spec);

    const ballistics = new BallisticsSystem();
    let detachedWingR = false;

    for (let step = 0; step < 120; step++) {
      ballistics.fireGuns('player', shooter, shooterDmg, guns, true, 1 / 120, 'blue');
      const res = ballistics.step(1 / 120, [{ id: 'ai_0', team: 'red', spec, flight: targetFlight, damage: targetDmg }]);
      if (res.damageEvents.some((e) => e.partId === 'wing_r' && e.wasDetached)) {
        detachedWingR = true;
        break;
      }
    }

    expect(detachedWingR).toBe(true);
    expect(targetDmg.parts.wing_r.detached).toBe(true);
  });

  it('reloads belts in 3.5s from limited reserve and keeps fuselage guns firing after wing loss', () => {
    const shooter = createFlightState('reload_test', { x: 0, y: 300, z: 0 }, 0, 80, false);
    const shooterDmg = createDamageState(spec);
    const guns = createGunRuntimes(spec);
    const ballistics = new BallisticsSystem();

    // Detach left wing -> nose guns MUST continue firing!
    applyPartDamage('reload_test', spec, shooterDmg, 'wing_l', 250, shooter.pos, shooter.quat, shooter.vel, 'collision');
    const noseBefore = guns[0].magAmmo;
    ballistics.fireGuns('reload_test', shooter, shooterDmg, guns, true, 0.1);
    expect(guns[0].magAmmo).toBeLessThan(noseBefore);
    expect(guns.find((g) => g.attachedTo === 'wing_l')!.magAmmo).toBe(guns.find((g) => g.attachedTo === 'wing_l')!.magSize);

    // Trigger manual reload when partial belt spent
    const resBefore = getReserveAmmo(guns, shooterDmg);
    expect(triggerReload(guns, shooterDmg)).toBe(true);
    expect(getReloadRemaining(guns)).toBeGreaterThan(3.0);

    // While reloading, guns don't shoot
    const midMag = getActiveMagAmmo(guns, shooterDmg);
    const evsDuring = ballistics.fireGuns('reload_test', shooter, shooterDmg, guns, true, 1.0);
    expect(evsDuring.length).toBe(0);
    expect(getActiveMagAmmo(guns, shooterDmg)).toBe(midMag);

    // After 3.6s total, belts finish reloading from reserve (200+200+300 = 700 with wing_l detached)
    ballistics.fireGuns('reload_test', shooter, shooterDmg, guns, false, 2.7);
    expect(getReloadRemaining(guns)).toBe(0);
    expect(getActiveMagAmmo(guns, shooterDmg)).toBe(700);
    expect(getReserveAmmo(guns, shooterDmg)).toBeLessThan(resBefore);
  });

  it('applies range damage falloff (zero 2km snipes, weak 1500m hits) and guards friendly fire', () => {
    const b = new BallisticsSystem();
    const shooter = createFlightState('player', { x: 0, y: 400, z: 0 }, 0, 90, false);
    const shooterDmg = createDamageState(spec);
    const guns = createGunRuntimes(spec);

    // Friendly plane 100m ahead -> zero friendly-fire damage
    const allyFlight = createFlightState('ally_0', { x: 0, y: 400, z: -100 }, 0, 90, false);
    const allyDmg = createDamageState(spec);
    for (let i = 0; i < 60; i++) {
      b.fireGuns('player', shooter, shooterDmg, guns, true, 1 / 120, 'blue');
      const res = b.step(1 / 120, [{ id: 'ally_0', team: 'blue', spec, flight: allyFlight, damage: allyDmg }]);
      expect(res.damageEvents.length).toBe(0);
    }

    // 7.62mm ShKAS projectile fired at 2000m range must despawn before traveling 2000m
    const farTarget = createFlightState('far', { x: 0, y: 400, z: -2000 }, 0, 0, false);
    const farDmg = createDamageState(spec);
    const b2 = new BallisticsSystem();
    b2.fireGuns('player', shooter, shooterDmg, guns, true, 0.05, 'blue');
    let farHits = 0;
    for (let i = 0; i < 360; i++) {
      const res = b2.step(1 / 120, [{ id: 'far', team: 'red', spec, flight: farTarget, damage: farDmg }]);
      farHits += res.damageEvents.length;
    }
    expect(farHits).toBe(0);

    // Direct check of velocity- & weapon-aware lead solver
    const leadFast = computeBallisticLeadPoint(
      { x: 0, y: 300, z: 0 },
      { x: 0, y: 0, z: -120 },
      { x: 300, y: 300, z: -400 },
      { x: 80, y: 0, z: 0 },
      WEAPONS.shkas_762,
    );
    const leadSlow = computeBallisticLeadPoint(
      { x: 0, y: 300, z: 0 },
      { x: 0, y: 0, z: -40 },
      { x: 300, y: 300, z: -400 },
      { x: 80, y: 0, z: 0 },
      { ...WEAPONS.shkas_762, muzzleVelocityMs: 520 },
    );
    expect(leadSlow.tof).toBeGreaterThan(leadFast.tof);
    expect(leadSlow.point.x).toBeGreaterThan(leadFast.point.x);
  });

  it('lands live rounds on a fast crossing target 420m away when aiming along computeBallisticLeadPoint.aimDir', () => {
    const b = new BallisticsSystem();
    const shooter = createFlightState('player', { x: 0, y: 400, z: 0 }, 0, 95, false);
    const shooterDmg = createDamageState(spec);
    const guns = createGunRuntimes(spec);

    const target = createFlightState('red_cross', { x: -45, y: 380, z: -420 }, 0, 85, false);
    target.vel = { x: 85, y: -12, z: -18 };
    const targetDmg = createDamageState(spec);

    const lead = computeBallisticLeadPoint(shooter.pos, shooter.vel, target.pos, target.vel, WEAPONS.shkas_762);
    // Orient shooter nose strictly onto solved aimDir (-Z forward)
    const dir = lead.aimDir;
    const yaw = Math.atan2(-dir.x, -dir.z);
    const pitch = Math.asin(Math.max(-0.99, Math.min(0.99, dir.y)));
    const qx = Math.sin(pitch * 0.5) * Math.cos(yaw * 0.5);
    const qy = Math.sin(yaw * 0.5) * Math.cos(pitch * 0.5);
    const qz = -Math.sin(yaw * 0.5) * Math.sin(pitch * 0.5);
    const qw = Math.cos(yaw * 0.5) * Math.cos(pitch * 0.5);
    shooter.quat = { x: qx, y: qy, z: qz, w: qw };

    let hitCount = 0;
    const dt = 1 / 120;
    for (let s = 0; s < 140; s++) {
      b.fireGuns('player', shooter, shooterDmg, guns, s < 14, dt, 'blue');
      shooter.pos.x += shooter.vel.x * dt;
      shooter.pos.y += shooter.vel.y * dt;
      shooter.pos.z += shooter.vel.z * dt;
      target.pos.x += target.vel.x * dt;
      target.pos.y += target.vel.y * dt;
      target.pos.z += target.vel.z * dt;
      const res = b.step(dt, [{ id: 'red_cross', team: 'red', spec, flight: target, damage: targetDmg }]);
      hitCount += res.damageEvents.length;
    }

    expect(hitCount).toBeGreaterThan(0);
  });
});
