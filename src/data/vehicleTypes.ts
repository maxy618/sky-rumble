export type VehicleClass = 'aircraft' | 'ground' | 'naval';
export type VehicleTeam = 'blue' | 'red';

/**
 * Ground-vehicle classes. The four Rank I classes that actually existed in
 * 1930s–41 Soviet service are populated in the roster; `td`, `atgm` and `ifv`
 * are architectural slots kept ready for future vehicles (no ATGM carrier or
 * IFV exists at Rank I, so those slots stay empty / locked).
 */
export type GroundVehicleCategory = 'light' | 'medium' | 'heavy' | 'spaa' | 'td' | 'atgm' | 'ifv';

export interface GroundVehicleCategorySpec {
  readonly id: GroundVehicleCategory;
  readonly label: string;
  readonly role: string;
  /** True when real Rank I hardware exists for this class. */
  readonly rank1Available: boolean;
  /** Reserved slot: no vehicle is populated yet, the hangar lists it as future. */
  readonly reserved?: boolean;
  readonly note?: string;
}

export const GROUND_VEHICLE_CATEGORIES: Record<GroundVehicleCategory, GroundVehicleCategorySpec> = {
  light: {
    id: 'light',
    label: 'Light Tank',
    role: 'Fast flanker',
    rank1Available: true,
  },
  medium: {
    id: 'medium',
    label: 'Medium Tank',
    role: 'Line breaker',
    rank1Available: true,
  },
  heavy: {
    id: 'heavy',
    label: 'Heavy Tank',
    role: 'Breakthrough',
    rank1Available: true,
  },
  spaa: {
    id: 'spaa',
    label: 'SPAA',
    role: 'Anti-aircraft',
    rank1Available: true,
  },
  td: {
    id: 'td',
    label: 'Tank Destroyer',
    role: 'Gun platform',
    rank1Available: true,
    reserved: true,
    note: 'Reserved slot — Rank I examples exist (e.g. ZiS-30), not populated yet.',
  },
  atgm: {
    id: 'atgm',
    label: 'ATGM Carrier',
    role: 'Guided missile',
    rank1Available: false,
    reserved: true,
    note: 'Reserved slot — no ATGM carriers at Rank I; first appear at high ranks.',
  },
  ifv: {
    id: 'ifv',
    label: 'IFV',
    role: 'Missile + autocannon',
    rank1Available: false,
    reserved: true,
    note: 'Reserved slot — no infantry fighting vehicles at Rank I.',
  },
};

/** Order in which the hangar lists ground classes. */
export const GROUND_CATEGORY_ORDER: readonly GroundVehicleCategory[] = [
  'light',
  'medium',
  'heavy',
  'spaa',
  'td',
  'atgm',
  'ifv',
];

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

export type GroundProceduralModel = 'bt7' | 't28' | 't35' | 'gaz_aaa_4m';

export interface GroundVehicleSpec extends VehicleSpec {
  readonly vehicleClass: 'ground';
  readonly category: GroundVehicleCategory;
  /** Year the vehicle entered service. */
  readonly year: number;
  readonly crew: number;
  readonly tagline: string;
  /** Main armament summary for the hangar card. */
  readonly armamentLabel: string;
  readonly turretCount: number;
  readonly runningGear: 'tracks' | 'wheels';
  /** Procedural toy-low-poly builder key; undefined = use the GLB modelPath. */
  readonly proceduralModel?: GroundProceduralModel;
  /** Relative 0..1 bars shown on the hangar card. */
  readonly firepowerIndex: number;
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
  readonly heightM: number;
  readonly mainGunWeaponId: string;
  readonly maxClimbSlopeDeg: number;
}

/**
 * USSR Rank I ground roster. Real 1930s–41 hardware, one most-interesting
 * vehicle per Rank I class:
 *  - light:  BT-7            (Christie fast tank, 45 mm 20-K)
 *  - medium: T-28            (three-turret infantry tank, 76.2 mm KT-28)
 *  - heavy:  T-35            (five-turret land dreadnought, 76.2 mm + 2×45 mm)
 *  - spaa:   GAZ-AAA (4M)    (six-wheel truck with quad Maxim 4M)
 * BT-5 stays as the original architecture test entry.
 */
export const GROUND_VEHICLE_SPECS: Record<string, GroundVehicleSpec> = {
  bt5: {
    id: 'bt5',
    vehicleClass: 'ground',
    category: 'light',
    nameRu: 'BT-5',
    nationRu: 'USSR',
    rank: 1,
    battleRating: '1.0',
    year: 1933,
    crew: 3,
    tagline: 'Christie fast tank · 45 mm 20-K',
    armamentLabel: '45 mm 20-K · 1 × 7.62 mm DT',
    turretCount: 1,
    runningGear: 'tracks',
    firepowerIndex: 0.5,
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
    heightM: 2.29,
    mainGunWeaponId: 'cannon_45mm_20k',
    maxClimbSlopeDeg: 32,
  },
  bt7: {
    id: 'bt7',
    vehicleClass: 'ground',
    category: 'light',
    nameRu: 'BT-7',
    nationRu: 'USSR',
    rank: 1,
    battleRating: '1.3',
    year: 1935,
    crew: 3,
    tagline: 'Christie racer · conical turret · 45 mm 20-K',
    armamentLabel: '45 mm 20-K · 1 × 7.62 mm DT',
    turretCount: 1,
    runningGear: 'tracks',
    proceduralModel: 'bt7',
    firepowerIndex: 0.56,
    modelPath: './assets/models/bt7.glb',
    massKg: 13800,
    engineName: 'M-17T (500 hp)',
    enginePowerHp: 500,
    maxSpeedKmh: 53,
    reverseSpeedKmh: 15,
    turnRateDegPerSec: 42,
    turretTraverseDegPerSec: 24,
    gunElevationMinDeg: -6,
    gunElevationMaxDeg: 25,
    armorFrontMm: 22,
    armorSideMm: 13,
    suspensionHeightM: 0.9,
    hullLengthM: 5.66,
    hullWidthM: 2.29,
    heightM: 2.42,
    mainGunWeaponId: 'cannon_45mm_20k',
    maxClimbSlopeDeg: 34,
  },
  t28: {
    id: 't28',
    vehicleClass: 'ground',
    category: 'medium',
    nameRu: 'T-28',
    nationRu: 'USSR',
    rank: 1,
    battleRating: '2.3',
    year: 1933,
    crew: 6,
    tagline: 'Three-turret infantry tank · 76.2 mm KT-28',
    armamentLabel: '76.2 mm KT-28 · 4 × 7.62 mm DT',
    turretCount: 3,
    runningGear: 'tracks',
    proceduralModel: 't28',
    firepowerIndex: 0.72,
    modelPath: './assets/models/t28.glb',
    massKg: 28000,
    engineName: 'M-17L (500 hp)',
    enginePowerHp: 500,
    maxSpeedKmh: 37,
    reverseSpeedKmh: 8,
    turnRateDegPerSec: 24,
    turretTraverseDegPerSec: 16,
    gunElevationMinDeg: -5,
    gunElevationMaxDeg: 25,
    armorFrontMm: 30,
    armorSideMm: 20,
    suspensionHeightM: 1.05,
    hullLengthM: 7.44,
    hullWidthM: 2.87,
    heightM: 2.82,
    mainGunWeaponId: 'cannon_76mm_kt28',
    maxClimbSlopeDeg: 30,
  },
  t35: {
    id: 't35',
    vehicleClass: 'ground',
    category: 'heavy',
    nameRu: 'T-35',
    nationRu: 'USSR',
    rank: 1,
    battleRating: '1.7',
    year: 1933,
    crew: 11,
    tagline: 'Five-turret land dreadnought · 45 tonnes · 11 crew',
    armamentLabel: '76.2 mm KT-28 · 2 × 45 mm 20-K · 5 × 7.62 mm DT',
    turretCount: 5,
    runningGear: 'tracks',
    proceduralModel: 't35',
    firepowerIndex: 0.9,
    modelPath: './assets/models/t35.glb',
    massKg: 45000,
    engineName: 'M-17T (500 hp)',
    enginePowerHp: 500,
    maxSpeedKmh: 30,
    reverseSpeedKmh: 8,
    turnRateDegPerSec: 16,
    turretTraverseDegPerSec: 12,
    gunElevationMinDeg: -5,
    gunElevationMaxDeg: 20,
    armorFrontMm: 30,
    armorSideMm: 20,
    suspensionHeightM: 1.25,
    hullLengthM: 9.72,
    hullWidthM: 3.2,
    heightM: 3.43,
    mainGunWeaponId: 'cannon_76mm_kt28',
    maxClimbSlopeDeg: 26,
  },
  gaz_aaa_4m: {
    id: 'gaz_aaa_4m',
    vehicleClass: 'ground',
    category: 'spaa',
    nameRu: 'GAZ-AAA (4M)',
    nationRu: 'USSR',
    rank: 1,
    battleRating: '1.0',
    year: 1938,
    crew: 4,
    tagline: 'Six-wheel truck · quad Maxim 4M anti-aircraft mount',
    armamentLabel: '4 × 7.62 mm Maxim 4M',
    turretCount: 1,
    runningGear: 'wheels',
    proceduralModel: 'gaz_aaa_4m',
    firepowerIndex: 0.34,
    modelPath: './assets/models/gaz_aaa_4m.glb',
    massKg: 4600,
    engineName: 'GAZ-M (50 hp)',
    enginePowerHp: 50,
    maxSpeedKmh: 60,
    reverseSpeedKmh: 12,
    turnRateDegPerSec: 46,
    turretTraverseDegPerSec: 60,
    gunElevationMinDeg: -5,
    gunElevationMaxDeg: 80,
    armorFrontMm: 0,
    armorSideMm: 0,
    suspensionHeightM: 0.52,
    hullLengthM: 5.6,
    hullWidthM: 2.04,
    heightM: 2.5,
    mainGunWeaponId: 'mg_4m_maxim',
    maxClimbSlopeDeg: 22,
  },
};

/** Hangar order of the populated Rank I ground roster. */
export const GROUND_VEHICLE_ROSTER: readonly string[] = ['bt7', 't28', 't35', 'gaz_aaa_4m'];

/**
 * Reserved class slots shown in the hangar as "future" cards. ATGM carriers
 * and IFVs have no Rank I hardware; tank destroyers do, so their slot is a
 * pure data hook waiting for a model. Selecting one is a no-op.
 */
export const RESERVED_GROUND_CATEGORIES: readonly GroundVehicleCategory[] = ['td', 'atgm', 'ifv'];

export function getGroundVehiclesByCategory(category: GroundVehicleCategory): GroundVehicleSpec[] {
  return GROUND_VEHICLE_ROSTER.map((id) => GROUND_VEHICLE_SPECS[id]).filter(
    (spec): spec is GroundVehicleSpec => Boolean(spec) && spec.category === category,
  );
}
