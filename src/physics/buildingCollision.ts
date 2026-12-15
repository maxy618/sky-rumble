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
