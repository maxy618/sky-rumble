import { VehicleSpec } from './vehicleTypes';

export type PartId =
  | 'fuselage'
  | 'wing_l'
  | 'wing_r'
  | 'tail_h_l'
  | 'tail_h_r'
  | 'tail_v'
  | 'propeller'
  | 'gear_l'
  | 'gear_r'
  | 'pilot'
  | 'engine'
  | 'fuel_tank';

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
  readonly internal?: boolean;
}

/** Under-wing / under-fuselage bomb rack. Bombs are real dropped objects. */
export interface BombRackSpec {
  readonly bombId: string;
  readonly attachedTo: PartId;
  readonly localPos: readonly [number, number, number];
  /** Bombs carried on this rack; spaced along X by `spacingM`. */
  readonly count: number;
  readonly spacingM: number;
}

/** Which cockpit shell to build, and where it sits inside the model. */
export interface CockpitLayoutSpec {
  readonly variant: 'i16' | 'i153' | 'lagg3';
  readonly offset: readonly [number, number, number];
  readonly scale?: number;
  /** Text stamped on the brass maker's plate on the instrument panel. */
  readonly placard: string;
}

/** Visual ground-contact geometry in model local space (-Z forward, +Y up). */
export interface GroundContactSpec {
  /** Main wheel X offset (mirrored left/right). */
  readonly mainX: number;
  readonly mainZ: number;
  /** Lowest visual point of the main tyre (model local Y). */
  readonly mainBottomY: number;
  readonly tailZ: number;
  /** Lowest visual point of the tail wheel (model local Y). */
  readonly tailBottomY: number;
}

export interface AircraftSpec extends VehicleSpec {
  readonly vehicleClass: 'aircraft';
  readonly inertiaDiag: readonly [number, number, number];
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
  /** Procedural model id when the aircraft has no GLB asset. */
  readonly proceduralModel?: 'i153' | 'lagg3';
  /** Propeller blade count of the real aircraft (2 for the I-153, 3 elsewhere). */
  readonly propBlades?: 2 | 3 | 4;
  readonly bombs?: readonly BombRackSpec[];
  readonly cockpit?: CockpitLayoutSpec;
  readonly groundContact: GroundContactSpec;
  /** Short one-line description for the aircraft selection card. */
  readonly tagline?: string;
}

/**
 * Polikarpov I-16 Type 10 ("Ishak") — USSR Rank I (BR 1.7 in War Thunder).
 * Coordinate convention: -Z forward, +Y up, +X right.
 */
export const AIRCRAFT_SPECS: Record<string, AircraftSpec> = {
  i16_type10: {
    id: 'i16_type10',
    vehicleClass: 'aircraft',
    nameRu: 'I-16 type 10',
    nationRu: 'USSR',
    rank: 1,
    battleRating: '1.7',
    modelPath: './assets/models/i16_type10.glb',
    // Real I-16 Type 10 (M-25V): two-blade AV-1 / V-25 propeller.
    propBlades: 2,
    groundContact: {
      mainX: 1.52,
      mainZ: -0.92,
      mainBottomY: -1.46,
      tailZ: 2.52,
      tailBottomY: -0.45,
    },
    // Loaded weight 1716 kg, empty 1327 kg (airwar.ru / airpages).
    massKg: 1716,
    inertiaDiag: [1480, 2150, 1280],
    engineName: 'Shvetsov M-25V (750 hp)',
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
    clMaxFlapsLanding: 1.94,
    cd0Clean: 0.0245,
    cdGear: 0.022,
    cdFlapsMax: 0.075,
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
        labelRu: 'Fuselage & Engine',
        maxHp: 260,
        massKg: 980,
        localPos: [0, 0, -0.25],
        hitRadius: 1.05,
        visualNodeName: 'fuselage',
      },
      propeller: {
        id: 'propeller',
        labelRu: 'Propeller',
        maxHp: 75,
        massKg: 48,
        localPos: [0, 0, -2.65],
        hitRadius: 0.95,
        visualNodeName: 'propeller',
      },
      wing_l: {
        id: 'wing_l',
        labelRu: 'Left Wing',
        maxHp: 135,
        massKg: 175,
        localPos: [-2.45, -0.10, -0.45],
        hitRadius: 1.65,
        visualNodeName: 'wing_l',
      },
      wing_r: {
        id: 'wing_r',
        labelRu: 'Right Wing',
        maxHp: 135,
        massKg: 175,
        localPos: [2.45, -0.10, -0.45],
        hitRadius: 1.65,
        visualNodeName: 'wing_r',
      },
      tail_h_l: {
        id: 'tail_h_l',
        labelRu: 'Left Stabilizer',
        maxHp: 85,
        massKg: 26,
        localPos: [-0.85, 0.08, 2.45],
        hitRadius: 0.78,
        visualNodeName: 'tail_h_l',
      },
      tail_h_r: {
        id: 'tail_h_r',
        labelRu: 'Right Stabilizer',
        maxHp: 85,
        massKg: 26,
        localPos: [0.85, 0.08, 2.45],
        hitRadius: 0.78,
        visualNodeName: 'tail_h_r',
      },
      tail_v: {
        id: 'tail_v',
        labelRu: 'Vertical Fin & Rudder',
        maxHp: 95,
        massKg: 31,
        localPos: [0, 0.68, 2.52],
        hitRadius: 0.75,
        visualNodeName: 'tail_v',
      },
      gear_l: {
        id: 'gear_l',
        labelRu: 'Left Gear',
        maxHp: 70,
        massKg: 40,
        localPos: [-1.45, -0.92, -0.78],
        hitRadius: 0.55,
        visualNodeName: 'gear_l',
        parentPart: 'wing_l',
      },
      gear_r: {
        id: 'gear_r',
        labelRu: 'Right Gear',
        maxHp: 70,
        massKg: 40,
        localPos: [1.45, -0.92, -0.78],
        hitRadius: 0.55,
        visualNodeName: 'gear_r',
        parentPart: 'wing_r',
      },
      pilot: {
        id: 'pilot',
        labelRu: 'Pilot',
        maxHp: 30,
        massKg: 0,
        localPos: [0, 0.42, 0.35],
        hitRadius: 0.48,
        visualNodeName: 'pilot',
        internal: true,
      },
      engine: {
        id: 'engine',
        labelRu: 'Engine',
        maxHp: 85,
        massKg: 0,
        localPos: [0, 0.02, -1.45],
        hitRadius: 0.68,
        visualNodeName: 'fuselage',
        internal: true,
      },
      fuel_tank: {
        id: 'fuel_tank',
        labelRu: 'Fuel Tank',
        maxHp: 45,
        massKg: 0,
        localPos: [0, 0.06, -0.58],
        hitRadius: 0.52,
        visualNodeName: 'fuselage',
        internal: true,
      },
    },
    bombs: [
      { bombId: 'fab_50', attachedTo: 'wing_l', localPos: [-1.85, -0.42, -0.55], count: 1, spacingM: 0 },
      { bombId: 'fab_50', attachedTo: 'wing_r', localPos: [1.85, -0.42, -0.55], count: 1, spacingM: 0 },
    ],
    cockpit: { variant: 'i16', offset: [0, 0, 0], placard: 'I-16 TYPE 10' },
    tagline: 'Stubby radial dogfighter · 4 × ShKAS',
  },

  i153: {
    id: 'i153',
    vehicleClass: 'aircraft',
    nameRu: 'I-153 "Chaika"',
    nationRu: 'USSR',
    rank: 1,
    battleRating: '1.7',
    modelPath: '',
    proceduralModel: 'i153',
    propBlades: 2,
    groundContact: {
      mainX: 1.66,
      mainZ: -0.77,
      mainBottomY: -1.33,
      tailZ: 2.78,
      tailBottomY: -0.71,
    },
    massKg: 1850,
    inertiaDiag: [1250, 1950, 1180],
    engineName: 'Shvetsov M-62 (1000 hp)',
    enginePowerHp: 1000,
    wepPowerHp: 1050,
    maxStaticThrustN: 12600,
    propEfficiency: 0.8,
    optimalAltM: 3000,
    wepOverheatSec: 40,
    wingSpanM: 10.0,
    wingAreaM2: 22.1,
    aspectRatio: 4.52,
    oswaldEfficiency: 0.8,
    stallAngleDeg: 14.5,
    clZeroAlpha: 0.2,
    clSlopePerRad: 4.3,
    clMaxClean: 1.36,
    clMaxFlapsLanding: 1.85,
    cd0Clean: 0.031,
    cdGear: 0.019,
    cdFlapsMax: 0.072,
    vneKmh: 640,
    maxGLimit: 10.5,
    minGLimit: -5.5,
    rollAuthority: 1.12,
    pitchAuthority: 1.05,
    yawAuthority: 1.05,
    guns: [
      { weaponId: 'shkas_762', attachedTo: 'fuselage', localPos: [-0.2, 0.62, -1.75], ammo: 650, pan: -0.15 },
      { weaponId: 'shkas_762', attachedTo: 'fuselage', localPos: [0.2, 0.62, -1.75], ammo: 650, pan: 0.15 },
      { weaponId: 'shkas_762', attachedTo: 'wing_l', localPos: [-2.15, 0.28, -1.2], ammo: 650, pan: -0.5 },
      { weaponId: 'shkas_762', attachedTo: 'wing_r', localPos: [2.15, 0.28, -1.2], ammo: 650, pan: 0.5 },
    ],
    bombs: [
      { bombId: 'fab_100', attachedTo: 'wing_l', localPos: [-1.85, -0.62, -0.55], count: 1, spacingM: 0 },
      { bombId: 'fab_100', attachedTo: 'wing_r', localPos: [1.85, -0.62, -0.55], count: 1, spacingM: 0 },
    ],
    cockpit: { variant: 'i153', offset: [0, -0.11, 0.35], placard: 'I-153 CHAIKA' },
    tagline: 'Gull-wing biplane · 4 × ShKAS · 2 × FAB-100',
    parts: {
      fuselage: {
        id: 'fuselage',
        labelRu: 'Fuselage & Engine',
        maxHp: 250,
        massKg: 1225,
        localPos: [0, 0, -0.1],
        hitRadius: 1.05,
        visualNodeName: 'fuselage',
      },
      propeller: {
        id: 'propeller',
        labelRu: 'Propeller',
        maxHp: 70,
        massKg: 55,
        localPos: [0, 0, -2.55],
        hitRadius: 0.95,
        visualNodeName: 'propeller',
      },
      wing_l: {
        id: 'wing_l',
        labelRu: 'Left Wings',
        maxHp: 130,
        massKg: 190,
        localPos: [-2.55, 0.12, -0.3],
        hitRadius: 1.85,
        visualNodeName: 'wing_l',
      },
      wing_r: {
        id: 'wing_r',
        labelRu: 'Right Wings',
        maxHp: 130,
        massKg: 190,
        localPos: [2.55, 0.12, -0.3],
        hitRadius: 1.85,
        visualNodeName: 'wing_r',
      },
      tail_h_l: {
        id: 'tail_h_l',
        labelRu: 'Left Stabilizer',
        maxHp: 80,
        massKg: 30,
        localPos: [-0.8, 0.15, 2.1],
        hitRadius: 0.8,
        visualNodeName: 'tail_h_l',
      },
      tail_h_r: {
        id: 'tail_h_r',
        labelRu: 'Right Stabilizer',
        maxHp: 80,
        massKg: 30,
        localPos: [0.8, 0.15, 2.1],
        hitRadius: 0.8,
        visualNodeName: 'tail_h_r',
      },
      tail_v: {
        id: 'tail_v',
        labelRu: 'Vertical Fin & Rudder',
        maxHp: 90,
        massKg: 40,
        localPos: [0, 0.7, 2.2],
        hitRadius: 0.8,
        visualNodeName: 'tail_v',
      },
      gear_l: {
        id: 'gear_l',
        labelRu: 'Left Gear',
        maxHp: 65,
        massKg: 45,
        localPos: [-1.5, -0.75, -0.6],
        hitRadius: 0.55,
        visualNodeName: 'gear_l',
        parentPart: 'wing_l',
      },
      gear_r: {
        id: 'gear_r',
        labelRu: 'Right Gear',
        maxHp: 65,
        massKg: 45,
        localPos: [1.5, -0.75, -0.6],
        hitRadius: 0.55,
        visualNodeName: 'gear_r',
        parentPart: 'wing_r',
      },
      pilot: {
        id: 'pilot',
        labelRu: 'Pilot',
        maxHp: 30,
        massKg: 0,
        localPos: [0, 0.5, 0.4],
        hitRadius: 0.5,
        visualNodeName: 'pilot',
        internal: true,
      },
      engine: {
        id: 'engine',
        labelRu: 'Engine',
        maxHp: 80,
        massKg: 0,
        localPos: [0, 0, -1.6],
        hitRadius: 0.7,
        visualNodeName: 'fuselage',
        internal: true,
      },
      fuel_tank: {
        id: 'fuel_tank',
        labelRu: 'Fuel Tank',
        maxHp: 45,
        massKg: 0,
        localPos: [0, 0.05, -0.4],
        hitRadius: 0.55,
        visualNodeName: 'fuselage',
        internal: true,
      },
    },
  },

  lagg3_11: {
    id: 'lagg3_11',
    vehicleClass: 'aircraft',
    nameRu: 'LaGG-3 series 11',
    nationRu: 'USSR',
    rank: 1,
    battleRating: '2.3',
    modelPath: '',
    proceduralModel: 'lagg3',
    propBlades: 3,
    groundContact: {
      mainX: 1.73,
      mainZ: -0.95,
      mainBottomY: -1.42,
      tailZ: 3.39,
      tailBottomY: -0.69,
    },
    massKg: 3080,
    inertiaDiag: [3550, 4900, 3150],
    // 11th series (Sept 1941): Klimov M-105PA, 1050 hp takeoff (airwar.ru).
    engineName: 'Klimov M-105PA (1050 hp)',
    enginePowerHp: 1050,
    wepPowerHp: 1100,
    maxStaticThrustN: 14100,
    propEfficiency: 0.82,
    optimalAltM: 4200,
    wepOverheatSec: 55,
    wingSpanM: 9.8,
    wingAreaM2: 17.62,
    aspectRatio: 5.45,
    oswaldEfficiency: 0.78,
    stallAngleDeg: 16.5,
    clZeroAlpha: 0.15,
    clSlopePerRad: 4.9,
    clMaxClean: 1.45,
    clMaxFlapsLanding: 1.95,
    cd0Clean: 0.0225,
    cdGear: 0.021,
    cdFlapsMax: 0.075,
    vneKmh: 730,
    maxGLimit: 11,
    minGLimit: -5.5,
    rollAuthority: 0.85,
    pitchAuthority: 0.95,
    yawAuthority: 0.92,
    // 11th series: engine-mounted 20 mm ShVAK + one 12.7 mm Berezin UBS
    // (the ShKAS pair was deleted during the 10th series; wio.ru / airwar.ru).
    guns: [
      { weaponId: 'shvak_20', attachedTo: 'fuselage', localPos: [0, 0.02, -4.05], ammo: 160, pan: 0 },
      { weaponId: 'ub_127', attachedTo: 'fuselage', localPos: [-0.18, 0.6, -3.25], ammo: 220, pan: -0.18 },
    ],
    // D3-40 racks carried bombs up to 50 kg (FAB-50) or 6 RS-82 rockets.
    bombs: [
      { bombId: 'fab_50', attachedTo: 'wing_l', localPos: [-2.2, -0.55, -0.5], count: 1, spacingM: 0 },
      { bombId: 'fab_50', attachedTo: 'wing_r', localPos: [2.2, -0.55, -0.5], count: 1, spacingM: 0 },
    ],
    cockpit: { variant: 'lagg3', offset: [0, -0.12, 0.95], scale: 1.08, placard: 'LaGG-3 SER. 11' },
    tagline: 'All-wood inline fighter · 20 mm ShVAK + 12.7 mm UBS · 2 × FAB-50',
    parts: {
      fuselage: {
        id: 'fuselage',
        labelRu: 'Fuselage & Engine',
        maxHp: 330,
        massKg: 1863,
        localPos: [0, 0, -0.2],
        hitRadius: 1.0,
        visualNodeName: 'fuselage',
      },
      propeller: {
        id: 'propeller',
        labelRu: 'Propeller',
        maxHp: 80,
        massKg: 85,
        localPos: [0, 0, -4.0],
        hitRadius: 1.0,
        visualNodeName: 'propeller',
      },
      wing_l: {
        id: 'wing_l',
        labelRu: 'Left Wing',
        maxHp: 150,
        massKg: 330,
        localPos: [-2.9, -0.15, -0.2],
        hitRadius: 1.9,
        visualNodeName: 'wing_l',
      },
      wing_r: {
        id: 'wing_r',
        labelRu: 'Right Wing',
        maxHp: 150,
        massKg: 330,
        localPos: [2.9, -0.15, -0.2],
        hitRadius: 1.9,
        visualNodeName: 'wing_r',
      },
      tail_h_l: {
        id: 'tail_h_l',
        labelRu: 'Left Stabilizer',
        maxHp: 95,
        massKg: 55,
        localPos: [-0.95, 0.12, 3.2],
        hitRadius: 0.85,
        visualNodeName: 'tail_h_l',
      },
      tail_h_r: {
        id: 'tail_h_r',
        labelRu: 'Right Stabilizer',
        maxHp: 95,
        massKg: 55,
        localPos: [0.95, 0.12, 3.2],
        hitRadius: 0.85,
        visualNodeName: 'tail_h_r',
      },
      tail_v: {
        id: 'tail_v',
        labelRu: 'Vertical Fin & Rudder',
        maxHp: 105,
        massKg: 70,
        localPos: [0, 0.7, 3.35],
        hitRadius: 0.85,
        visualNodeName: 'tail_v',
      },
      gear_l: {
        id: 'gear_l',
        labelRu: 'Left Gear',
        maxHp: 75,
        massKg: 90,
        localPos: [-1.55, -0.95, -0.6],
        hitRadius: 0.6,
        visualNodeName: 'gear_l',
        parentPart: 'wing_l',
      },
      gear_r: {
        id: 'gear_r',
        labelRu: 'Right Gear',
        maxHp: 75,
        massKg: 90,
        localPos: [1.55, -0.95, -0.6],
        hitRadius: 0.6,
        visualNodeName: 'gear_r',
        parentPart: 'wing_r',
      },
      pilot: {
        id: 'pilot',
        labelRu: 'Pilot',
        maxHp: 30,
        massKg: 0,
        localPos: [0, 0.5, 0.9],
        hitRadius: 0.5,
        visualNodeName: 'pilot',
        internal: true,
      },
      engine: {
        id: 'engine',
        labelRu: 'Engine',
        maxHp: 95,
        massKg: 0,
        localPos: [0, 0, -2.4],
        hitRadius: 0.75,
        visualNodeName: 'fuselage',
        internal: true,
      },
      fuel_tank: {
        id: 'fuel_tank',
        labelRu: 'Fuel Tank',
        maxHp: 50,
        massKg: 0,
        localPos: [0, 0, -0.4],
        hitRadius: 0.6,
        visualNodeName: 'fuselage',
        internal: true,
      },
    },
  },
};
