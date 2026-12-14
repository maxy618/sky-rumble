export type AudioCaliberCategory = 'mg_762' | 'hmg_127' | 'cannon_20';

export interface WeaponSpec {
  readonly id: string;
  readonly name: string;
  readonly caliberMm: number;
  readonly audioCategory: AudioCaliberCategory;
  /** Pitch multiplier applied to the base caliber recording (1.0 = exact sample pitch). */
  readonly audioPitch: number;
  /** Rounds per minute per barrel. */
  readonly rpm: number;
  readonly muzzleVelocityMs: number;
  readonly projectileMassKg: number;
  readonly ballisticDrag: number;
  readonly effectiveRangeM: number;
  readonly maxRangeM: number;
  readonly minDamageRatio: number;
  readonly damage: number;
  readonly tracerEvery: number;
  readonly tracerColor: number;
}

export const WEAPONS: Record<string, WeaponSpec> = {
  shkas_762: {
    id: 'shkas_762',
    name: '7.62 mm ShKAS',
    caliberMm: 7.62,
    audioCategory: 'mg_762',
    audioPitch: 1.0,
    rpm: 1800,
    muzzleVelocityMs: 825,
    projectileMassKg: 0.0096,
    ballisticDrag: 0.00055,
    effectiveRangeM: 500,
    maxRangeM: 1650,
    minDamageRatio: 0.14,
    damage: 6.5,
    tracerEvery: 3,
    tracerColor: 0xffdd55,
  },
  // Ready-to-use caliber slots for future aircraft expansion
  ub_127: {
    id: 'ub_127',
    name: '12.7 mm Berezin UB',
    caliberMm: 12.7,
    audioCategory: 'mg_762',
    audioPitch: 0.72,
    rpm: 1050,
    muzzleVelocityMs: 850,
    projectileMassKg: 0.048,
    ballisticDrag: 0.00042,
    effectiveRangeM: 650,
    maxRangeM: 2100,
    minDamageRatio: 0.18,
    damage: 18,
    tracerEvery: 2,
    tracerColor: 0xff8833,
  },
  shvak_20: {
    id: 'shvak_20',
    name: '20 mm ShVAK',
    caliberMm: 20,
    audioCategory: 'cannon_20',
    audioPitch: 1.0,
    rpm: 800,
    muzzleVelocityMs: 790,
    projectileMassKg: 0.096,
    ballisticDrag: 0.00038,
    effectiveRangeM: 750,
    maxRangeM: 2400,
    minDamageRatio: 0.32,
    damage: 42,
    tracerEvery: 1,
    tracerColor: 0xff4422,
  },
};
