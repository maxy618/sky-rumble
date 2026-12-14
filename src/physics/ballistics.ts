import { AircraftSpec, PartId } from '../data/aircraft';
import { WEAPONS, WeaponSpec } from '../data/weapons';
import { FlightState } from './aerodynamics';
import { DamageEvent, DamageModelState, applyPartDamage } from './damage';
import { Vec3, qRotateVec, v3Add, v3Dot, v3Len, v3Scale, v3Sub } from './math';

function v3DistSqHelper(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

export interface GunRuntime {
  weapon: WeaponSpec;
  attachedTo: PartId;
  localPos: Vec3;
  ammo: number;
  maxAmmo: number;
  magSize: number;
  magAmmo: number;
  reserveAmmo: number;
  reloadTimer: number;
  pan: number;
  cooldownSec: number;
  shotsFired: number;
}

export interface Projectile {
  active: boolean;
  pos: Vec3;
  prevPos: Vec3;
  vel: Vec3;
  ageSec: number;
  maxAgeSec: number;
  damage: number;
  drag: number;
  isTracer: boolean;
  tracerColor: number;
  ownerId: string;
}

export interface TargetableAircraft {
  id: string;
  spec: AircraftSpec;
  flight: FlightState;
  damage: DamageModelState;
}

export interface WorldHitQuery {
  (prevPos: Vec3, nextPos: Vec3): { hit: boolean; pos: Vec3; isWater: boolean; targetBalloonId?: string } | null;
}

export interface FiredShotAudioEvent {
  gunIndex: number;
  weapon: WeaponSpec;
  worldPos: Vec3;
  pan: number;
  isPlayer: boolean;
}

export const BELT_RELOAD_DURATION_SEC = 3.5;

export function createGunRuntimes(spec: AircraftSpec): GunRuntime[] {
  return spec.guns.map((g) => {
    const magSize = g.attachedTo === 'fuselage' ? Math.min(200, g.ammo) : Math.min(300, g.ammo);
    const reserveAmmo = Math.max(0, g.ammo - magSize);
    return {
      weapon: WEAPONS[g.weaponId],
      attachedTo: g.attachedTo,
      localPos: { x: g.localPos[0], y: g.localPos[1], z: g.localPos[2] },
      ammo: g.ammo,
      maxAmmo: g.ammo,
      magSize,
      magAmmo: magSize,
      reserveAmmo,
      reloadTimer: 0,
      pan: g.pan,
      cooldownSec: Math.random() * 0.02, // tiny stagger so 4 guns sound lively!
      shotsFired: 0,
    };
  });
}

export function getTotalAmmo(guns: readonly GunRuntime[]): number {
  let total = 0;
  for (const g of guns) {
    total += g.ammo;
  }
  return total;
}

export function getActiveMagAmmo(guns: readonly GunRuntime[], damage?: DamageModelState): number {
  let total = 0;
  for (const g of guns) {
    if (damage && damage.parts[g.attachedTo].detached) continue;
    total += g.magAmmo;
  }
  return total;
}

export function getReserveAmmo(guns: readonly GunRuntime[], damage?: DamageModelState): number {
  let total = 0;
  for (const g of guns) {
    if (damage && damage.parts[g.attachedTo].detached) continue;
    total += g.reserveAmmo;
  }
  return total;
}

export function getReloadRemaining(guns: readonly GunRuntime[]): number {
  let maxT = 0;
  for (const g of guns) {
    if (g.reloadTimer > maxT) maxT = g.reloadTimer;
  }
  return maxT;
}

export function triggerReload(guns: GunRuntime[], damage?: DamageModelState): boolean {
  let started = false;
  for (const g of guns) {
    if (damage && damage.parts[g.attachedTo].detached) continue;
    if (g.reloadTimer <= 0 && g.reserveAmmo > 0 && g.magAmmo < g.magSize) {
      g.reloadTimer = BELT_RELOAD_DURATION_SEC;
      started = true;
    }
  }
  return started;
}

export class BallisticsSystem {
  public readonly projectiles: Projectile[] = [];
  private readonly maxProjectiles = 320;

  constructor() {
    for (let i = 0; i < this.maxProjectiles; i++) {
      this.projectiles.push({
        active: false,
        pos: { x: 0, y: 0, z: 0 },
        prevPos: { x: 0, y: 0, z: 0 },
        vel: { x: 0, y: 0, z: 0 },
        ageSec: 0,
        maxAgeSec: 2.2,
        damage: 6.5,
        drag: 0.0005,
        isTracer: false,
        tracerColor: 0xffdd55,
        ownerId: '',
      });
    }
  }

  public fireGuns(
    ownerId: string,
    flight: FlightState,
    damage: DamageModelState,
    guns: GunRuntime[],
    triggerHeld: boolean,
    dt: number,
  ): FiredShotAudioEvent[] {
    const audioEvents: FiredShotAudioEvent[] = [];
    const fwd = qRotateVec(flight.quat, { x: 0, y: 0, z: -1 });

    // Step belt reloads first
    for (const gun of guns) {
      if (gun.reloadTimer > 0) {
        gun.reloadTimer = Math.max(0, gun.reloadTimer - dt);
        if (gun.reloadTimer === 0 && gun.reserveAmmo > 0 && gun.magAmmo < gun.magSize) {
          const take = Math.min(gun.magSize - gun.magAmmo, gun.reserveAmmo);
          gun.magAmmo += take;
          gun.reserveAmmo -= take;
          gun.ammo = gun.magAmmo + gun.reserveAmmo;
        }
      }
    }

    // Auto-start belt reload when all active attached guns have emptied their current belts
    let anyActiveMagLeft = false;
    let anyActiveReloading = false;
    let anyActiveReserve = false;
    for (const gun of guns) {
      if (damage.parts[gun.attachedTo].detached) continue;
      if (gun.magAmmo > 0) anyActiveMagLeft = true;
      if (gun.reloadTimer > 0) anyActiveReloading = true;
      if (gun.reserveAmmo > 0) anyActiveReserve = true;
    }
    if (!anyActiveMagLeft && !anyActiveReloading && anyActiveReserve) {
      triggerReload(guns, damage);
    }

    for (let gunIdx = 0; gunIdx < guns.length; gunIdx++) {
      const gun = guns[gunIdx];
      gun.cooldownSec -= dt;
      if (!triggerHeld || gun.reloadTimer > 0 || gun.magAmmo <= 0 || damage.parts[gun.attachedTo].detached) {
        gun.cooldownSec = Math.max(0, gun.cooldownSec);
        continue;
      }

      const interval = 60 / gun.weapon.rpm;
      while (gun.cooldownSec <= 0 && gun.magAmmo > 0) {
        gun.cooldownSec += interval;
        gun.magAmmo -= 1;
        gun.ammo = gun.magAmmo + gun.reserveAmmo;
        gun.shotsFired += 1;

        const muzzleWorld = v3Add(flight.pos, qRotateVec(flight.quat, gun.localPos));
        // Converge all 4 wing & cowling barrels cleanly at 350 m straight ahead of the nose
        const convPoint = v3Add(flight.pos, v3Scale(fwd, 350));
        const convDir = v3Sub(convPoint, muzzleWorld);
        const convLen = v3Len(convDir) || 1;
        const baseDir = v3Scale(convDir, 1 / convLen);
        // Realistic slight gun dispersion (~0.0035 rad)
        const spread = 0.0035;
        const dir = {
          x: baseDir.x + (Math.random() - 0.5) * spread,
          y: baseDir.y + (Math.random() - 0.5) * spread,
          z: baseDir.z + (Math.random() - 0.5) * spread,
        };
        const dirLen = v3Len(dir) || 1;
        const nDir = v3Scale(dir, 1 / dirLen);
        const bulletVel = v3Add(flight.vel, v3Scale(nDir, gun.weapon.muzzleVelocityMs));

        this.spawnProjectile(
          ownerId,
          muzzleWorld,
          bulletVel,
          gun.weapon.damage,
          gun.weapon.ballisticDrag,
          gun.shotsFired % gun.weapon.tracerEvery === 0,
          gun.weapon.tracerColor,
        );

        audioEvents.push({
          gunIndex: gunIdx,
          weapon: gun.weapon,
          worldPos: muzzleWorld,
          pan: gun.pan,
          isPlayer: ownerId === 'player',
        });
      }
    }
    return audioEvents;
  }

  private spawnProjectile(
    ownerId: string,
    pos: Vec3,
    vel: Vec3,
    damage: number,
    drag: number,
    isTracer: boolean,
    tracerColor: number,
  ): void {
    let slot = this.projectiles.find((p) => !p.active);
    if (!slot) {
      // Recycle oldest
      slot = this.projectiles[0];
    }
    slot.active = true;
    slot.ownerId = ownerId;
    slot.pos = { ...pos };
    slot.prevPos = { ...pos };
    slot.vel = { ...vel };
    slot.ageSec = 0;
    slot.maxAgeSec = 2.0;
    slot.damage = damage;
    slot.drag = drag;
    slot.isTracer = isTracer;
    slot.tracerColor = tracerColor;
  }

  public step(
    dt: number,
    targets: readonly TargetableAircraft[],
    worldHitQuery?: WorldHitQuery,
  ): {
    damageEvents: DamageEvent[];
    worldHits: Array<{ pos: Vec3; isWater: boolean; targetBalloonId?: string; ownerId: string }>;
  } {
    const damageEvents: DamageEvent[] = [];
    const worldHits: Array<{ pos: Vec3; isWater: boolean; targetBalloonId?: string; ownerId: string }> = [];

    for (const p of this.projectiles) {
      if (!p.active) continue;
      p.ageSec += dt;
      if (p.ageSec >= p.maxAgeSec) {
        p.active = false;
        continue;
      }

      p.prevPos = { ...p.pos };
      const speed = v3Len(p.vel);
      const dragDecel = p.drag * speed * speed;
      const dragFactor = speed > 1 ? Math.max(0, 1 - (dragDecel * dt) / speed) : 1;
      p.vel.x *= dragFactor;
      p.vel.y = p.vel.y * dragFactor - 9.81 * dt;
      p.vel.z *= dragFactor;

      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      p.pos.z += p.vel.z * dt;

      // Check aircraft hits via swept segment against part bounding spheres
      let hitSomething = false;
      for (const t of targets) {
        if (t.id === p.ownerId) continue;
        // Quick broadphase sphere (~6m radius)
        if (v3DistSqHelper(p.pos, t.flight.pos) > 64 && v3DistSqHelper(p.prevPos, t.flight.pos) > 64) {
          continue;
        }

        const seg = v3Sub(p.pos, p.prevPos);
        const segLenSq = Math.max(1e-6, v3Dot(seg, seg));

        for (const partId of Object.keys(t.spec.parts) as PartId[]) {
          if (t.damage.parts[partId].detached) continue;
          const pSpec = t.spec.parts[partId];
          const partWorld = v3Add(
            t.flight.pos,
            qRotateVec(t.flight.quat, { x: pSpec.localPos[0], y: pSpec.localPos[1], z: pSpec.localPos[2] }),
          );

          const toPart = v3Sub(partWorld, p.prevPos);
          const projT = Math.max(0, Math.min(1, v3Dot(toPart, seg) / segLenSq));
          const closest = v3Add(p.prevPos, v3Scale(seg, projT));
          const distSq = v3DistSqHelper(closest, partWorld);
          if (distSq <= pSpec.hitRadius * pSpec.hitRadius) {
            damageEvents.push(
              ...applyPartDamage(
                t.id,
                t.spec,
                t.damage,
                partId,
                p.damage,
                t.flight.pos,
                t.flight.quat,
                t.flight.vel,
                'ballistic',
                p.ownerId,
              ),
            );
            p.active = false;
            hitSomething = true;
            break;
          }
        }
        if (hitSomething) break;
      }

      if (hitSomething) continue;

      if (worldHitQuery) {
        const wh = worldHitQuery(p.prevPos, p.pos);
        if (wh && wh.hit) {
          worldHits.push({ pos: wh.pos, isWater: wh.isWater, targetBalloonId: wh.targetBalloonId, ownerId: p.ownerId });
          p.active = false;
        }
      }
    }

    return { damageEvents, worldHits };
  }
}
