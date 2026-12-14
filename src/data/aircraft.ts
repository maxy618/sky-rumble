export type PartId =
  | 'fuselage'
  | 'wing_l'
  | 'wing_r'
  | 'tail_h_l'
  | 'tail_h_r'
  | 'tail_v'
  | 'propeller'
  | 'gear_l'
  | 'gear_r';

export interface GunMountSpec {
  readonly weaponId: string;
  readonly attachedTo: PartId;
  readonly localPos: readonly [number, number, number];
  readonly ammo: number;
  readonly pan: number;
}

export interface PartSpec {
  readonly id: PartId;
  readonly labelRu: string;
  readonly maxHp: number;
  readonly massKg: number;
  readonly localPos: readonly [number, number, number];
  readonly hitRadius: number;
  readonly visualNodeName: string;
  readonly parentPart?: PartId;
}

export interface AircraftSpec {
  readonly id: string;
  readonly nameRu: string;
  readonly nationRu: string;
  readonly rank: number;
  readonly battleRating: string;
  readonly modelPath: string;
  readonly massKg: number;
  readonly inertiaDiag: readonly [number, number, number];
  readonly engineName: string;
  readonly enginePowerHp: number;
  readonly wepPowerHp: number;
  readonly maxStaticThrustN: number;
  readonly propEfficiency: number;
  readonly optimalAltM: number;
  readonly wepOverheatSec: number;
  readonly wingSpanM: number;
  readonly wingAreaM2: number;
  readonly aspectRatio: number;
  readonly oswaldEfficiency: number;
  readonly stallAngleDeg: number;
  readonly clZeroAlpha: number;
  readonly clSlopePerRad: number;
  readonly clMaxClean: number;
  readonly clMaxFlapsLanding: number;
  readonly cd0Clean: number;
  readonly cdGear: number;
  readonly cdFlapsMax: number;
  readonly vneKmh: number;
  readonly maxGLimit: number;
  readonly minGLimit: number;
  readonly rollAuthority: number;
  readonly pitchAuthority: number;
  readonly yawAuthority: number;
  readonly guns: readonly GunMountSpec[];
  readonly parts: Record<PartId, PartSpec>;
}

/**
 * Polikarpov I-16 Type 10 ("Ishak") — USSR Rank I (BR 1.7 in War Thunder).
 * Coordinate convention: -Z forward, +Y up, +X right.
 */
export const AIRCRAFT_SPECS: Record<string, AircraftSpec> = {
  i16_type10: {
    id: 'i16_type10',
    nameRu: 'И-16 тип 10 «Ишачок»',
    nationRu: 'СССР',
    rank: 1,
    battleRating: '1.7',
    modelPath: './assets/models/i16_type10.glb',
    massKg: 1541,
    inertiaDiag: [1480, 2150, 1280],
    engineName: 'Швецов М-25В (750 л.с.)',
    enginePowerHp: 750,
    wepPowerHp: 820,
    maxStaticThrustN: 10800,
    propEfficiency: 0.81,
    optimalAltM: 3160,
    wepOverheatSec: 45,
    wingSpanM: 9.0,
    wingAreaM2: 14.54,
    aspectRatio: 5.57,
    oswaldEfficiency: 0.78,
    stallAngleDeg: 15.8,
    clZeroAlpha: 0.16,
    clSlopePerRad: 4.85,
    clMaxClean: 1.42,
    clMaxFlapsLanding: 1.92,
    cd0Clean: 0.0245,
    cdGear: 0.022,
    cdFlapsMax: 0.036,
    vneKmh: 700,
    maxGLimit: 10.5,
    minGLimit: -5.5,
    rollAuthority: 1.0,
    pitchAuthority: 1.0,
    yawAuthority: 1.0,
    guns: [
      { weaponId: 'shkas_762', attachedTo: 'fuselage', localPos: [-0.21, 0.73, -1.95], ammo: 650, pan: -0.15 },
      { weaponId: 'shkas_762', attachedTo: 'fuselage', localPos: [0.21, 0.73, -1.95], ammo: 650, pan: 0.15 },
      { weaponId: 'shkas_762', attachedTo: 'wing_l', localPos: [-2.20, 0.09, -1.50], ammo: 900, pan: -0.55 },
      { weaponId: 'shkas_762', attachedTo: 'wing_r', localPos: [2.20, 0.09, -1.50], ammo: 900, pan: 0.55 },
    ],
    parts: {
      fuselage: {
        id: 'fuselage',
        labelRu: 'Фюзеляж и двигатель',
        maxHp: 220,
        massKg: 980,
        localPos: [0, 0, -0.25],
        hitRadius: 1.05,
        visualNodeName: 'fuselage',
      },
      propeller: {
        id: 'propeller',
        labelRu: 'Воздушный винт',
        maxHp: 75,
        massKg: 48,
        localPos: [0, 0, -2.65],
        hitRadius: 0.95,
        visualNodeName: 'propeller',
      },
      wing_l: {
        id: 'wing_l',
        labelRu: 'Левое крыло',
        maxHp: 115,
        massKg: 175,
        localPos: [-2.45, -0.10, -0.45],
        hitRadius: 1.65,
        visualNodeName: 'wing_l',
      },
      wing_r: {
        id: 'wing_r',
        labelRu: 'Правое крыло',
        maxHp: 115,
        massKg: 175,
        localPos: [2.45, -0.10, -0.45],
        hitRadius: 1.65,
        visualNodeName: 'wing_r',
      },
      tail_h_l: {
        id: 'tail_h_l',
        labelRu: 'Левый стабилизатор',
        maxHp: 65,
        massKg: 26,
        localPos: [-0.85, 0.08, 2.45],
        hitRadius: 0.78,
        visualNodeName: 'tail_h_l',
      },
      tail_h_r: {
        id: 'tail_h_r',
        labelRu: 'Правый стабилизатор',
        maxHp: 65,
        massKg: 26,
        localPos: [0.85, 0.08, 2.45],
        hitRadius: 0.78,
        visualNodeName: 'tail_h_r',
      },
      tail_v: {
        id: 'tail_v',
        labelRu: 'Киль и руль направления',
        maxHp: 75,
        massKg: 31,
        localPos: [0, 0.68, 2.52],
        hitRadius: 0.75,
        visualNodeName: 'tail_v',
      },
      gear_l: {
        id: 'gear_l',
        labelRu: 'Левое шасси',
        maxHp: 45,
        massKg: 40,
        localPos: [-1.45, -0.92, -0.78],
        hitRadius: 0.55,
        visualNodeName: 'gear_l',
        parentPart: 'wing_l',
      },
      gear_r: {
        id: 'gear_r',
        labelRu: 'Правое шасси',
        maxHp: 45,
        massKg: 40,
        localPos: [1.45, -0.92, -0.78],
        hitRadius: 0.55,
        visualNodeName: 'gear_r',
        parentPart: 'wing_r',
      },
    },
  },
};
