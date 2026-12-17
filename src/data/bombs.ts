/**
 * Rank I Soviet air-dropped ordnance.
 *
 * Damage model: a bomb carries `tntKg` of TNT equivalent. Military bases have
 * 375 kg of structural durability (the Rank I figure the match was designed
 * around), so even a pair of FAB-100s removes only ~21% of a base in one pass.
 * Soft ground targets use a distance falloff inside `blastRadiusM`.
 */
export interface BombSpec {
  readonly id: string;
  readonly name: string;
  readonly massKg: number;
  /** TNT equivalent in kg. */
  readonly tntKg: number;
  /** Quadratic drag coefficient (a = -drag * v * |v|). */
  readonly drag: number;
  readonly blastRadiusM: number;
  /** Blast damage at the epicentre against soft ground targets. */
  readonly unitDamage: number;
  /** Structural damage at the epicentre, in kg TNT. */
  readonly baseDamage: number;
  readonly bodyColorHex: number;
  readonly bandColorHex: number;
}

export const BOMBS: Record<string, BombSpec> = {
  ao_25: {
    id: 'ao_25',
    name: 'AO-25',
    massKg: 25,
    tntKg: 12,
    drag: 0.00011,
    blastRadiusM: 18,
    unitDamage: 70,
    baseDamage: 12,
    bodyColorHex: 0x6f7a5e,
    bandColorHex: 0x8f3c2c,
  },
  fab_50: {
    id: 'fab_50',
    name: 'FAB-50',
    massKg: 50,
    tntKg: 25,
    drag: 0.0001,
    blastRadiusM: 24,
    unitDamage: 120,
    baseDamage: 25,
    bodyColorHex: 0x67725a,
    bandColorHex: 0x8f3c2c,
  },
  fab_100: {
    id: 'fab_100',
    name: 'FAB-100',
    massKg: 100,
    tntKg: 40,
    drag: 0.00009,
    blastRadiusM: 34,
    unitDamage: 200,
    baseDamage: 40,
    bodyColorHex: 0x606b55,
    bandColorHex: 0x8f3c2c,
  },
  fab_250: {
    id: 'fab_250',
    name: 'FAB-250',
    massKg: 250,
    tntKg: 100,
    drag: 0.00008,
    blastRadiusM: 52,
    unitDamage: 380,
    baseDamage: 100,
    bodyColorHex: 0x59634f,
    bandColorHex: 0x8f3c2c,
  },
};

/** Structural durability of a military base, in kg TNT equivalent. */
export const BASE_DURABILITY_TNT = 375;

/** Points awarded for a ground kill (a full base is worth SCORE_BASE_KILL). */
export const SCORE_INFANTRY_KILL = 5;
export const SCORE_AA_KILL = 25;
export const SCORE_BASE_KILL = 500;

export function getBombSpec(id: string): BombSpec | undefined {
  return BOMBS[id];
}
