import * as THREE from 'three';
import { DrivableSurfaceSample } from '../entities/groundVehicleEntity';
import { createToyMaterial } from '../render/toonPbrMaterial';
import { getSampledRoads, getRoadEdgeWidth } from './roadGraph';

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

export const TERRAIN_SIZE = 14400;
export const TERRAIN_SEGS = 192;

export const RUNWAY_SURFACE_Y = 10.175;
export const APRON_SURFACE_Y = 10.15;

export interface AirfieldSpec {
  readonly id: string;
  readonly cx: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly elevation: number;
  /** Apron rectangle (east of runway when apronMinX > cx, west when apronMaxX < cx) */
  readonly apronMinX: number;
  readonly apronMaxX: number;
  readonly apronMinZ: number;
  readonly apronMaxZ: number;
  readonly team: 'blue' | 'red';
  /** Spawn heading: 0 = facing north (-Z), Math.PI = facing south (+Z) */
  readonly spawnYaw: number;
}

// Four airfields: two Allied (south + west forward), two Enemy (north + east forward)
export const AIRFIELDS: readonly AirfieldSpec[] = [
  { id: 'allied_main', cx: 0, minZ: 2150, maxZ: 3550, elevation: 10.0, apronMinX: 38, apronMaxX: 200, apronMinZ: 2550, apronMaxZ: 3150, team: 'blue', spawnYaw: 0 },
  { id: 'allied_west', cx: -2650, minZ: 1050, maxZ: 2200, elevation: 12.0, apronMinX: -2612, apronMaxX: -2460, apronMinZ: 1380, apronMaxZ: 1870, team: 'blue', spawnYaw: 0 },
  { id: 'enemy_main', cx: 0, minZ: -3650, maxZ: -2300, elevation: 10.0, apronMinX: 38, apronMaxX: 200, apronMinZ: -3275, apronMaxZ: -2675, team: 'red', spawnYaw: Math.PI },
  { id: 'enemy_east', cx: 2550, minZ: -2550, maxZ: -1400, elevation: 12.0, apronMinX: 2360, apronMaxX: 2512, apronMinZ: -2220, apronMaxZ: -1730, team: 'red', spawnYaw: Math.PI },
];

// Backwards-compatible aliases for the two main bases (existing consumers/tests)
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

/**
 * Single source of truth for canonical map landmark coordinates across cityBuilder,
 * townAndHarbor, livingProps, volumetricLighting and automated tests.
 */
export const WORLD_LANDMARKS = {
  downtown: { x: -40, z: -190 },
  grandSpire: { x: -60, z: -180 },
  industrial: { x: 285, z: -225 }, // SE downtown block (x 140..420, z -340..-110) — clear of all avenues
  refinery: { x: 500, z: 60 }, // east of x=420 avenue, west of the railway corridor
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

/**
 * Tank-road segments DERIVED from the road graph (roadGraph.ts) — the single
 * source of truth for every road. Each sampled graph polyline becomes a
 * chain of segments whose elevations follow the visual terrain, so the
 * terrain paint, drivable-surface query and the visible ribbons can never
 * disagree again (the old hand-authored list drifted from the ribbons and
 * put tank roads through houses). Lazily built: sampling needs no terrain.
 */
let tankSegsCache: readonly TankRoadSegment[] | null = null;

let buildingTankSegs = false;

export function getTankRoadSegments(): readonly TankRoadSegment[] {
  if (tankSegsCache) return tankSegsCache;
  // Re-entrancy guard: building the segments samples raw elevations, which
  // must never recurse back into the (not yet built) segment list.
  if (buildingTankSegs) return [];
  buildingTankSegs = true;
  // Elevations use the ANALYTIC height (no road-grading blend): the graded
  // terrain is derived FROM these segments, so sampling the visual height
  // here would be circular. The blend converges to roadElev anyway.
  const segs: TankRoadSegment[] = [];
  for (const road of getSampledRoads()) {
    const half = getRoadEdgeWidth(road.edge) * 0.5 + 3;
    const surface = road.edge.kind === 'dirt' ? 'dirt' : 'asphalt';
    const pts = road.points;
    // Smooth the elevations along the road (moving average, ~150 m window,
    // 2 passes): raw analytic heights carry +-10 m fbm noise between
    // neighbouring samples, which would make the graded corridor and the
    // drivable surface jump around. A roadbed is graded smooth by design.
    const elevs = pts.map(([px, pz]) => rawElevation(px, pz));
    const smooth = (src: number[]): number[] => {
      const R = 12;
      const out = new Array<number>(src.length);
      for (let i = 0; i < src.length; i++) {
        let sum = 0;
        let n = 0;
        for (let k = Math.max(0, i - R); k <= Math.min(src.length - 1, i + R); k++) {
          sum += src[k];
          n++;
        }
        out[i] = sum / n;
      }
      return out;
    };
    const sm = smooth(smooth(elevs)).map((v, i) => {
      // Roads are cut into hillsides, never built on stilts: the graded
      // bed follows the LOWEST nearby ground (window min blended 50/50
      // with the smoothed profile so it still climbs real mountains).
      let mn = Infinity;
      for (let k = Math.max(0, i - 25); k <= Math.min(elevs.length - 1, i + 25); k++) {
        if (elevs[k] < mn) mn = elevs[k];
      }
      return v * 0.35 + mn * 0.65;
    });
    // Thin to ~18 m spacing (every 3rd sample): the weight falloff spans
    // ~25 m, so this stays smooth while keeping segment counts sane.
    for (let i = 0; i < pts.length - 1; i += 3) {
      const j = Math.min(pts.length - 1, i + 3);
      const [ax, az] = pts[i];
      const [bx, bz] = pts[j];
      segs.push({ ax, az, ay: sm[i], bx, bz, by: sm[j], halfWidth: half, surface });
    }
  }
  buildingTankSegs = false;
  tankSegsCache = segs;
  return segs;
}

/**
 * Terrain elevation WITHOUT the tank-road grading blend (everything in
 * getTerrainHeight up to the grading step). Used to derive segment
 * elevations — the graded terrain then blends toward them, exactly like
 * the old hand-authored segments behaved.
 */
function rawElevation(x: number, z: number): number {
  const distSouth = Math.hypot((x + 350) * 0.62, (z - 1500) * 0.66);
  const southMask = 1 - smoothstep(1750, 2750, distSouth);
  const distNorth = Math.hypot((x - 400) * 0.66, (z + 2625) * 0.78);
  const northMask = (1 - smoothstep(1450, 2200, distNorth)) * 0.98;
  const distLight = Math.hypot((x - 3180) * 1.1, (z + 1720) * 1.1);
  const lightMask = (1 - smoothstep(180, 420, distLight)) * 0.98;
  const neckDist = Math.hypot((x - 2850) * 0.7, (z + 1650) * 1.1);
  const neckMask = (1 - smoothstep(220, 460, neckDist)) * 0.62;
  const distEast = Math.hypot((x - 1850) * 0.8, (z - 120) * 0.6);
  const eastMask = (1 - smoothstep(750, 1450, distEast)) * 0.95;
  const distWest = Math.hypot((x + 2300) * 0.74, (z - 500) * 0.54);
  const westMask = (1 - smoothstep(850, 1600, distWest)) * 0.96;
  const baseHeight = Math.max(southMask, northMask, lightMask, neckMask, eastMask, westMask);
  if (baseHeight <= 0.01) return -5.5;
  const n = fbm(x * 0.0012 + 3.1, z * 0.0012 + 7.4);
  const rollHills =
    (fbm(x * 0.0028 + 5.2, z * 0.0028 + 1.9) - 0.45) * 16.0 +
    (fbm(x * 0.0072 + 8.4, z * 0.0072 + 3.1) - 0.5) * 5.5;
  let h =
    -4.2 +
    baseHeight * 26.0 +
    (n - 0.35) * 32.0 * smoothstep(0.25, 0.85, baseHeight) +
    rollHills * smoothstep(0.35, 0.9, baseHeight);
  h += (1 - smoothstep(150, 800, Math.hypot((x + 2300) * 0.85, (z - 1500) * 0.80))) * 108.0;
  h += (1 - smoothstep(70, 640, Math.hypot(x - 1480, z - 2380))) * 144.0;
  h += (1 - smoothstep(75, 700, Math.hypot(x - 920, z - 2860))) * 188.0;
  h += (1 - smoothstep(80, 660, Math.hypot(x - 1950, z - 2300))) * 178.0;
  h += (1 - smoothstep(110, 640, Math.hypot(x + 1750, z + 2450))) * 88.0;
  const canyonWestWall = 1 - smoothstep(85, 500, Math.hypot((x - 1480) * 1.15, (z - 140) * 0.58));
  const canyonEastWall = 1 - smoothstep(85, 500, Math.hypot((x - 1820) * 1.15, (z - 140) * 0.58));
  h += Math.max(canyonWestWall, canyonEastWall) * 92.0;
  const chanX = Math.abs(x - 1650);
  const chanZ = (1 - smoothstep(235, 300, z)) * smoothstep(-920, -640, z);
  const channelCarve = (1 - smoothstep(80, 180, chanX)) * chanZ;
  h = h * (1 - channelCarve) + -6.0 * channelCarve;
  const resDx = Math.max(0, Math.abs(x - 1650) - 135);
  const resDz = Math.max(0, Math.abs(z - 580) - 275);
  const resBed = 1 - smoothstep(0, 95, Math.hypot(resDx, resDz));
  h = h * (1 - resBed) + 30.0 * resBed;
  const straitSpanX = 1 - smoothstep(2600, 3400, Math.abs(x - 200));
  const straitCarve = (1 - smoothstep(115, 185, Math.abs(z + 1080))) * straitSpanX;
  h = h * (1 - straitCarve) + -6.0 * straitCarve;
  const bayCarve = 1 - smoothstep(180, 380, Math.hypot((x + 1020) * 0.65, z + 880));
  h = h * (1 - bayCarve) + -6.0 * bayCarve;
  const carrierBay = 1 - smoothstep(260, 540, Math.hypot(x + 2450, z + 1120));
  h = h * (1 - carrierBay) + -6.0 * carrierBay;
  // Flat-zone stamps (same as the tail of getTerrainHeight): segment
  // elevations must inherit the graded city/base benches (14/16/22 m),
  // otherwise roads through stamped areas float ~9 m above the ground.
  const indFlat = 1 - smoothstep(0, 160, Math.hypot(Math.max(0, Math.abs(x + 20) - 580), Math.max(0, Math.abs(z + 180) - 580)));
  h = h * (1 - indFlat) + 14.0 * indFlat;
  const wTownFlat = 1 - smoothstep(0, 150, Math.hypot(Math.max(0, Math.abs(x + 1050) - 430), Math.max(0, Math.abs(z + 220) - 390)));
  h = h * (1 - wTownFlat) + 14.0 * wTownFlat;
  const nTownFlat = 1 - smoothstep(0, 140, Math.hypot(Math.max(0, Math.abs(x + 710) - 280), Math.max(0, Math.abs(z + 1850) - 340)));
  h = h * (1 - nTownFlat) + 14.0 * nTownFlat;
  const subFlat = 1 - smoothstep(40, 180, Math.hypot(x + 180, z - 1180));
  h = h * (1 - subFlat) + 16.0 * subFlat;
  const bluePoolFlat = 1 - smoothstep(55, 165, Math.hypot(x + 520, z - 1480));
  h = h * (1 - bluePoolFlat) + GROUND_SPAWN_BASES.blue.elevationM * bluePoolFlat;
  const redDepotFlat = 1 - smoothstep(55, 165, Math.hypot(x - 460, z + 1620));
  h = h * (1 - redDepotFlat) + GROUND_SPAWN_BASES.red.elevationM * redDepotFlat;
  const zoneCFlat = 1 - smoothstep(55, 155, Math.hypot(x - 1120, z - 260));
  h = h * (1 - zoneCFlat) + 22.0 * zoneCFlat;
  return h;
}

// NOTE: intentionally NOT a module-level const initialized eagerly —
// getTankRoadSegments() samples terrain heights, so it must run lazily
// after the terrain grid exists (TDZ otherwise). Use the getter.
export function getTankRoadSegmentsLazy(): readonly TankRoadSegment[] {
  return getTankRoadSegments();
}

export function getAirfieldAt(x: number, z: number): AirfieldSpec | null {
  for (const af of AIRFIELDS) {
    if (x >= af.cx - 28 && x <= af.cx + 28 && z >= af.minZ && z <= af.maxZ) return af;
  }
  return null;
}

export function isOnAlliedRunway(x: number, z: number): boolean {
  return AIRFIELDS.some(
    (af) => af.team === 'blue' && x >= af.cx - 28 && x <= af.cx + 28 && z >= af.minZ && z <= af.maxZ,
  );
}

export function isOnEnemyRunway(x: number, z: number): boolean {
  return AIRFIELDS.some(
    (af) => af.team === 'red' && x >= af.cx - 28 && x <= af.cx + 28 && z >= af.minZ && z <= af.maxZ,
  );
}

export function isOnRunway(x: number, z: number): boolean {
  return getAirfieldAt(x, z) !== null;
}

export function isOnApron(x: number, z: number): boolean {
  return AIRFIELDS.some(
    (af) => x >= af.apronMinX && x <= af.apronMaxX && z >= af.apronMinZ && z <= af.apronMaxZ,
  );
}

export function isOnAlliedApron(x: number, z: number): boolean {
  return AIRFIELDS.some(
    (af) =>
      af.team === 'blue' && x >= af.apronMinX && x <= af.apronMaxX && z >= af.apronMinZ && z <= af.apronMaxZ,
  );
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

// Spatial hash over tank segments (cell 64 m): the derived graph produces
// thousands of segments, and this query runs per terrain vertex — a linear
// scan would be 100x slower than the old hand-authored list.
let tankSegGrid: Map<string, TankRoadSegment[]> | null = null;
const TANK_CELL = 64;

function getTankSegGrid(): Map<string, TankRoadSegment[]> {
  if (tankSegGrid) return tankSegGrid;
  tankSegGrid = new Map();
  for (const seg of getTankRoadSegments()) {
    const minCx = Math.floor(Math.min(seg.ax, seg.bx) / TANK_CELL);
    const maxCx = Math.floor(Math.max(seg.ax, seg.bx) / TANK_CELL);
    const minCz = Math.floor(Math.min(seg.az, seg.bz) / TANK_CELL);
    const maxCz = Math.floor(Math.max(seg.az, seg.bz) / TANK_CELL);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const key = `${cx},${cz}`;
        let arr = tankSegGrid.get(key);
        if (!arr) {
          arr = [];
          tankSegGrid.set(key, arr);
        }
        arr.push(seg);
      }
    }
  }
  return tankSegGrid;
}

function forEachNearbyTankSeg(x: number, z: number, reach: number, fn: (seg: TankRoadSegment) => void): void {
  const grid = getTankSegGrid();
  const minCx = Math.floor((x - reach) / TANK_CELL);
  const maxCx = Math.floor((x + reach) / TANK_CELL);
  const minCz = Math.floor((z - reach) / TANK_CELL);
  const maxCz = Math.floor((z + reach) / TANK_CELL);
  const seen = new Set<TankRoadSegment>();
  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cz = minCz; cz <= maxCz; cz++) {
      const arr = grid.get(`${cx},${cz}`);
      if (!arr) continue;
      for (const seg of arr) {
        if (seen.has(seg)) continue;
        seen.add(seg);
        fn(seg);
      }
    }
  }
}

export function computeTankRoadInfo(
  x: number,
  z: number,
): { weight: number; roadElev: number; surface: 'asphalt' | 'dirt' } {
  let bestWeight = 0;
  let bestElev = 14.0;
  let bestSurface: 'asphalt' | 'dirt' = 'dirt';

  forEachNearbyTankSeg(x, z, 40, (seg) => {
    const { dist, t } = projectToSegment(x, z, seg.ax, seg.az, seg.bx, seg.bz);
    const w = 1 - smoothstep(seg.halfWidth * 0.55, seg.halfWidth * 1.9, dist);
    if (w > bestWeight) {
      bestWeight = w;
      bestElev = seg.ay + (seg.by - seg.ay) * t;
      bestSurface = seg.surface;
    }
  });
  return { weight: bestWeight, roadElev: bestElev, surface: bestSurface };
}

export function computeTankRoadMask(x: number, z: number): number {
  let maxMask = 0;
  forEachNearbyTankSeg(x, z, 40, (seg) => {
    const { dist } = projectToSegment(x, z, seg.ax, seg.az, seg.bx, seg.bz);
    const m = 1 - smoothstep(seg.halfWidth * 0.45, seg.halfWidth * 1.15, dist);
    if (m > maxMask) maxMask = m;
  });
  return maxMask;
}

/**
 * Cohesive forest zone density (0..1), automatically clearing tank roads, bases & capture plazas.
 */
export function getForestDensity(x: number, z: number): number {
  const zones: Array<{ cx: number; cz: number; sx: number; sz: number; strength: number }> = [
    { cx: -1500, cz: 900, sx: 620, sz: 480, strength: 1.0 },
    { cx: 1100, cz: 1900, sx: 640, sz: 420, strength: 1.0 },
    { cx: 1500, cz: 420, sx: 380, sz: 760, strength: 0.92 },
    { cx: -700, cz: -600, sx: 260, sz: 280, strength: 0.72 },
    { cx: -1750, cz: -2450, sx: 580, sz: 680, strength: 1.0 },
    { cx: -1100, cz: -3450, sx: 650, sz: 540, strength: 0.92 },
    { cx: 950, cz: -3300, sx: 580, sz: 520, strength: 0.95 },
    { cx: 1850, cz: -2850, sx: 540, sz: 480, strength: 0.88 },
    { cx: -3050, cz: -350, sx: 580, sz: 620, strength: 0.92 },
    { cx: -3050, cz: 2600, sx: 640, sz: 620, strength: 0.90 },
    { cx: -1150, cz: 3150, sx: 780, sz: 620, strength: 0.92 },
    { cx: 2850, cz: 900, sx: 640, sz: 680, strength: 0.92 },
    { cx: 2600, cz: 2300, sx: 640, sz: 580, strength: 0.88 },
    { cx: 2700, cz: -100, sx: 540, sz: 540, strength: 0.85 },
    { cx: -1850, cz: -1750, sx: 560, sz: 520, strength: 0.86 },
    { cx: -3050, cz: 950, sx: 520, sz: 640, strength: 0.86 },
    { cx: 1750, cz: 1750, sx: 560, sz: 520, strength: 0.86 },
  ];

  let d = 0;
  for (const zn of zones) {
    const radial = Math.hypot((x - zn.cx) / zn.sx, (z - zn.cz) / zn.sz);
    const patch = (1 - smoothstep(0.45, 1.05, radial)) * zn.strength;
    if (patch > d) d = patch;
  }

  for (const af of AIRFIELDS) {
    const cz = (af.minZ + af.maxZ) / 2;
    if (Math.abs(x - af.cx) < 320 && Math.abs(z - cz) < (af.maxZ - af.minZ) / 2 + 220) return 0;
    if (Math.abs(x - (af.apronMinX + af.apronMaxX) / 2) < 240 && Math.abs(z - (af.apronMinZ + af.apronMaxZ) / 2) < 420) return 0;
  }
  if (Math.abs(x + 40) < 700 && Math.abs(z + 160) < 640) return 0; // Downtown + Industrial
  if (Math.abs(x + 1050) < 470 && Math.abs(z + 220) < 430) return 0; // Harbor metropolis
  if (Math.abs(x + 710) < 330 && Math.abs(z + 1850) < 380) return 0; // Northern city
  if (Math.hypot(x + 180, z - 1180) < 330) return 0; // South suburbs / hamlet
  if (Math.hypot(x - 1120, z - 260) < 200) return 0; // Zone C crossroads clearing
  if (Math.hypot(x + 520, z - 1480) < 170) return 0; // Blue tank spawn clearing
  if (Math.hypot(x - 460, z + 1620) < 170) return 0; // Red tank spawn clearing
  if (computeTankRoadMask(x, z) > 0.15) return 0;

  return d * (0.65 + 0.35 * fbm(x * 0.004 + 2.1, z * 0.004 + 5.7));
}

export function isAgriculturalZone(x: number, z: number): boolean {
  const swFarm = x >= -2400 && x <= -700 && z >= 700 && z <= 2100;
  const neFarm = x >= 800 && x <= 2100 && z >= -2900 && z <= -1900;
  const seFarm = x >= 900 && x <= 2300 && z >= 500 && z <= 1500;
  const nwFarm = x >= -1600 && x <= -600 && z >= -3100 && z <= -2150;
  const sFarm = x >= -1550 && x <= -450 && z >= 2250 && z <= 3450;
  return swFarm || neFarm || seFarm || nwFarm || sFarm;
}

/**
 * Deterministic 14.4km x 14.4km Twin-Frontline Combined-Arms Archipelago heightfield
 * shared identically across flight physics, ground-vehicle roads, buildings, bridges & mesh.
 * Layout: South Mainland (downtown/suburbs/rural) | Strait z=-1080 | North Mainland (city/farms).
 */
export function getTerrainHeight(x: number, z: number): number {
  // South Mainland: broad ellipse x -3300..2600, z -900..3900
  const distSouth = Math.hypot((x + 350) * 0.62, (z - 1500) * 0.66);
  const southMask = 1 - smoothstep(1750, 2750, distSouth);

  // North Mainland: x -2400..3200, z -4000..-1250
  const distNorth = Math.hypot((x - 400) * 0.66, (z + 2625) * 0.78);
  const northMask = (1 - smoothstep(1450, 2200, distNorth)) * 0.98;

  // Lighthouse islet (3180,-1720) + neck
  const distLight = Math.hypot((x - 3180) * 1.1, (z + 1720) * 1.1);
  const lightMask = (1 - smoothstep(180, 420, distLight)) * 0.98;
  const neckDist = Math.hypot((x - 2850) * 0.7, (z + 1650) * 1.1);
  const neckMask = (1 - smoothstep(220, 460, neckDist)) * 0.62;

  // Eastern Canyon plateau
  const distEast = Math.hypot((x - 1850) * 0.8, (z - 120) * 0.6);
  const eastMask = (1 - smoothstep(750, 1450, distEast)) * 0.95;

  // Western highlands / Allied Bravo plateau
  const distWest = Math.hypot((x + 2300) * 0.74, (z - 500) * 0.54);
  const westMask = (1 - smoothstep(850, 1600, distWest)) * 0.96;

  const baseHeight = Math.max(southMask, northMask, lightMask, neckMask, eastMask, westMask);
  if (baseHeight <= 0.01) return -5.5;

  const n = fbm(x * 0.0012 + 3.1, z * 0.0012 + 7.4);
  const rollHills =
    (fbm(x * 0.0028 + 5.2, z * 0.0028 + 1.9) - 0.45) * 16.0 +
    (fbm(x * 0.0072 + 8.4, z * 0.0072 + 3.1) - 0.5) * 5.5;
  let h =
    -4.2 +
    baseHeight * 26.0 +
    (n - 0.35) * 32.0 * smoothstep(0.25, 0.85, baseHeight) +
    rollHills * smoothstep(0.35, 0.9, baseHeight);

  // Western Windmill Highlands (-2300, 1500)
  h += (1 - smoothstep(150, 800, Math.hypot((x + 2300) * 0.85, (z - 1500) * 0.80))) * 108.0;

  // Southeast Alpine Mountains: Castle (1480, 2380), Observatory (920, 2860), Chalet Saddle (1020, 1780)
  h += (1 - smoothstep(70, 640, Math.hypot(x - 1480, z - 2380))) * 144.0;
  h += (1 - smoothstep(75, 700, Math.hypot(x - 920, z - 2860))) * 188.0;
  h += (1 - smoothstep(80, 660, Math.hypot(x - 1950, z - 2300))) * 178.0;

  // Northwest Enemy Forest Ridge (-1750, -2450)
  h += (1 - smoothstep(110, 640, Math.hypot(x + 1750, z + 2450))) * 88.0;

  // Eastern Canyon Twin Walls & Reservoir Basin (channel x=1650)
  const canyonWestWall = 1 - smoothstep(85, 500, Math.hypot((x - 1480) * 1.15, (z - 140) * 0.58));
  const canyonEastWall = 1 - smoothstep(85, 500, Math.hypot((x - 1820) * 1.15, (z - 140) * 0.58));
  h += Math.max(canyonWestWall, canyonEastWall) * 92.0;

  const chanX = Math.abs(x - 1650);
  const chanZ = (1 - smoothstep(235, 300, z)) * smoothstep(-920, -640, z);
  const channelCarve = (1 - smoothstep(80, 180, chanX)) * chanZ;
  h = h * (1 - channelCarve) + -6.0 * channelCarve;

  const resDx = Math.max(0, Math.abs(x - 1650) - 135);
  const resDz = Math.max(0, Math.abs(z - 580) - 275);
  const resBed = 1 - smoothstep(0, 95, Math.hypot(resDx, resDz));
  h = h * (1 - resBed) + 30.0 * resBed;

  // Northern Strait (z = -1080): spans the full gap between both mainlands
  const straitSpanX = 1 - smoothstep(2600, 3400, Math.abs(x - 200));
  const straitCarve = (1 - smoothstep(115, 185, Math.abs(z + 1080))) * straitSpanX;
  h = h * (1 - straitCarve) + -6.0 * straitCarve;

  // Harbor Cove & Offshore Carrier Bay (wider soft curve prevents spiky shoreline triangles)
  const bayCarve = 1 - smoothstep(180, 380, Math.hypot((x + 1020) * 0.65, z + 880));
  h = h * (1 - bayCarve) + -6.0 * bayCarve;
  const carrierBay = 1 - smoothstep(260, 540, Math.hypot(x + 2450, z + 1120));
  h = h * (1 - carrierBay) + -6.0 * carrierBay;

  // Smoothly grade connected Tank Road Corridors BEFORE crisp plaza & bridge anchor stamps
  if (h > -2.5 && straitCarve < 0.5) {
    const roadInfo = computeTankRoadInfo(x, z);
    if (roadInfo.weight > 0.01) {
      h = h * (1 - roadInfo.weight * 0.88) + roadInfo.roadElev * (roadInfo.weight * 0.88);
    }
  }

  // Bridge Anchors at Strait (-240 / 460 / -1120, -885/-1275) -> y = 12.0m
  let bridgeAnchors = 0;
  for (const br of BRIDGE_DECKS) {
    const bS = 1 - smoothstep(45, 110, Math.hypot(x - br.cx, z + 885));
    const bN = 1 - smoothstep(45, 110, Math.hypot(x - br.cx, z + 1275));
    bridgeAnchors = Math.max(bridgeAnchors, bS, bN);
  }
  h = h * (1 - bridgeAnchors) + 12.0 * bridgeAnchors;

  // Western Harbor Quay (-890, -710) & Northern Quay (-710, -1370)
  const wQuay = 1 - smoothstep(0, 42, Math.hypot(Math.max(0, Math.abs(x + 890) - 165), Math.max(0, Math.abs(z + 710) - 24)));
  const nQuay = 1 - smoothstep(0, 42, Math.hypot(Math.max(0, Math.abs(x + 710) - 120), Math.max(0, Math.abs(z + 1370) - 24)));
  const qFlat = Math.max(wQuay, nQuay);
  h = h * (1 - qFlat) + 3.6 * qFlat;

  // Eastern Canyon Stone Viaduct rims (1480, -180) and (1820, -180) at y = 66.0m
  const vWest = 1 - smoothstep(48, 125, Math.hypot(x - 1480, z + 180));
  const vEast = 1 - smoothstep(48, 125, Math.hypot(x - 1820, z + 180));
  const vRims = Math.max(vWest, vEast);
  h = h * (1 - vRims) + 66.0 * vRims;

  // All four airfields -> per-airfield elevation (runway + apron + margin)
  for (const af of AIRFIELDS) {
    const cz = (af.minZ + af.maxZ) / 2;
    const halfLen = (af.maxZ - af.minZ) / 2;
    const apCx = (af.apronMinX + af.apronMaxX) / 2;
    const apCz = (af.apronMinZ + af.apronMaxZ) / 2;
    const apHx = (af.apronMaxX - af.apronMinX) / 2;
    const apHz = (af.apronMaxZ - af.apronMinZ) / 2;
    const dRun = Math.hypot(Math.max(0, Math.abs(x - af.cx) - 210), Math.max(0, Math.abs(z - cz) - halfLen));
    const dApr = Math.hypot(Math.max(0, Math.abs(x - apCx) - apHx), Math.max(0, Math.abs(z - apCz) - apHz));
    const afFlat = 1 - smoothstep(0, 175, Math.min(dRun, dApr));
    h = h * (1 - afFlat) + af.elevation * afFlat;
  }

  // Downtown + Industrial core flat -> 14.0m (covers full -580..520 x -760..400 footprint)
  const indFlat = 1 - smoothstep(0, 160, Math.hypot(Math.max(0, Math.abs(x + 20) - 580), Math.max(0, Math.abs(z + 180) - 580)));
  h = h * (1 - indFlat) + 14.0 * indFlat;

  // Harbor Metropolis -> 14.0m
  const wTownFlat = 1 - smoothstep(0, 150, Math.hypot(Math.max(0, Math.abs(x + 1050) - 430), Math.max(0, Math.abs(z + 220) - 390)));
  h = h * (1 - wTownFlat) + 14.0 * wTownFlat;

  // City Football Stadium pad (-740,240): fully flat bench wider than the stadium
  // footprint so the pitch never sinks into the harbor-town falloff slope.
  const stadFlat = 1 - smoothstep(70, 150, Math.hypot(x + 740, z - 240));
  h = h * (1 - stadFlat) + 14.0 * stadFlat;

  // Northern City -> 14.0m
  const nTownFlat = 1 - smoothstep(0, 140, Math.hypot(Math.max(0, Math.abs(x + 710) - 280), Math.max(0, Math.abs(z + 1850) - 340)));
  h = h * (1 - nTownFlat) + 14.0 * nTownFlat;

  // South Suburbs / Hamlet (-180,1180) gentle bench -> 16.0m
  const subFlat = 1 - smoothstep(40, 180, Math.hypot(x + 180, z - 1180));
  h = h * (1 - subFlat) + 16.0 * subFlat;

  // Ground Vehicle Battle Zones & Tank Spawns:
  // Allied South Motor Pool (-520, 1480) -> 14.0m
  const bluePoolFlat = 1 - smoothstep(55, 165, Math.hypot(x + 520, z - 1480));
  h = h * (1 - bluePoolFlat) + GROUND_SPAWN_BASES.blue.elevationM * bluePoolFlat;

  // Enemy North Armored Depot (460, -1620) -> 14.0m
  const redDepotFlat = 1 - smoothstep(55, 165, Math.hypot(x - 460, z + 1620));
  h = h * (1 - redDepotFlat) + GROUND_SPAWN_BASES.red.elevationM * redDepotFlat;

  // Capture Zone C Eastern Valley Crossroads (1120, 260) -> 22.0m
  const zoneCFlat = 1 - smoothstep(55, 155, Math.hypot(x - 1120, z - 260));
  h = h * (1 - zoneCFlat) + 22.0 * zoneCFlat;

  // Alpine Castle Summit (1480, 2380) -> 162m, Observatory (920, 2860) -> 205m, Chalet Saddle (1020, 1780) -> 108m
  const csFlat = 1 - smoothstep(45, 130, Math.hypot(x - 1480, z - 2380));
  h = h * (1 - csFlat) + 162.0 * csFlat;
  const obFlat = 1 - smoothstep(38, 120, Math.hypot(x - 920, z - 2860));
  h = h * (1 - obFlat) + 205.0 * obFlat;
  const chFlat = 1 - smoothstep(55, 140, Math.hypot(x - 1020, z - 1780));
  h = h * (1 - chFlat) + 108.0 * chFlat;

  // Cliffside Lighthouse Summit (3180, -1720) -> y = 28.0m
  const lhDist = Math.hypot(x - 3180, z + 1720);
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
  const af = getAirfieldAt(x, z);
  if (af) {
    return { height: af.elevation + 0.175, onRunway: true };
  }
  for (const a of AIRFIELDS) {
    if (x >= a.apronMinX && x <= a.apronMaxX && z >= a.apronMinZ && z <= a.apronMaxZ) {
      return { height: a.elevation + 0.15, onRunway: true };
    }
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

  // 2. Airfield Runways & Aprons (per-airfield elevation)
  const afHere = getAirfieldAt(x, z);
  if (afHere) {
    return { height: afHere.elevation + 0.175, normal: { x: 0, y: 1, z: 0 }, surface: 'runway', drivable: true };
  }
  for (const a of AIRFIELDS) {
    if (x >= a.apronMinX && x <= a.apronMaxX && z >= a.apronMinZ && z <= a.apronMaxZ) {
      return { height: a.elevation + 0.15, normal: { x: 0, y: 1, z: 0 }, surface: 'runway', drivable: true };
    }
  }

  // 3. Harbor Quays (-1020, -715) and (-710, -1370)
  if ((Math.abs(x + 1020) <= 155 && Math.abs(z + 715) <= 34) || (Math.abs(x + 710) <= 125 && Math.abs(z + 1370) <= 31)) {
    return { height: 6.2, normal: { x: 0, y: 1, z: 0 }, surface: 'asphalt', drivable: true };
  }

  // 3b. Capture plazas are stamped flat at elevationM — return it directly
  //     (the road blend must not lift vehicles above the plaza datum).
  for (const cz of GROUND_CAPTURE_ZONES) {
    if (Math.hypot(x - cz.x, z - cz.z) <= cz.radiusM) {
      return { height: cz.elevationM, normal: { x: 0, y: 1, z: 0 }, surface: 'asphalt', drivable: true };
    }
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

  // On the graded corridor the vehicle rides the same crown the ribbon
  // mesh draws (maxY+0.55+lift), so cars sit ON the road instead of
  // clipping through it on cross-slopes.
  const onRoad = roadInfo.weight > 0.35;
  return {
    height: onRoad ? h * (1 - roadInfo.weight) + (roadInfo.roadElev + 0.15) * roadInfo.weight : h,
    normal: { x: nx / nLen, y: ny / nLen, z: nz / nLen },
    surface,
    drivable: onRoad ? true : slopeSin <= 0.62,
  };
}

export function buildIslandTerrainMesh(scene: THREE.Scene): THREE.Mesh {
  const grid = ensureTerrainGrid();
  const geo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, TERRAIN_SEGS, TERRAIN_SEGS);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const col = new THREE.Color();

  const downtownCol = new THREE.Color(0x7e8894);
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

      let onAirfield = false;
      for (const af of AIRFIELDS) {
        const cz = (af.minZ + af.maxZ) / 2;
        const halfLen = (af.maxZ - af.minZ) / 2;
        if (Math.abs(x - af.cx) < 235 && Math.abs(z - cz) < halfLen + 40) onAirfield = true;
        if (x >= af.apronMinX - 20 && x <= af.apronMaxX + 20 && z >= af.apronMinZ - 20 && z <= af.apronMaxZ + 20) onAirfield = true;
      }

      // Organic noise-warped city & industrial ground footprints (zero hard rectangular stamps!)
      const warpX = (fbm(x * 0.004 + 1.3, z * 0.004 + 4.7) - 0.5) * 145;
      const warpZ = (fbm(x * 0.004 + 6.9, z * 0.004 + 2.1) - 0.5) * 145;
      const indDist = Math.hypot((x + warpX * 0.7 - 165) / 560, (z + warpZ * 0.7 + 95) / 540);
      const wTownDist = Math.hypot((x + warpX - -1050) / 480, (z + warpZ - -235) / 440);
      const nTownDist = Math.hypot((x + warpX * 0.85 - -710) / 340, (z + warpZ * 0.85 - -1835) / 375);
      const onIndustrialBlend = 1 - smoothstep(0.68, 1.05, indDist);
      const onWTownBlend = 1 - smoothstep(0.65, 1.08, wTownDist);
      const onNTownBlend = 1 - smoothstep(0.65, 1.06, nTownDist);
      const onTownBlend = Math.max(onWTownBlend, onNTownBlend);
      const onZoneC = Math.hypot(x - 1120, z - 260) < 110;
      const onMotorPool = Math.hypot(x + 520, z - 1480) < 105 || Math.hypot(x - 460, z + 1620) < 105;
      const onLighthouseCliff = Math.hypot(x - 3180, z + 1720) < 320;

      if (y < 11.5 && onAirfield) {
        col.copy(apronCol);
      } else if (onLighthouseCliff) {
        col.copy(cliffRockCol).lerp(lushCol, (1 - smoothstep(0.14, 0.34, slope)) * 0.25);
      } else if (y < 64) {
        col.copy(grassCol).lerp(lushCol, smoothstep(4, 58, y));

        if (isAgriculturalZone(x, z) && slope < 0.26) {
          // Crisp patchwork agricultural plots oriented along rotated farm axes
          const u = x * 0.8 + z * 0.6;
          const v = -x * 0.6 + z * 0.8;
          const cellCol = hash2(Math.floor(u / 170), Math.floor(v / 140));
          const rowStripe = 0.5 + 0.5 * Math.sin(u * 0.085 + cellCol * 4.0);
          if (cellCol > 0.62) {
            blendFarm.copy(wheat).lerp(soil, rowStripe * 0.22);
          } else if (cellCol > 0.32) {
            blendFarm.copy(meadow).lerp(wheat, rowStripe * 0.3);
          } else {
            blendFarm.copy(soil).lerp(lushCol, 0.25 + rowStripe * 0.25);
          }
          col.lerp(blendFarm, (1 - smoothstep(0.16, 0.26, slope)) * 0.78);
        }

        const forestD = getForestDensity(x, z);
        if (forestD > 0.15) {
          col.lerp(forestFloorCol, clamp01(forestD * 0.85));
        }

        // Downtown core reads as slate urban ground; industrial yards stay concrete-grey
        const dtDist = Math.hypot((x + warpX * 0.5 - -40) / 620, (z + warpZ * 0.5 + 160) / 600);
        const onDowntownBlend = 1 - smoothstep(0.62, 1.02, dtDist);
        if (y < 30 && onDowntownBlend > 0.01) {
          col.lerp(downtownCol, onDowntownBlend * 0.8);
        }
        // Smoothly blend lush parklands into warm urban cobble/industrial yards (never rigid squares!)
        if (y < 28 && (onIndustrialBlend > 0.01 || onMotorPool)) {
          col.lerp(industrialPadCol, onMotorPool ? 0.9 : onIndustrialBlend * 0.72);
        }
        if (y < 32 && (onTownBlend > 0.01 || onZoneC)) {
          col.lerp(townPadCol, onZoneC ? 0.78 : onTownBlend * 0.66);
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
      `varying vec3 vTerrWPos;\nvarying vec3 vTerrNormal;\n` +
      shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vTerrWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTerrNormal = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader =
      `varying vec3 vTerrWPos;\nvarying vec3 vTerrNormal;
      float tHash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float tNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(tHash(i), tHash(i + vec2(1.0, 0.0)), u.x),
          mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }
      float tFbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 3; i++) {
          v += a * tNoise(p);
          p *= 2.07;
          a *= 0.5;
        }
        return v;
      }
      float farmBox(vec2 p, vec2 c, vec2 h) {
        vec2 d = abs(p - c) - h;
        return max(d.x, d.y);
      }\n` +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 wp = vTerrWPos.xz;
        float nFine = tFbm(wp * 0.055);
        float nMed = tFbm(wp * 0.011 + vec2(4.2, 1.7));
        float nDx = tNoise((wp + vec2(3.5, 0.0)) * 0.08) - tNoise((wp - vec2(3.5, 0.0)) * 0.08);
        float nDz = tNoise((wp + vec2(0.0, 3.5)) * 0.08) - tNoise((wp - vec2(0.0, 3.5)) * 0.08);
        float bump = dot(normalize(vec3(-nDx * 1.4, 1.0, -nDz * 1.4)), normalize(vec3(0.55, 0.78, 0.35)));
        float upSlope = clamp(vTerrNormal.y, 0.0, 1.0);
        float lowGrass = smoothstep(3.6, 7.5, vTerrWPos.y) * (1.0 - smoothstep(46.0, 70.0, vTerrWPos.y));
        float isNaturalGreen = step(0.025, diffuseColor.g - diffuseColor.b);

        // Organic noise-warped agricultural patchwork fields (zero rectangular GIS box edges!)
        float dFarm = min(
          min(farmBox(wp, vec2(-1550.0, 1400.0), vec2(850.0, 700.0)),
              farmBox(wp, vec2(1450.0, -2400.0), vec2(650.0, 500.0))),
          min(farmBox(wp, vec2(1600.0, 1000.0), vec2(700.0, 500.0)),
              min(farmBox(wp, vec2(-1100.0, -2625.0), vec2(520.0, 480.0)),
                  farmBox(wp, vec2(-1000.0, 2850.0), vec2(560.0, 600.0))))
        );
        float farmMask = (1.0 - smoothstep(-90.0, 110.0, dFarm + (nMed - 0.5) * 190.0)) *
                         smoothstep(0.88, 0.96, upSlope) *
                         smoothstep(4.0, 7.0, vTerrWPos.y) *
                         (1.0 - smoothstep(42.0, 52.0, vTerrWPos.y)) *
                         isNaturalGreen;
        if (farmMask > 0.01) {
          vec2 rotUv = vec2(wp.x * 0.8 + wp.y * 0.6, -wp.x * 0.6 + wp.y * 0.8);
          vec2 plotSize = vec2(155.0, 125.0);
          vec2 cellId = floor(rotUv / plotSize);
          vec2 cellF = fract(rotUv / plotSize);
          float cid = tHash(cellId);
          float hedge = smoothstep(0.0, 0.045, cellF.x) * smoothstep(1.0, 0.955, cellF.x) *
                        smoothstep(0.0, 0.045, cellF.y) * smoothstep(1.0, 0.955, cellF.y);
          float furrow = 0.94 + 0.08 * sin(rotUv.x * 0.42 + cid * 6.0);
          vec3 plotCol = diffuseColor.rgb;
          if (cid > 0.66) plotCol = vec3(0.84, 0.72, 0.34) * furrow; // Golden wheat
          else if (cid > 0.36) plotCol = vec3(0.46, 0.72, 0.31) * furrow; // Lush pasture
          else plotCol = vec3(0.55, 0.42, 0.27) * furrow; // Rich tilled soil
          plotCol = mix(vec3(0.20, 0.45, 0.22), plotCol, hedge);
          diffuseColor.rgb = mix(diffuseColor.rgb, plotCol, 0.76 * farmMask);
        }

        // Non-plastic natural meadow variation + tactile micro-bump shading
        vec3 meadowTint = mix(vec3(0.92, 0.96, 0.86), vec3(1.08, 1.03, 0.85), nMed);
        diffuseColor.rgb *= mix(1.0, (0.86 + 0.24 * nFine) * meadowTint.r, lowGrass * isNaturalGreen * 0.65);
        diffuseColor.rgb *= mix(0.90, 1.12, clamp(bump * 0.5 + 0.35, 0.0, 1.0));

        // Crisp rock strata on steep cliffs + snow on alpine summits
        float cliffMask = (1.0 - smoothstep(0.76, 0.91, upSlope)) * smoothstep(14.0, 28.0, vTerrWPos.y);
        float strata = 0.84 + 0.24 * sin(vTerrWPos.y * 0.68 + nFine * 4.5);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.49, 0.44, 0.39) * strata, cliffMask * 0.85);
        float snowMask = smoothstep(138.0, 162.0, vTerrWPos.y + nFine * 10.0) * smoothstep(0.65, 0.90, upSlope);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.96, 0.98, 1.0), snowMask);

        // Pixel-smooth wet/dry sandy beaches (zero 75m vertex sawtooth!)
        float dryBeach = 1.0 - smoothstep(0.5, 4.0, vTerrWPos.y + (nFine - 0.5) * 1.1);
        float wetSand = 1.0 - smoothstep(-0.4, 1.3, vTerrWPos.y);
        vec3 sandTone = mix(vec3(0.93, 0.82, 0.58), vec3(0.68, 0.57, 0.39), wetSand) * (0.94 + 0.12 * nFine);
        diffuseColor.rgb = mix(diffuseColor.rgb, sandTone, dryBeach * 0.95);
        `,
      );
  };
  mat.customProgramCacheKey = () => 'toy-toon-terrain-micro-v6';

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  scene.add(mesh);
  return mesh;
}
