import { AircraftSpec, PartId } from '../data/aircraft';
import { ColliderWorld } from '../world/colliderWorld';
import { FlightState } from './aerodynamics';
import { DamageEvent, DamageModelState, applyPartDamage, triggerFullBreakup } from './damage';
import { Vec3, qRotateVec, v3Add, v3Dot, v3Len, v3Scale, v3Sub } from './math';

/**
 * Hull sample points (local aircraft frame, -Z forward) used for building
 * collision. Covers the full silhouette: prop disc, nose tip, cowling,
 * mid/tip wings, tail fin and lower fuselage — no visual part of the airframe
 * can pass through a wall without a sample registering the hit.
 */
export const HULL_SAMPLES: Array<{ partId: PartId; offset: [number, number, number]; r: number }> = [
  { partId: 'propeller', offset: [0, 0, -2.55], r: 0.7 },
  { partId: 'fuselage', offset: [0, 0, -1.7], r: 0.8 },
  { partId: 'fuselage', offset: [0, 0, -0.3], r: 0.95 },
  { partId: 'fuselage', offset: [0, 0.72, -0.15], r: 0.55 },
  { partId: 'wing_l', offset: [-2.0, 0, -0.25], r: 0.75 },
  { partId: 'wing_l', offset: [-3.8, 0, -0.15], r: 0.75 },
  { partId: 'wing_l', offset: [-4.6, 0, -0.1], r: 0.55 },
  { partId: 'wing_r', offset: [2.0, 0, -0.25], r: 0.75 },
  { partId: 'wing_r', offset: [3.8, 0, -0.15], r: 0.75 },
  { partId: 'wing_r', offset: [4.6, 0, -0.1], r: 0.55 },
  { partId: 'tail_v', offset: [0, 0.65, 2.45], r: 0.65 },
  { partId: 'fuselage', offset: [0, -0.5, 0.9], r: 0.8 },
];

export interface GroundCollisionHost {
  id: string;
  /** World position of the vehicle chassis (Y is the terrain height). */
  pos: Vec3;
  /** Circular footprint radius in metres (half the vehicle width/length). */
  radiusM: number;
}

/**
 * Ground-vehicle vs building resolution. Ground units use the SAME collider
 * registry as aircraft, so a house that stops a fighter also stops a tank —
 * no invisible walls and no driving through visible buildings.
 */
export function resolveGroundVehicleBuildingCollisions(
  colliders: ColliderWorld,
  host: GroundCollisionHost,
): boolean {
  // Ground units need a strictly horizontal push-out. The generic point query
  // would choose the shallowest axis, which is almost always the terrain-side
  // Y face and would leave a tank inside a house.
  for (const b of colliders.boxes) {
    if (b.kind !== 'building') continue;
    if (host.pos.y > b.maxY || host.pos.y + 2.4 < b.minY) continue;

    let dx = host.pos.x;
    let dz = host.pos.z;
    let halfX = (b.maxX - b.minX) * 0.5;
    let halfZ = (b.maxZ - b.minZ) * 0.5;
    let cx = (b.minX + b.maxX) * 0.5;
    let cz = (b.minZ + b.maxZ) * 0.5;
    if (b.shape === 'cylinder' && b.cylX !== undefined && b.cylZ !== undefined && b.cylRadius !== undefined) {
      cx = b.cylX;
      cz = b.cylZ;
      halfX = b.cylRadius;
      halfZ = b.cylRadius;
    } else if (b.shape === 'obb' && b.obbX !== undefined && b.obbZ !== undefined && b.obbHalfX !== undefined && b.obbHalfZ !== undefined && b.obbCos !== undefined && b.obbSin !== undefined) {
      cx = b.obbX;
      cz = b.obbZ;
      halfX = b.obbHalfX;
      halfZ = b.obbHalfZ;
      const ox = host.pos.x - cx;
      const oz = host.pos.z - cz;
      dx = b.obbCos * ox - b.obbSin * oz;
      dz = b.obbSin * ox + b.obbCos * oz;
    }
    const penX = halfX + host.radiusM - Math.abs(dx);
    const penZ = halfZ + host.radiusM - Math.abs(dz);
    if (penX <= 0 || penZ <= 0) continue;

    let pushX = 0;
    let pushZ = 0;
    if (penX <= penZ) {
      const sx = dx >= 0 ? 1 : -1;
      pushX = sx * (penX + 0.02);
    } else {
      const sz = dz >= 0 ? 1 : -1;
      pushZ = sz * (penZ + 0.02);
    }
    if (b.shape === 'obb' && b.obbCos !== undefined && b.obbSin !== undefined) {
      const c = b.obbCos;
      const s = b.obbSin;
      const wx = c * pushX + s * pushZ;
      const wz = -s * pushX + c * pushZ;
      pushX = wx;
      pushZ = wz;
    }
    host.pos.x += pushX;
    host.pos.z += pushZ;
    return true;
  }
  return false;
}

export interface BuildingCollisionHost {
  id: string;
  spec: AircraftSpec;
  flight: FlightState;
  damage: DamageModelState;
}

/**
 * Resolves aircraft-vs-building collisions for ANY aircraft (player or AI).
 * Runs swept sub-steps between the previous and current hull positions so a
 * fast aircraft can never tunnel through a wall between physics ticks.
 * Mutates flight.pos/vel (push-out + velocity kill) and returns damage events
 * for the caller to route through VFX/audio/HUD. Balloon hits are reported
 * with reason 'collision' on the struck part (22 dmg, no push-out), matching
 * the original player behaviour.
 */
export function resolveBuildingCollisions(
  colliders: ColliderWorld,
  host: BuildingCollisionHost,
  prevPos: Vec3,
): DamageEvent[] {
  const events: DamageEvent[] = [];
  const flight = host.flight;
  const damage = host.damage;

  // Swept sub-steps: at 200 m/s and 120 Hz the hull moves ~1.7 m/step; sample
  // the segment so thin walls (12 m houses) are never tunneled through.
  const moved = v3Len(v3Sub(flight.pos, prevPos));
  const subSteps = Math.max(1, Math.min(4, Math.ceil(moved / 1.2)));

  for (const chk of HULL_SAMPLES) {
    if (damage.parts[chk.partId].detached) continue;
    const localOff = { x: chk.offset[0], y: chk.offset[1], z: chk.offset[2] };
    const rotOff = qRotateVec(flight.quat, localOff);
    const wpNow = v3Add(flight.pos, rotOff);
    const wpPrev = v3Add(prevPos, rotOff);

    for (let s = subSteps; s >= 1; s--) {
      const t = s / subSteps;
      const wp = {
        x: wpPrev.x + (wpNow.x - wpPrev.x) * t,
        y: wpPrev.y + (wpNow.y - wpPrev.y) * t,
        z: wpPrev.z + (wpNow.z - wpPrev.z) * t,
      };
      const hit = colliders.queryPointCollisionDetailed(wp, chk.r);
      if (!hit) continue;

      if (hit.collider.kind === 'balloon') {
        if (!damage.destroyed) {
          events.push(
            ...applyPartDamage(host.id, host.spec, damage, chk.partId, 22, flight.pos, flight.quat, flight.vel, 'collision'),
          );
        }
        break;
      }

      // Push the whole hull out along the contact normal (applied to the
      // current position; the swept sample only decides WHETHER we hit).
      flight.pos = v3Add(flight.pos, hit.pushOut);
      const vn = v3Dot(flight.vel, hit.normal);
      if (vn < 0) {
        flight.vel = v3Sub(flight.vel, v3Scale(hit.normal, vn * 1.05));
      }
      if (damage.destroyed) break;

      const impactSpd = v3Len(flight.vel);
      if (chk.partId === 'fuselage' || chk.partId === 'propeller') {
        flight.vel.x *= 0.2;
        flight.vel.y *= 0.2;
        flight.vel.z *= 0.2;
        if (impactSpd > 12 || Math.abs(vn) > 6) {
          events.push(
            ...triggerFullBreakup(host.id, host.spec, damage, flight.pos, flight.quat, flight.vel, 'collision'),
          );
        }
      } else {
        // Wing/tail clip: detach that part with a kinetic jolt.
        events.push(
          ...applyPartDamage(host.id, host.spec, damage, chk.partId, 260, flight.pos, flight.quat, flight.vel, 'collision'),
        );
        flight.vel.x *= 0.86;
        flight.vel.y *= 0.86;
        flight.vel.z *= 0.86;
        flight.angVel.z += chk.partId === 'wing_l' ? -2.2 : chk.partId === 'wing_r' ? 2.2 : 0;
      }
      break;
    }
  }
  return events;
}
