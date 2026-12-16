/**
 * Legacy 14.4 km theatre layout ("L-space").
 *
 * The authored builders (cityBuilder, townAndHarbor, airfield, livingProps,
 * roadNetwork) drive this compact original layout.  The shipping 28.8 km
 * world is its uniform 2x scaled image plus new outer archipelagos, the two
 * military bases, the front-line trench belt and the batched AA defence
 * network (see islandTerrain.ts, defense.ts, outerWorld.ts).  Builder output
 * is parented under a scale(2,2,2) root and colliders are registered through
 * a scaling wrapper, so both representations stay pixel-identical.
 */
export const LEGACY_SCALE = 2;

export const LEGACY_TERRAIN_SIZE = 14400;
export const LEGACY_TERRAIN_SEGS = 192;

export const LEGACY_RUNWAY_SURFACE_Y = 10.175;
export const LEGACY_APRON_SURFACE_Y = 10.15;

export interface AirfieldSpec {
  readonly id: string;
  readonly cx: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly elevation: number;
  readonly apronMinX: number;
  readonly apronMaxX: number;
  readonly apronMinZ: number;
  readonly apronMaxZ: number;
  readonly team: 'blue' | 'red';
  readonly spawnYaw: number;
}

// Legacy four-strip layout.  airfield.ts builds only the two MAIN fields;
// the two forward strips now host the military bases (defense.ts).
export const AIRFIELDS: readonly AirfieldSpec[] = [
  { id: 'allied_main', cx: 0, minZ: 2150, maxZ: 3550, elevation: 10.0, apronMinX: 38, apronMaxX: 200, apronMinZ: 2550, apronMaxZ: 3150, team: 'blue', spawnYaw: 0 },
  { id: 'allied_west', cx: -2650, minZ: 1050, maxZ: 2200, elevation: 12.0, apronMinX: -2612, apronMaxX: -2460, apronMinZ: 1380, apronMaxZ: 1870, team: 'blue', spawnYaw: 0 },
  { id: 'enemy_main', cx: 0, minZ: -3650, maxZ: -2300, elevation: 10.0, apronMinX: 38, apronMaxX: 200, apronMinZ: -3275, apronMaxZ: -2675, team: 'red', spawnYaw: Math.PI },
  { id: 'enemy_east', cx: 2550, minZ: -2550, maxZ: -1400, elevation: 12.0, apronMinX: 2360, apronMaxX: 2512, apronMinZ: -2220, apronMaxZ: -1730, team: 'red', spawnYaw: Math.PI },
];

/** The two main airfields that actually get built (the other legacy strips host military bases). */
export const MAIN_AIRFIELDS: readonly AirfieldSpec[] = AIRFIELDS.filter(
  (a) => a.id === 'allied_main' || a.id === 'enemy_main',
);

export const RUNWAY_BOUNDS = { minX: -28, maxX: 28, minZ: 2150, maxZ: 3550, elevation: 10.0 };
export const ENEMY_RUNWAY_BOUNDS = { minX: -28, maxX: 28, minZ: -3650, maxZ: -2300, elevation: 10.0 };

export interface GroundCaptureZone {
  readonly id: 'A' | 'B' | 'C';
  readonly label: string;
  readonly x: number;
  readonly z: number;
  readonly radiusM: number;
  readonly elevationM: number;
  readonly accentHex: number;
}

export const GROUND_CAPTURE_ZONES: readonly GroundCaptureZone[] = [
  { id: 'A', label: 'A · Harbor Port', x: -1050, z: -220, radiusM: 85, elevationM: 14.0, accentHex: 0x3b9eff },
  { id: 'B', label: 'B · Factory Square', x: 140, z: -110, radiusM: 95, elevationM: 14.0, accentHex: 0xf4b41a },
  { id: 'C', label: 'C · Eastern Crossroads', x: 1120, z: 260, radiusM: 85, elevationM: 22.0, accentHex: 0x32c48d },
];

export const GROUND_SPAWN_BASES = {
  blue: { id: 'blue_motor_pool', label: 'Allied Motor Pool', team: 'blue' as const, x: -520, z: 1480, elevationM: 14.0 },
  red: { id: 'red_armored_depot', label: 'Enemy Armored Depot', team: 'red' as const, x: 460, z: -1620, elevationM: 14.0 },
};

export const WORLD_LANDMARKS = {
  downtown: { x: -40, z: -190 },
  grandSpire: { x: -60, z: -180 },
  industrial: { x: 285, z: -225 },
  refinery: { x: 500, z: 60 },
  harbor: { x: -1050, z: -220 },
  northern: { x: -710, z: -1850 },
  southHamlet: { x: -180, z: 1180 },
  westValley: { x: -1820, z: 720 },
  nwVillage: { x: -1250, z: -3100 },
  eastBayVillage: { x: 2750, z: -400 },
  crossroads: { x: 1120, z: 260 },
  alpineChalets: { x: 1020, z: 1780 },
  windmills: { x: -2300, z: 1500 },
  castle: { x: 1480, z: 2380 },
  observatory: { x: 920, z: 2860 },
  lighthouse: { x: 3180, z: -1720 },
  canyonViaduct: { x: 1650, z: -180 },
  hydroDam: { x: 1650, z: 320 },
  reservoir: { x: 1650, z: 510 },
  carrier: { x: -2450, z: -1120 },
} as const;

export interface BridgeDeckSpec {
  readonly id: string;
  readonly cx: number;
  readonly cz: number;
  readonly halfW: number;
  readonly halfLen: number;
  readonly deckY: number;
  readonly rampLen: number;
  readonly approachElevY: number;
}

export const BRIDGE_DECKS: readonly BridgeDeckSpec[] = [
  { id: 'harbor_bridge', cx: -240, cz: -1080, halfW: 11, halfLen: 180, deckY: 24.4, rampLen: 85, approachElevY: 12.0 },
  { id: 'rail_bridge', cx: 460, cz: -1080, halfW: 11, halfLen: 180, deckY: 20.4, rampLen: 85, approachElevY: 12.0 },
  { id: 'west_bay_bridge', cx: -1120, cz: -1080, halfW: 11, halfLen: 180, deckY: 24.4, rampLen: 85, approachElevY: 12.0 },
];

export interface TankRoadSegment {
  readonly ax: number;
  readonly az: number;
  readonly ay: number;
  readonly bx: number;
  readonly bz: number;
  readonly by: number;
  readonly halfWidth: number;
  readonly surface: 'asphalt' | 'dirt';
}
