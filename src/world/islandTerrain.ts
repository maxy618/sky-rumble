import * as THREE from 'three';
import { DrivableSurfaceSample } from '../entities/groundVehicleEntity';
import { createToyMaterial } from '../render/toonPbrMaterial';

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function hash2(x: number, z: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function valueNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x: number, z: number): number {
  let v = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    v += amp * valueNoise(x * freq, z * freq);
    freq *= 2.05;
    amp *= 0.5;
  }
  return v;
}

export const TERRAIN_SIZE = 8400;
export const TERRAIN_SEGS = 152;

export const RUNWAY_SURFACE_Y = 10.175;
export const APRON_SURFACE_Y = 10.15;

// Allied Southern Airfield (Main Base — 1,400 m runway)
export const RUNWAY_BOUNDS = {
  minX: -28,
  maxX: 28,
  minZ: 1060,
  maxZ: 2460,
  elevation: 10.0,
};

// Enemy Northern Airfield (Opposing Frontline Base — 1,350 m runway)
export const ENEMY_RUNWAY_BOUNDS = {
  minX: -28,
  maxX: 28,
  minZ: -2750,
  maxZ: -1400,
  elevation: 10.0,
};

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
  { id: 'C', label: 'C · Eastern Crossroads', x: 780, z: 180, radiusM: 85, elevationM: 22.0, accentHex: 0x32c48d },
];

export const GROUND_SPAWN_BASES = {
  blue: { id: 'blue_motor_pool', label: 'Allied Motor Pool', team: 'blue' as const, x: -380, z: 1240, elevationM: 14.0 },
  red: { id: 'red_armored_depot', label: 'Enemy Armored Depot', team: 'red' as const, x: 360, z: -1520, elevationM: 14.0 },
};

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

export const TANK_ROAD_SEGMENTS: readonly TankRoadSegment[] = [
  // Main South-to-Center Combined-Arms Highway: Allied Motor Pool -> Factory Square (B)
  { ax: -380, az: 1240, ay: 14.0, bx: -180, bz: 520, by: 16.0, halfWidth: 16, surface: 'asphalt' },
  { ax: -180, az: 520, ay: 16.0, bx: 140, bz: -110, by: 14.0, halfWidth: 16, surface: 'asphalt' },
  // Allied Airfield connector -> Highway
  { ax: 0, az: 1020, ay: 10.5, bx: -180, bz: 520, by: 16.0, halfWidth: 13, surface: 'asphalt' },
  // West Frontline Highway: Factory Square (B) -> Harbor Port (A) & Quay
  { ax: 140, az: -110, ay: 14.0, bx: -520, bz: -165, by: 16.0, halfWidth: 15, surface: 'asphalt' },
  { ax: -520, az: -165, ay: 16.0, bx: -1050, bz: -220, by: 14.0, halfWidth: 15, surface: 'asphalt' },
  { ax: -1050, az: -220, ay: 14.0, bx: -1020, bz: -685, by: 5.8, halfWidth: 14, surface: 'asphalt' },
  // East Frontline Road: Factory Square (B) -> Eastern Crossroads (C)
  { ax: 140, az: -110, ay: 14.0, bx: 780, bz: 180, by: 22.0, halfWidth: 14, surface: 'dirt' },
  { ax: 780, az: 180, ay: 22.0, bx: 1135, bz: -180, by: 66.0, halfWidth: 12, surface: 'dirt' },
  // Strait West Crossing: A / B -> Harbor Bridge (-240) -> North Shore -> Northern Town & Enemy Depot
  { ax: -520, az: -165, ay: 16.0, bx: -240, bz: -820, by: 12.0, halfWidth: 15, surface: 'asphalt' },
  { ax: -240, az: -1340, ay: 12.0, bx: -710, bz: -1850, by: 14.0, halfWidth: 15, surface: 'asphalt' },
  { ax: -710, az: -1850, ay: 14.0, bx: 360, bz: -1520, by: 14.0, halfWidth: 14, surface: 'asphalt' },
  // Strait East Crossing: B / C -> Rail/Road Bridge (460) -> North Shore -> Enemy Depot
  { ax: 140, az: -110, ay: 14.0, bx: 460, bz: -820, by: 12.0, halfWidth: 15, surface: 'asphalt' },
  { ax: 460, az: -1340, ay: 12.0, bx: 360, bz: -1520, by: 14.0, halfWidth: 15, surface: 'asphalt' },
  // Scenic SW Agricultural & Windmill Ridge Dirt Roads (also connects to Motor Pool)
  { ax: -380, az: 1240, ay: 14.0, bx: -820, bz: 880, by: 22.0, halfWidth: 12, surface: 'dirt' },
  { ax: -820, az: 880, ay: 22.0, bx: -260, bz: 200, by: 15.0, halfWidth: 12, surface: 'dirt' },
  { ax: -820, az: 880, ay: 22.0, bx: -1180, bz: 1280, by: 112.0, halfWidth: 11, surface: 'dirt' },
];

export function isOnAlliedRunway(x: number, z: number): boolean {
  return (
    x >= RUNWAY_BOUNDS.minX &&
    x <= RUNWAY_BOUNDS.maxX &&
    z >= RUNWAY_BOUNDS.minZ &&
    z <= RUNWAY_BOUNDS.maxZ
  );
}

export function isOnEnemyRunway(x: number, z: number): boolean {
  return (
    x >= ENEMY_RUNWAY_BOUNDS.minX &&
    x <= ENEMY_RUNWAY_BOUNDS.maxX &&
    z >= ENEMY_RUNWAY_BOUNDS.minZ &&
    z <= ENEMY_RUNWAY_BOUNDS.maxZ
  );
}

export function isOnRunway(x: number, z: number): boolean {
  return isOnAlliedRunway(x, z) || isOnEnemyRunway(x, z);
}

export function isOnApron(x: number, z: number): boolean {
  const onAlliedApron = x >= 38 && x <= 200 && z >= 1450 && z <= 2050;
  const onEnemyApron = x >= 38 && x <= 200 && z >= -2350 && z <= -1750;
  return onAlliedApron || onEnemyApron;
}

function projectToSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): { dist: number; t: number } {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const c2 = vx * vx + vz * vz;
  if (c2 <= 1e-6) return { dist: Math.hypot(wx, wz), t: 0 };
  const t = clamp01((vx * wx + vz * wz) / c2);
  return { dist: Math.hypot(px - (ax + t * vx), pz - (az + t * vz)), t };
}

export function computeTankRoadInfo(
  x: number,
  z: number,
): { weight: number; roadElev: number; surface: 'asphalt' | 'dirt' } {
  let bestWeight = 0;
  let bestElev = 14.0;
  let bestSurface: 'asphalt' | 'dirt' = 'dirt';

  for (let i = 0; i < TANK_ROAD_SEGMENTS.length; i++) {
    const seg = TANK_ROAD_SEGMENTS[i];
    const { dist, t } = projectToSegment(x, z, seg.ax, seg.az, seg.bx, seg.bz);
    const w = 1 - smoothstep(seg.halfWidth * 0.55, seg.halfWidth * 1.9, dist);
    if (w > bestWeight) {
      bestWeight = w;
      bestElev = seg.ay + (seg.by - seg.ay) * t;
      bestSurface = seg.surface;
    }
  }
  return { weight: bestWeight, roadElev: bestElev, surface: bestSurface };
}

export function computeTankRoadMask(x: number, z: number): number {
  let maxMask = 0;
  for (let i = 0; i < TANK_ROAD_SEGMENTS.length; i++) {
    const seg = TANK_ROAD_SEGMENTS[i];
    const { dist } = projectToSegment(x, z, seg.ax, seg.az, seg.bx, seg.bz);
    const m = 1 - smoothstep(seg.halfWidth * 0.45, seg.halfWidth * 1.15, dist);
    if (m > maxMask) maxMask = m;
  }
  return maxMask;
}

/**
 * Cohesive forest zone density (0..1), automatically clearing tank roads, bases & capture plazas.
 */
export function getForestDensity(x: number, z: number): number {
  const zones: Array<{ cx: number; cz: number; sx: number; sz: number; strength: number }> = [
    { cx: -920, cz: 540, sx: 440, sz: 340, strength: 1.0 },
    { cx: 740, cz: 1320, sx: 460, sz: 290, strength: 1.0 },
    { cx: 980, cz: 320, sx: 260, sz: 540, strength: 0.92 },
    { cx: -460, cz: -380, sx: 180, sz: 200, strength: 0.72 },
    { cx: -1160, cz: -2100, sx: 360, sz: 460, strength: 1.0 },
    { cx: 560, cz: -2320, sx: 320, sz: 290, strength: 0.92 },
  ];

  let d = 0;
  for (const zn of zones) {
    const radial = Math.hypot((x - zn.cx) / zn.sx, (z - zn.cz) / zn.sz);
    const patch = (1 - smoothstep(0.45, 1.05, radial)) * zn.strength;
    if (patch > d) d = patch;
  }

  if (Math.abs(x - 65) < 270 && ((z > 940 && z < 2580) || (z > -2880 && z < -1260))) return 0;
  if (Math.abs(x - 140) < 440 && Math.abs(z + 130) < 420) return 0;
  if (Math.abs(x + 1050) < 410 && Math.abs(z + 220) < 380) return 0;
  if (Math.abs(x + 710) < 280 && Math.abs(z + 1850) < 330) return 0;
  if (Math.hypot(x - 780, z - 180) < 175) return 0; // Zone C crossroads clearing
  if (Math.hypot(x + 380, z - 1240) < 150) return 0; // Blue tank spawn clearing
  if (Math.hypot(x - 360, z + 1520) < 150) return 0; // Red tank spawn clearing
  if (computeTankRoadMask(x, z) > 0.15) return 0;

  return d * (0.65 + 0.35 * fbm(x * 0.004 + 2.1, z * 0.004 + 5.7));
}

export function isAgriculturalZone(x: number, z: number): boolean {
  const swFarm = x >= -1560 && x <= -420 && z >= 760 && z <= 1860;
  const neFarm = x >= 440 && x <= 1180 && z >= -2440 && z <= -1660;
  return swFarm || neFarm;
}

/**
 * Deterministic 8.4km x 8.4km Twin-Frontline Combined-Arms Archipelago heightfield
 * shared identically across flight physics, ground-vehicle roads, buildings, bridges & mesh.
 */
export function getTerrainHeight(x: number, z: number): number {
  const distSouth = Math.hypot(x * 0.64, (z - 780) * 0.68);
  const southMask = 1 - smoothstep(1050, 2050, distSouth);

  const distNorth = Math.hypot((x + 120) * 0.72, (z + 2140) * 0.90);
  const northMask = (1 - smoothstep(820, 1420, distNorth)) * 0.96;

  const distLight = Math.hypot((x - 1720) * 1.15, (z + 1480) * 1.15);
  const lightMask = (1 - smoothstep(125, 295, distLight)) * 0.98;
  const neckDist = Math.hypot((x - 1510) * 0.72, (z + 1220) * 1.15);
  const neckMask = (1 - smoothstep(160, 340, neckDist)) * 0.62;

  const distEast = Math.hypot((x - 1340) * 0.82, (z - 120) * 0.62);
  const eastMask = (1 - smoothstep(540, 1080, distEast)) * 0.95;

  const distWest = Math.hypot((x + 1260) * 0.78, (z - 380) * 0.56);
  const westMask = (1 - smoothstep(560, 1180, distWest)) * 0.94;

  const baseHeight = Math.max(southMask, northMask, lightMask, neckMask, eastMask, westMask);
  if (baseHeight <= 0.01) return -5.5;

  const n = fbm(x * 0.0012 + 3.1, z * 0.0012 + 7.4);
  let h = -4.2 + baseHeight * 26.0 + (n - 0.35) * 32.0 * smoothstep(0.25, 0.85, baseHeight);

  // Western Windmill Highlands (-1180, 1280)
  h += (1 - smoothstep(120, 620, Math.hypot((x + 1180) * 0.85, (z - 1280) * 0.80))) * 108.0;

  // Southeast Alpine Mountains: Castle (960, 1780), Observatory (440, 2120), Chalet Saddle (720, 1520)
  h += (1 - smoothstep(60, 520, Math.hypot(x - 960, z - 1780))) * 144.0;
  h += (1 - smoothstep(65, 580, Math.hypot(x - 440, z - 2120))) * 188.0;
  h += (1 - smoothstep(70, 540, Math.hypot(x - 1350, z - 1720))) * 178.0;

  // Northwest Enemy Forest Ridge (-1180, -2120)
  h += (1 - smoothstep(90, 520, Math.hypot(x + 1180, z + 2120))) * 88.0;

  // Eastern Canyon Twin Walls & Reservoir Basin
  const canyonWestWall = 1 - smoothstep(75, 420, Math.hypot((x - 1090) * 1.15, (z - 140) * 0.58));
  const canyonEastWall = 1 - smoothstep(75, 420, Math.hypot((x - 1560) * 1.15, (z - 140) * 0.58));
  h += Math.max(canyonWestWall, canyonEastWall) * 92.0;

  const chanX = Math.abs(x - 1320);
  const chanZ = (1 - smoothstep(235, 300, z)) * smoothstep(-920, -640, z);
  const channelCarve = (1 - smoothstep(75, 170, chanX)) * chanZ;
  h = h * (1 - channelCarve) + -6.0 * channelCarve;

  const resDx = Math.max(0, Math.abs(x - 1320) - 90);
  const resDz = Math.max(0, Math.abs(z - 510) - 215);
  const resBed = 1 - smoothstep(0, 75, Math.hypot(resDx, resDz));
  h = h * (1 - resBed) + 30.0 * resBed;

  // Northern Strait (z = -1080)
  const straitSpanX = 1 - smoothstep(1050, 1620, Math.abs(x + 150));
  const straitCarve = (1 - smoothstep(115, 185, Math.abs(z + 1080))) * straitSpanX;
  h = h * (1 - straitCarve) + -6.0 * straitCarve;

  // Harbor Cove & Offshore Carrier Bay
  const bayCarve = 1 - smoothstep(125, 240, Math.hypot((x + 1020) * 0.72, z + 860));
  h = h * (1 - bayCarve) + -6.0 * bayCarve;
  const carrierBay = 1 - smoothstep(220, 460, Math.hypot(x + 1820, z + 1120));
  h = h * (1 - carrierBay) + -6.0 * carrierBay;

  // Smoothly grade connected Tank Road Corridors BEFORE crisp plaza & bridge anchor stamps
  if (h > -2.5 && straitCarve < 0.5) {
    const roadInfo = computeTankRoadInfo(x, z);
    if (roadInfo.weight > 0.01) {
      h = h * (1 - roadInfo.weight * 0.88) + roadInfo.roadElev * (roadInfo.weight * 0.88);
    }
  }

  // Bridge Anchors at Strait (-240, -885/-1275) & (460, -885/-1275) -> y = 12.0m
  const b1S = 1 - smoothstep(45, 110, Math.hypot(x + 240, z + 885));
  const b1N = 1 - smoothstep(45, 110, Math.hypot(x + 240, z + 1275));
  const b2S = 1 - smoothstep(45, 110, Math.hypot(x - 460, z + 885));
  const b2N = 1 - smoothstep(45, 110, Math.hypot(x - 460, z + 1275));
  const bridgeAnchors = Math.max(b1S, b1N, b2S, b2N);
  h = h * (1 - bridgeAnchors) + 12.0 * bridgeAnchors;

  // Western Harbor Quay (-1020, -710) & Northern Quay (-710, -1370)
  const wQuay = 1 - smoothstep(0, 42, Math.hypot(Math.max(0, Math.abs(x + 1020) - 140), Math.max(0, Math.abs(z + 710) - 24)));
  const nQuay = 1 - smoothstep(0, 42, Math.hypot(Math.max(0, Math.abs(x + 710) - 120), Math.max(0, Math.abs(z + 1370) - 24)));
  const qFlat = Math.max(wQuay, nQuay);
  h = h * (1 - qFlat) + 3.6 * qFlat;

  // Eastern Canyon Stone Viaduct rims (1135, -180) and (1505, -180) at y = 66.0m
  const vWest = 1 - smoothstep(48, 125, Math.hypot(x - 1135, z + 180));
  const vEast = 1 - smoothstep(48, 125, Math.hypot(x - 1505, z + 180));
  const vRims = Math.max(vWest, vEast);
  h = h * (1 - vRims) + 66.0 * vRims;

  // Allied & Enemy Runways/Airfields -> y = 10.0m
  const afSouthFlat = 1 - smoothstep(0, 175, Math.hypot(Math.max(0, Math.abs(x - 65) - 195), Math.max(0, Math.abs(z - 1760) - 775)));
  const afNorthFlat = 1 - smoothstep(0, 175, Math.hypot(Math.max(0, Math.abs(x - 65) - 195), Math.max(0, Math.abs(z + 2075) - 755)));
  const afFlat = Math.max(afSouthFlat, afNorthFlat);
  h = h * (1 - afFlat) + RUNWAY_BOUNDS.elevation * afFlat;

  // Combined-Arms Zone B (Industrial City) & Zone A (Harbor Town) & Northern Town -> y = 14.0m
  const indFlat = 1 - smoothstep(0, 145, Math.hypot(Math.max(0, Math.abs(x - 140) - 380), Math.max(0, Math.abs(z + 110) - 380)));
  h = h * (1 - indFlat) + 14.0 * indFlat;

  const wTownFlat = 1 - smoothstep(0, 130, Math.hypot(Math.max(0, Math.abs(x + 1050) - 320), Math.max(0, Math.abs(z + 220) - 290)));
  h = h * (1 - wTownFlat) + 14.0 * wTownFlat;

  const nTownFlat = 1 - smoothstep(0, 125, Math.hypot(Math.max(0, Math.abs(x + 710) - 200), Math.max(0, Math.abs(z + 1850) - 265)));
  h = h * (1 - nTownFlat) + 14.0 * nTownFlat;

  // Ground Vehicle Battle Zones & Tank Spawns:
  // Allied South Motor Pool (-380, 1240) -> 14.0m
  const bluePoolFlat = 1 - smoothstep(55, 165, Math.hypot(x + 380, z - 1240));
  h = h * (1 - bluePoolFlat) + GROUND_SPAWN_BASES.blue.elevationM * bluePoolFlat;

  // Enemy North Armored Depot (360, -1520) -> 14.0m
  const redDepotFlat = 1 - smoothstep(55, 165, Math.hypot(x - 360, z + 1520));
  h = h * (1 - redDepotFlat) + GROUND_SPAWN_BASES.red.elevationM * redDepotFlat;

  // Capture Zone C Eastern Valley Crossroads (780, 180) -> 22.0m
  const zoneCFlat = 1 - smoothstep(55, 155, Math.hypot(x - 780, z - 180));
  h = h * (1 - zoneCFlat) + 22.0 * zoneCFlat;

  // Alpine Castle Summit (960, 1780) -> 162m, Observatory (440, 2120) -> 205m, Chalet Saddle (720, 1520) -> 108m
  const csFlat = 1 - smoothstep(45, 130, Math.hypot(x - 960, z - 1780));
  h = h * (1 - csFlat) + 162.0 * csFlat;
  const obFlat = 1 - smoothstep(38, 120, Math.hypot(x - 440, z - 2120));
  h = h * (1 - obFlat) + 205.0 * obFlat;
  const chFlat = 1 - smoothstep(55, 140, Math.hypot(x - 720, z - 1520));
  h = h * (1 - chFlat) + 108.0 * chFlat;

  // Cliffside Lighthouse Summit (1720, -1480) -> y = 28.0m
  const lhDist = Math.hypot(x - 1720, z + 1480);
  if (lhDist < 220) {
    const lhPeak = 1 - smoothstep(42, 135, lhDist);
    h = h * (1 - lhPeak) + 28.0 * lhPeak;
  }

  return h;
}

let cachedTerrainGrid: Float32Array | null = null;

function ensureTerrainGrid(): Float32Array {
  if (cachedTerrainGrid) return cachedTerrainGrid;
  const stride = TERRAIN_SEGS + 1;
  const grid = new Float32Array(stride * stride);
  const half = TERRAIN_SIZE * 0.5;
  const step = TERRAIN_SIZE / TERRAIN_SEGS;
  for (let iz = 0; iz <= TERRAIN_SEGS; iz++) {
    const z = -half + iz * step;
    for (let ix = 0; ix <= TERRAIN_SEGS; ix++) {
      const x = -half + ix * step;
      grid[iz * stride + ix] = getTerrainHeight(x, z);
    }
  }
  cachedTerrainGrid = grid;
  return grid;
}

export function getVisualTerrainHeight(x: number, z: number): number {
  const half = TERRAIN_SIZE * 0.5;
  if (x <= -half || x >= half || z <= -half || z >= half) {
    return getTerrainHeight(x, z);
  }
  const grid = ensureTerrainGrid();
  const stride = TERRAIN_SEGS + 1;
  const step = TERRAIN_SIZE / TERRAIN_SEGS;
  const gx = (x + half) / step;
  const gz = (z + half) / step;
  const ix = Math.max(0, Math.min(TERRAIN_SEGS - 1, Math.floor(gx)));
  const iz = Math.max(0, Math.min(TERRAIN_SEGS - 1, Math.floor(gz)));
  const fx = gx - ix;
  const fz = gz - iz;

  const ha = grid[iz * stride + ix];
  const hb = grid[(iz + 1) * stride + ix];
  const hc = grid[(iz + 1) * stride + (ix + 1)];
  const hd = grid[iz * stride + (ix + 1)];

  if (fx + fz <= 1.0) {
    return ha + fx * (hd - ha) + fz * (hb - ha);
  }
  return hc + (1.0 - fx) * (hb - hc) + (1.0 - fz) * (hd - hc);
}

export function queryTerrainForPhysics(x: number, z: number): { height: number; onRunway: boolean } {
  if (isOnRunway(x, z)) {
    return { height: RUNWAY_SURFACE_Y, onRunway: true };
  }
  if (isOnApron(x, z)) {
    return { height: APRON_SURFACE_Y, onRunway: true };
  }
  return {
    height: Math.max(0, getVisualTerrainHeight(x, z)),
    onRunway: false,
  };
}

/**
 * Ground-vehicle drivable surface query covering Northern Strait bridges, smooth approach ramps,
 * runways, concrete quays, graded tank highways, capture plazas, and terrain hills.
 */
export function queryDrivableSurfaceHeight(x: number, z: number): DrivableSurfaceSample {
  // 1. Bridges across Northern Strait + smooth ramps
  for (const br of BRIDGE_DECKS) {
    if (Math.abs(x - br.cx) <= br.halfW) {
      const dz = Math.abs(z - br.cz);
      if (dz <= br.halfLen) {
        return { height: br.deckY, normal: { x: 0, y: 1, z: 0 }, surface: 'bridge', drivable: true };
      }
      if (dz <= br.halfLen + br.rampLen) {
        const rampT = 1 - (dz - br.halfLen) / br.rampLen;
        const baseY = Math.max(br.approachElevY, getVisualTerrainHeight(x, z));
        const h = baseY + (br.deckY - baseY) * rampT;
        const slopeZ = (br.deckY - baseY) / br.rampLen;
        const nSign = z < br.cz ? -1 : 1;
        const ny = 1 / Math.hypot(slopeZ, 1);
        return {
          height: h,
          normal: { x: 0, y: ny, z: nSign * slopeZ * ny },
          surface: 'bridge',
          drivable: true,
        };
      }
    }
  }

  // 2. Airfield Runways & Aprons
  if (isOnRunway(x, z)) {
    return { height: RUNWAY_SURFACE_Y, normal: { x: 0, y: 1, z: 0 }, surface: 'runway', drivable: true };
  }
  if (isOnApron(x, z)) {
    return { height: APRON_SURFACE_Y, normal: { x: 0, y: 1, z: 0 }, surface: 'runway', drivable: true };
  }

  // 3. Harbor Quays (-1020, -715) and (-710, -1370)
  if ((Math.abs(x + 1020) <= 155 && Math.abs(z + 715) <= 34) || (Math.abs(x + 710) <= 125 && Math.abs(z + 1370) <= 31)) {
    return { height: 6.2, normal: { x: 0, y: 1, z: 0 }, surface: 'asphalt', drivable: true };
  }

  // 4. General Heightfield Terrain & Graded Highways
  const eps = 2.0;
  const h = getVisualTerrainHeight(x, z);
  if (h <= 0.12) {
    return { height: 0, normal: { x: 0, y: 1, z: 0 }, surface: 'water', drivable: false };
  }

  const hL = getVisualTerrainHeight(x - eps, z);
  const hR = getVisualTerrainHeight(x + eps, z);
  const hU = getVisualTerrainHeight(x, z - eps);
  const hD = getVisualTerrainHeight(x, z + eps);
  const nx = hL - hR;
  const ny = 2 * eps;
  const nz = hU - hD;
  const nLen = Math.hypot(nx, ny, nz) || 1;
  const slopeSin = Math.hypot(nx, nz) / nLen;

  const roadInfo = computeTankRoadInfo(x, z);
  const onCapturePlaza = GROUND_CAPTURE_ZONES.some((cz) => Math.hypot(x - cz.x, z - cz.z) <= cz.radiusM);
  const surface =
    onCapturePlaza || (roadInfo.weight > 0.35 && roadInfo.surface === 'asphalt')
      ? 'asphalt'
      : roadInfo.weight > 0.35
        ? 'dirt'
        : 'grass';

  return {
    height: h,
    normal: { x: nx / nLen, y: ny / nLen, z: nz / nLen },
    surface,
    drivable: slopeSin <= 0.62,
  };
}

export function buildIslandTerrainMesh(scene: THREE.Scene): THREE.Mesh {
  const grid = ensureTerrainGrid();
  const geo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, TERRAIN_SEGS, TERRAIN_SEGS);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const col = new THREE.Color();

  const sandCol = new THREE.Color(0xf0d298);
  const grassCol = new THREE.Color(0x58b04b);
  const lushCol = new THREE.Color(0x3b8a3f);
  const forestFloorCol = new THREE.Color(0x2e6f38);
  const rockCol = new THREE.Color(0x8e7c6a);
  const cliffRockCol = new THREE.Color(0x7c7066);
  const snowCol = new THREE.Color(0xf4f7fb);
  const apronCol = new THREE.Color(0x6d8458);
  const industrialPadCol = new THREE.Color(0x8e9296);
  const townPadCol = new THREE.Color(0x9fb08b);
  const asphaltRoadCol = new THREE.Color(0x505862);
  const dirtRoadCol = new THREE.Color(0xcab07e);
  const wheat = new THREE.Color(0xcfb858);
  const meadow = new THREE.Color(0x6ebf4e);
  const soil = new THREE.Color(0x9b794e);
  const blendFarm = new THREE.Color();

  const stride = TERRAIN_SEGS + 1;
  const step = TERRAIN_SIZE / TERRAIN_SEGS;

  for (let iz = 0; iz <= TERRAIN_SEGS; iz++) {
    for (let ix = 0; ix <= TERRAIN_SEGS; ix++) {
      const i = iz * stride + ix;
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = grid[i];
      pos.setY(i, y);

      const hR = grid[iz * stride + Math.min(TERRAIN_SEGS, ix + 1)];
      const hL = grid[iz * stride + Math.max(0, ix - 1)];
      const hD = grid[Math.min(TERRAIN_SEGS, iz + 1) * stride + ix];
      const hU = grid[Math.max(0, iz - 1) * stride + ix];
      const slope = Math.hypot((hR - hL) / (2 * step), (hD - hU) / (2 * step));

      const onAlliedAf = Math.abs(x - 65) < 235 && Math.abs(z - 1760) < 810;
      const onEnemyAf = Math.abs(x - 65) < 235 && Math.abs(z + 2075) < 790;
      const onAirfield = onAlliedAf || onEnemyAf;
      const onIndustrial = Math.abs(x - 140) < 395 && Math.abs(z + 110) < 395;
      const onWTown = Math.abs(x + 1050) < 340 && Math.abs(z + 220) < 310;
      const onNTown = Math.abs(x + 710) < 225 && Math.abs(z + 1850) < 285;
      const onZoneC = Math.hypot(x - 780, z - 180) < 96;
      const onMotorPool = Math.hypot(x + 380, z - 1240) < 105 || Math.hypot(x - 360, z + 1520) < 105;
      const onLighthouseCliff = Math.hypot(x - 1720, z + 1480) < 250;

      if (y < 2.2) {
        col.copy(sandCol);
      } else if (y < 11.5 && onAirfield) {
        col.copy(apronCol);
      } else if ((y < 15.8 && onIndustrial) || onMotorPool) {
        col.copy(industrialPadCol);
      } else if ((y < 15.8 && (onWTown || onNTown)) || onZoneC) {
        col.copy(townPadCol);
      } else if (onLighthouseCliff) {
        col.copy(cliffRockCol).lerp(lushCol, (1 - smoothstep(0.14, 0.34, slope)) * 0.25);
      } else if (y < 64) {
        col.copy(grassCol).lerp(lushCol, smoothstep(4, 58, y));

        if (isAgriculturalZone(x, z) && slope < 0.26) {
          const wave1 = fbm(x * 0.0022 + 1.1, z * 0.0022 + 3.4);
          const wave2 = Math.sin((x * 0.75 + z * 0.65) * 0.0065) * 0.5 + 0.5;
          const farmMix = smoothstep(0.28, 0.72, wave1 * 0.65 + wave2 * 0.35);
          if (wave1 > 0.56) {
            blendFarm.copy(wheat).lerp(soil, smoothstep(0.68, 0.85, wave1) * 0.55);
          } else {
            blendFarm.copy(meadow);
          }
          col.lerp(blendFarm, farmMix * (1 - smoothstep(0.16, 0.26, slope)) * 0.62);
        }

        const forestD = getForestDensity(x, z);
        if (forestD > 0.15) {
          col.lerp(forestFloorCol, clamp01(forestD * 0.85));
        }

        if (slope > 0.28) {
          col.lerp(cliffRockCol, smoothstep(0.28, 0.48, slope));
        }
      } else if (y < 146) {
        col.copy(lushCol).lerp(rockCol, smoothstep(64, 118, y));
      } else {
        col.copy(rockCol).lerp(snowCol, smoothstep(146, 192, y));
      }

      if (!onAirfield && y > 2.6 && y < 78) {
        const roadMask = computeTankRoadMask(x, z);
        if (roadMask > 0.01) {
          const roadInfo = computeTankRoadInfo(x, z);
          const rc = roadInfo.surface === 'asphalt' ? asphaltRoadCol : dirtRoadCol;
          col.lerp(rc, roadMask * 0.88);
        }
      }

      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = createToyMaterial({
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.0,
    rimStrength: 0.12,
    unique: true,
  });

  const baseCompile = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    baseCompile(shader, renderer);
    shader.vertexShader =
      `varying vec3 vTerrWPos;\n` +
      shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>\nvTerrWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );
    shader.fragmentShader =
      `varying vec3 vTerrWPos;\n` +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Multi-scale organic micro-detail (reads crisply both at 500m air altitude and 3m tank height!)
        float m1 = sin(vTerrWPos.x * 0.26) * cos(vTerrWPos.z * 0.26);
        float m2 = sin(vTerrWPos.x * 0.075 + vTerrWPos.z * 0.055) * cos(vTerrWPos.z * 0.08 - vTerrWPos.x * 0.04);
        float grassFleck = clamp(0.5 + 0.32 * m1 + 0.18 * m2, 0.0, 1.0);
        float lowMask = smoothstep(3.2, 8.0, vTerrWPos.y) * (1.0 - smoothstep(46.0, 68.0, vTerrWPos.y));
        float cliffBand = smoothstep(46.0, 66.0, vTerrWPos.y) * (0.5 + 0.5 * sin(vTerrWPos.y * 0.72 + vTerrWPos.x * 0.04));
        diffuseColor.rgb *= mix(1.0, 0.91 + 0.14 * grassFleck, lowMask);
        diffuseColor.rgb *= mix(1.0, 0.88 + 0.18 * cliffBand, smoothstep(44.0, 64.0, vTerrWPos.y));
        `,
      );
  };
  mat.customProgramCacheKey = () => 'toy-toon-terrain-micro-v3';

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  scene.add(mesh);
  return mesh;
}
