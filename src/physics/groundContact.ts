import type { AircraftSpec, GroundContactSpec } from '../data/aircraft';

/** Tyre preload (metres) so the landing gear springs compress slightly and
 *  the visual tyres sit flush on the tarmac instead of hovering. */
export const GROUND_PRELOAD_M = 0.04;

export interface GroundPose {
  /** Taildragger resting pitch (radians, nose-up). */
  readonly pitchRad: number;
  /** Centre height above the surface with the visual tyres exactly touching. */
  readonly restHeightM: number;
  /** Spawn height above the surface: rest height + a 2 cm settle gap. */
  readonly spawnHeightM: number;
  /** Physics spring contact heights (visual tyre bottom - preload). */
  readonly mainContactY: number;
  readonly tailContactY: number;
}

/**
 * Derive the resting attitude and contact heights from the actual visual tyre
 * geometry. This keeps every aircraft's tyres on the runway instead of forcing
 * the I-16's taildragger stance (and contact points) onto longer airframes.
 */
export function getGroundPoseFromContact(c: GroundContactSpec): GroundPose {
  const dz = c.tailZ - c.mainZ;
  const pitchRad = Math.atan((c.tailBottomY - c.mainBottomY) / Math.max(0.1, dz));
  const cosP = Math.cos(pitchRad);
  const sinP = Math.sin(pitchRad);
  const restHeightM = -(c.mainBottomY * cosP - c.mainZ * sinP);
  return {
    pitchRad,
    restHeightM,
    spawnHeightM: restHeightM + 0.02,
    mainContactY: c.mainBottomY - GROUND_PRELOAD_M,
    tailContactY: c.tailBottomY - GROUND_PRELOAD_M,
  };
}

export function getGroundPose(spec: Pick<AircraftSpec, 'groundContact'>): GroundPose {
  return getGroundPoseFromContact(spec.groundContact);
}
