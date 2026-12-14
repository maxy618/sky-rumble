export type VehicleClass = 'aircraft' | 'ground' | 'naval';
export type VehicleTeam = 'blue' | 'red';

export interface BasePartSpec {
  readonly id: string;
  readonly labelRu: string;
  readonly maxHp: number;
  readonly massKg: number;
  readonly localPos: readonly [number, number, number];
  readonly hitRadius: number;
  readonly visualNodeName: string;
  readonly parentPart?: string;
  readonly internal?: boolean;
}

export interface VehicleSpec {
  readonly id: string;
  readonly vehicleClass: VehicleClass;
  readonly nameRu: string;
  readonly nationRu: string;
  readonly rank: number;
  readonly battleRating: string;
  readonly modelPath: string;
  readonly massKg: number;
  readonly engineName: string;
  readonly enginePowerHp: number;
}

export interface GroundVehicleSpec extends VehicleSpec {
  readonly vehicleClass: 'ground';
  readonly maxSpeedKmh: number;
  readonly reverseSpeedKmh: number;
  readonly turnRateDegPerSec: number;
  readonly turretTraverseDegPerSec: number;
  readonly gunElevationMinDeg: number;
  readonly gunElevationMaxDeg: number;
  readonly armorFrontMm: number;
  readonly armorSideMm: number;
  readonly suspensionHeightM: number;
  readonly hullLengthM: number;
  readonly hullWidthM: number;
  readonly mainGunWeaponId: string;
  readonly maxClimbSlopeDeg: number;
}

/**
 * Ground vehicle architectural data specs prepared for the upcoming combined-arms expansion.
 * Data spec only in v0.4.5 (no extra ground/tank 3D models are spawned into the live match yet).
 */
export const GROUND_VEHICLE_SPECS: Record<string, GroundVehicleSpec> = {
  bt5: {
    id: 'bt5',
    vehicleClass: 'ground',
    nameRu: 'BT-5',
    nationRu: 'USSR',
    rank: 1,
    battleRating: '1.0',
    modelPath: './assets/models/bt5.glb',
    massKg: 11500,
    engineName: 'M-5-400 (400 hp)',
    enginePowerHp: 400,
    maxSpeedKmh: 53,
    reverseSpeedKmh: 11,
    turnRateDegPerSec: 36,
    turretTraverseDegPerSec: 22,
    gunElevationMinDeg: -8,
    gunElevationMaxDeg: 25,
    armorFrontMm: 13,
    armorSideMm: 13,
    suspensionHeightM: 0.95,
    hullLengthM: 5.58,
    hullWidthM: 2.23,
    mainGunWeaponId: 'cannon_45mm_20k',
    maxClimbSlopeDeg: 32,
  },
};
