import type { AircraftSpec } from '../data/aircraft';
import type { AirfieldSpec } from '../world/legacyWorld';
import type { Vec3 } from './math';
import { getGroundPose } from './groundContact';

/** Post-spawn collision grace: a freshly launched flight cannot ram anyone
 *  on the runway or in the first seconds of climb (both teams, player + AI). */
export const SPAWN_GHOST_SEC = 10;

/** Runway half-width used for spawn lanes (world-space runway is 56 m wide). */
export const LAUNCH_LANE_X_M = 9;
/** Spacing between successive takeoff slots along the runway. */
export const LAUNCH_ROW_Z_M = 30;
/** Staggered brake release: the row behind rolls 0.8 s later. */
export const LAUNCH_STAGGER_SEC = 0.8;

export interface RunwayLaunchPose {
  pos: Vec3;
  yaw: number;
  /** Seconds this slot waits on the runway before releasing brakes. */
  launchDelaySec: number;
  lane: number;
  row: number;
}

/**
 * Launch slot for the idx-th aircraft of a team. Both teams use THEIR OWN
 * main airfield (blue south, red north), two parallel lanes and 30 m row
 * spacing so nobody spawns inside another airframe. The aircraft starts on
 * its tyres at the correct per-type taildragger attitude and actually rolls
 * down the runway instead of appearing in mid-air.
 */
export function runwayLaunchPose(
  team: 'blue' | 'red',
  idx: number,
  spec: Pick<AircraftSpec, 'groundContact'>,
  base: AirfieldSpec,
): RunwayLaunchPose {
  const lane = idx % 2 === 0 ? -1 : 1;
  const row = Math.floor(idx / 2);
  const south = team === 'blue';
  const z = south
    ? base.maxZ - 110 - row * LAUNCH_ROW_Z_M
    : base.minZ + 110 + row * LAUNCH_ROW_Z_M;
  return {
    pos: {
      x: base.cx + lane * LAUNCH_LANE_X_M,
      y: base.elevation + 0.175 + getGroundPose(spec).spawnHeightM,
      z,
    },
    yaw: base.spawnYaw,
    launchDelaySec: row * LAUNCH_STAGGER_SEC,
    lane,
    row,
  };
}

/**
 * Rotation speed from wing loading and flap-augmented maximum lift. This is
 * the speed at which the elevator can actually raise the nose off the runway;
 * using a fixed value would make the heavy LaGG-3 rotate too early and the
 * light I-153 too late.
 */
export function takeoffRotateKmh(spec: AircraftSpec): number {
  const rho = 1.225;
  const clMax = Math.max(1.0, spec.clMaxFlapsLanding);
  const stallMs = Math.sqrt((2 * spec.massKg * 9.81) / (rho * spec.wingAreaM2 * clMax));
  return Math.round(stallMs * 3.6 * 1.06);
}

/** Manual controls used for the ground roll; no mouse-aim instructor here. */
export function takeoffControls(flight: { iasKmh: number }, rotateKmh: number) {
  return {
    roll: 0,
    pitch: flight.iasKmh >= rotateKmh ? 0.42 : 0,
    yaw: 0,
    throttle: 1,
    gearDown: true,
    flapsStage: 2 as const,
    brake: 0,
  };
}

/** True once the wheels have left the runway and the aircraft is climbing. */
export function hasLiftedOff(flight: { isOnGround: boolean; pos: Vec3 }, surfaceY: number): boolean {
  return !flight.isOnGround && flight.pos.y > surfaceY + 2.5;
}
