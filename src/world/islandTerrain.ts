import * as THREE from 'three';
import { DrivableSurfaceSample } from '../entities/groundVehicleEntity';
import { createToyMaterial } from '../render/toonPbrMaterial';
import {
  AIRFIELDS as LEGACY_AIRFIELDS,
  GROUND_CAPTURE_ZONES as LEGACY_CAPTURE_ZONES,
  GROUND_SPAWN_BASES as LEGACY_SPAWN_BASES,
  WORLD_LANDMARKS as LEGACY_LANDMARKS,
  BRIDGE_DECKS as LEGACY_BRIDGES,
} from './legacyWorld';
import {
  getTerrainHeight as legacyGetTerrainHeight,
  getVisualTerrainHeight as legacyGetVisualTerrainHeight,
  computeTankRoadInfo as legacyComputeTankRoadInfo,
  computeTankRoadMask as legacyComputeTankRoadMask,
  getForestDensity as legacyGetForestDensity,
  isAgriculturalZone as legacyIsAgriculturalZone,
  getTankRoadSegments as legacyGetTankRoadSegments,
  queryDrivableSurfaceHeight as legacyQueryDrivableSurfaceHeight,
  type AirfieldSpec,
  type GroundCaptureZone,
  type BridgeDeckSpec,
  type TankRoadSegment,
} from './legacyTerrain';
import {
  OUTER_ISLANDS,
  OUTER_SETTLEMENTS,
  type OuterSettlement,
} from './outerLayout';

export type { AirfieldSpec, GroundCaptureZone, BridgeDeckSpec, TankRoadSegment };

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

// ===========================================================================
// SHIPPING 28.8 km WORLD-SPACE LAYOUT (W-space, metres)
// ===========================================================================
export const WORLD_SCALE = 2;
export const TERRAIN_SIZE = 28800; // 28.8 km across
export const TERRAIN_SEGS = 384; // 75 m grid (exact 2x refinement of the 75 m legacy grid)
export const RUNWAY_SURFACE_Y = 20.35;
export const APRON_SURFACE_Y = 20.3;

const LS = WORLD_SCALE;

/** Two far-apart main airfields (allied south, enemy north) with 10.4 km separation. */
export const AIRFIELDS: readonly AirfieldSpec[] = [
  {
    id: 'allied_main', cx: 0, minZ: 4300, maxZ: 7100, elevation: 20.0,
    apronMinX: 76, apronMaxX: 400, apronMinZ: 5100, apronMaxZ: 6300, team: 'blue', spawnYaw: 0,
  },
  {
    id: 'enemy_main', cx: 0, minZ: -7300, maxZ: -4600, elevation: 20.0,
    apronMinX: 76, apronMaxX: 400, apronMinZ: -6550, apronMaxZ: -5350, team: 'red', spawnYaw: Math.PI,
  },
];

export const RUNWAY_BOUNDS = { minX: -56, maxX: 56, minZ: 4300, maxZ: 7100, elevation: 20.0 };
export const ENEMY_RUNWAY_BOUNDS = { minX: -56, maxX: 56, minZ: -7300, maxZ: -4600, elevation: 20.0 };

export const GROUND_CAPTURE_ZONES: readonly GroundCaptureZone[] = LEGACY_CAPTURE_ZONES.map((z) => ({
  ...z,
  x: z.x * LS,
  z: z.z * LS,
  radiusM: z.radiusM * LS,
  elevationM: z.elevationM * LS,
}));

export const GROUND_SPAWN_BASES = {
  blue: {
    ...LEGACY_SPAWN_BASES.blue,
    x: LEGACY_SPAWN_BASES.blue.x * LS,
    z: LEGACY_SPAWN_BASES.blue.z * LS,
    elevationM: LEGACY_SPAWN_BASES.blue.elevationM * LS,
  },
  red: {
    ...LEGACY_SPAWN_BASES.red,
    x: LEGACY_SPAWN_BASES.red.x * LS,
    z: LEGACY_SPAWN_BASES.red.z * LS,
    elevationM: LEGACY_SPAWN_BASES.red.elevationM * LS,
  },
};

/** Canonical W-space landmark coordinates (legacy layout uniformly scaled 2x). */
export const WORLD_LANDMARKS = Object.fromEntries(
  Object.entries(LEGACY_LANDMARKS).map(([k, v]) => [k, { x: v.x * LS, z: v.z * LS }]),
) as { readonly [K in keyof typeof LEGACY_LANDMARKS]: { readonly x: number; readonly z: number } };

export const BRIDGE_DECKS: readonly BridgeDeckSpec[] = LEGACY_BRIDGES.map((b) => ({
  ...b,
  cx: b.cx * LS,
  cz: b.cz * LS,
  halfW: b.halfW * LS,
  halfLen: b.halfLen * LS,
  deckY: b.deckY * LS,
  rampLen: b.rampLen * LS,
  approachElevY: b.approachElevY * LS,
}));

/** Military base sites (former forward strips of the scaled legacy layout). */
export const MILITARY_BASE_SITES = [
  { id: 'blue_military_base', team: 'blue' as const, name: 'Fort Liberty', x: -5300, z: 3250, radius: 420, elevation: 24 },
  { id: 'red_military_base', team: 'red' as const, name: 'Iron Citadel', x: 5100, z: -3950, radius: 420, elevation: 24 },
] as const;

// ===========================================================================
// OUTER ARCHIPELAGO HEIGHTFIELD
// ===========================================================================
export function outerTerrainHeight(x: number, z: number): number {
  let best = -11;
  for (let i = 0; i < OUTER_ISLANDS.length; i++) {
    const isl = OUTER_ISLANDS[i];
    const dx = (x - isl.cx) / isl.rx;
    const dz = (z - isl.cz) / isl.rz;
    const r = Math.hypot(dx, dz);
    if (r > 1.22) continue;
    const ang = Math.atan2(dz, dx);
    const wob = 1 + 0.12 * Math.sin(ang * 3 + isl.seed) + 0.07 * Math.sin(ang * 5 + isl.seed * 2.3);
    const rr = r / wob;
    if (rr > 1.1) continue;
    const mask = 1 - smoothstep(0.68, 1.04, rr);
    if (mask <= 0.001) continue;
    const n1 = fbm(x * 0.00075 + isl.seed * 3.1, z * 0.00075 - isl.seed * 1.7);
    const n2 = fbm(x * 0.0036 + isl.seed * 7.3, z * 0.0036 + isl.seed * 2.2);
    let h =
      -11 +
      mask * 25 +
      mask * isl.peak * Math.pow(mask, 1.55) +
      (n1 - 0.5) * isl.peak * 0.62 * mask +
      (n2 - 0.5) * 11 * mask;
    best = Math.max(best, h);
  }
  for (let i = 0; i < OUTER_SETTLEMENTS.length; i++) {
    const s = OUTER_SETTLEMENTS[i];
    const d = Math.hypot(x - s.x, z - s.z);
    if (d > s.radius * 1.45) continue;
    const flat = 1 - smoothstep(s.radius * 0.58, s.radius * 1.45, d);
    if (flat > 0.001) {
      best = best * (1 - flat) + s.elevation * flat;
    }
  }
  return best;
}

export function outerSettlementAt(x: number, z: number): OuterSettlement | null {
  for (let i = 0; i < OUTER_SETTLEMENTS.length; i++) {
    const s = OUTER_SETTLEMENTS[i];
    if (Math.hypot(x - s.x, z - s.z) <= s.radius) return s;
  }
  return null;
}

// ===========================================================================
// WORLD-SPACE HEIGHT / QUERY API
// ===========================================================================

/** W-space analytic height (2x scaled legacy analytic + outer archipelago + flat pads). */
export function getTerrainHeight(x: number, z: number): number {
  const legacy = legacyGetTerrainHeight(x / LS, z / LS) * LS;
  const outer = outerTerrainHeight(x, z);
  return outer > legacy ? outer : legacy;
}

function sampleGridHeight(x: number, z: number): number {
  const legacy = legacyGetVisualTerrainHeight(x / LS, z / LS) * LS;
  const outer = outerTerrainHeight(x, z);
  return outer > legacy ? outer : legacy;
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
      grid[iz * stride + ix] = sampleGridHeight(x, z);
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

export function getAirfieldAt(x: number, z: number): AirfieldSpec | null {
  for (const af of AIRFIELDS) {
    if (x >= af.cx - 56 && x <= af.cx + 56 && z >= af.minZ && z <= af.maxZ) return af;
  }
  return null;
}

export function isOnAlliedRunway(x: number, z: number): boolean {
  return AIRFIELDS.some(
    (af) => af.team === 'blue' && x >= af.cx - 56 && x <= af.cx + 56 && z >= af.minZ && z <= af.maxZ,
  );
}

export function isOnEnemyRunway(x: number, z: number): boolean {
  return AIRFIELDS.some(
    (af) => af.team === 'red' && x >= af.cx - 56 && x <= af.cx + 56 && z >= af.minZ && z <= af.maxZ,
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

/** W-space tank-road segments: exact 2x image of the scaled legacy road graph. */
let wTankSegsCache: readonly TankRoadSegment[] | null = null;
export function getTankRoadSegments(): readonly TankRoadSegment[] {
  if (wTankSegsCache) return wTankSegsCache;
  wTankSegsCache = legacyGetTankRoadSegments().map((s) => ({
    ax: s.ax * LS,
    az: s.az * LS,
    ay: s.ay * LS,
    bx: s.bx * LS,
    bz: s.bz * LS,
    by: s.by * LS,
    halfWidth: s.halfWidth * LS,
    surface: s.surface,
  }));
  return wTankSegsCache;
}

export function getTankRoadSegmentsLazy(): readonly TankRoadSegment[] {
  return getTankRoadSegments();
}

export function computeTankRoadInfo(
  x: number,
  z: number,
): { weight: number; roadElev: number; surface: 'asphalt' | 'dirt' } {
  const info = legacyComputeTankRoadInfo(x / LS, z / LS);
  return { weight: info.weight, roadElev: info.roadElev * LS, surface: info.surface };
}

export function computeTankRoadMask(x: number, z: number): number {
  return legacyComputeTankRoadMask(x / LS, z / LS);
}

export function getForestDensity(x: number, z: number): number {
  return legacyGetForestDensity(x / LS, z / LS);
}

export function isAgriculturalZone(x: number, z: number): boolean {
  return legacyIsAgriculturalZone(x / LS, z / LS);
}

/**
 * Ground-vehicle drivable surface query in W-space: scaled bridges with ramps,
 * runways/aprons, quays, capture plazas, graded legacy highways and outer
 * island terrain.
 */
export function queryDrivableSurfaceHeight(x: number, z: number): DrivableSurfaceSample {
  // 1. Bridges across the strait + smooth ramps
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

  // 2. Airfield runways & aprons
  const afHere = getAirfieldAt(x, z);
  if (afHere) {
    return { height: afHere.elevation + 0.175, normal: { x: 0, y: 1, z: 0 }, surface: 'runway', drivable: true };
  }
  for (const a of AIRFIELDS) {
    if (x >= a.apronMinX && x <= a.apronMaxX && z >= a.apronMinZ && z <= a.apronMaxZ) {
      return { height: a.elevation + 0.15, normal: { x: 0, y: 1, z: 0 }, surface: 'runway', drivable: true };
    }
  }

  // 3. Harbor quays (scaled legacy quay decks)
  if (
    (Math.abs(x + 2040) <= 310 && Math.abs(z + 1430) <= 68) ||
    (Math.abs(x + 1420) <= 250 && Math.abs(z + 2740) <= 62)
  ) {
    return { height: 12.4, normal: { x: 0, y: 1, z: 0 }, surface: 'asphalt', drivable: true };
  }

  // 4. Capture plazas
  for (const cz of GROUND_CAPTURE_ZONES) {
    if (Math.hypot(x - cz.x, z - cz.z) <= cz.radiusM) {
      return { height: cz.elevationM, normal: { x: 0, y: 1, z: 0 }, surface: 'asphalt', drivable: true };
    }
  }

  // 5. Legacy inner continent: exact scaled legacy drivable sample
  const lx = x / LS;
  const lz = z / LS;
  const legacyLand = legacyGetVisualTerrainHeight(lx, lz);
  if (legacyLand > 0.12 || outerTerrainHeight(x, z) <= legacyLand) {
    const s = legacyQueryDrivableSurfaceHeight(lx, lz);
    const h = getVisualTerrainHeight(x, z);
    if (h <= 0.24) {
      return { height: 0, normal: { x: 0, y: 1, z: 0 }, surface: 'water', drivable: false };
    }
    const eps = 3.0;
    const hL = getVisualTerrainHeight(x - eps, z);
    const hR = getVisualTerrainHeight(x + eps, z);
    const hU = getVisualTerrainHeight(x, z - eps);
    const hD = getVisualTerrainHeight(x, z + eps);
    const nx = hL - hR;
    const ny = 2 * eps;
    const nz = hU - hD;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    const slopeSin = Math.hypot(nx, nz) / nLen;
    let height = s.height * LS;
    if (s.drivable && s.surface !== 'runway' && s.surface !== 'bridge') height = h;
    const roadInfo = computeTankRoadInfo(x, z);
    if (roadInfo.weight > 0.35 && s.height * LS !== czHeight(x, z)) {
      height = h * (1 - roadInfo.weight) + (roadInfo.roadElev + 0.3) * roadInfo.weight;
    }
    return {
      height,
      normal: { x: nx / nLen, y: ny / nLen, z: nz / nLen },
      surface: s.surface,
      drivable: s.drivable ? true : slopeSin <= 0.62,
    };
  }

  // 6. Outer archipelagos: visual heightfield slope test
  const eps = 3.0;
  const h = getVisualTerrainHeight(x, z);
  if (h <= 0.24) {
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
  return {
    height: h,
    normal: { x: nx / nLen, y: ny / nLen, z: nz / nLen },
    surface: 'grass',
    drivable: slopeSin <= 0.62,
  };
}

function czHeight(x: number, z: number): number {
  for (const cz of GROUND_CAPTURE_ZONES) {
    if (Math.hypot(x - cz.x, z - cz.z) <= cz.radiusM) return cz.elevationM;
  }
  return Number.NaN;
}

// ===========================================================================
// TERRAIN MESH (28.8 km, vertex-coloured, toy-micro-detail shader)
// ===========================================================================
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
      const hL2 = grid[iz * stride + Math.max(0, ix - 1)];
      const hD = grid[Math.min(TERRAIN_SEGS, iz + 1) * stride + ix];
      const hU = grid[Math.max(0, iz - 1) * stride + ix];
      const slope = Math.hypot((hR - hL2) / (2 * step), (hD - hU) / (2 * step));

      const legacyY = legacyGetVisualTerrainHeight(x / LS, z / LS) * LS;
      const outerY = outerTerrainHeight(x, z);
      const isOuter = outerY > legacyY + 0.01;

      if (isOuter) {
        // Outer archipelago colouring: lush rolling hills, forest patches, rock/snow, settlement pads
        col.copy(grassCol).lerp(lushCol, smoothstep(8, 130, y));
        const fd = smoothstep(0.48, 0.66, fbm(x * 0.0011 + 4.2, z * 0.0011 + 1.3));
        col.lerp(forestFloorCol, fd * 0.62);
        const stall = outerSettlementAt(x, z);
        if (stall) {
          const rr = Math.hypot(x - stall.x, z - stall.z) / stall.radius;
          const pad = 1 - smoothstep(0.55, 1.05, rr);
          if (stall.kind === 'farm') {
            const u = x * 0.8 + z * 0.6;
            const v = -x * 0.6 + z * 0.8;
            const cell = hash2(Math.floor(u / 190), Math.floor(v / 160));
            blendFarm.copy(cell > 0.62 ? wheat : cell > 0.3 ? meadow : soil);
            col.lerp(blendFarm, pad * 0.72);
          } else if (stall.kind === 'town' || stall.kind === 'village' || stall.kind === 'harbor') {
            if (stall.kind === 'harbor' && y < 18) col.copy(downtownCol).lerp(grassCol, 0.25);
            else col.lerp(townPadCol, pad * 0.7);
          }
        }
        if (slope > 0.28) col.lerp(cliffRockCol, smoothstep(0.28, 0.48, slope));
        if (y > 120) col.copy(lushCol).lerp(rockCol, smoothstep(120, 190, y));
        if (y > 230) col.copy(rockCol).lerp(snowCol, smoothstep(230, 300, y));
      } else {
        const lx = x / LS;
        const lz = z / LS;
        let onAirfield = false;
        for (const af of LEGACY_AIRFIELDS) {
          const cz = (af.minZ + af.maxZ) / 2;
          const halfLen = (af.maxZ - af.minZ) / 2;
          if (Math.abs(lx - af.cx) < 235 && Math.abs(lz - cz) < halfLen + 40) onAirfield = true;
          if (lx >= af.apronMinX - 20 && lx <= af.apronMaxX + 20 && lz >= af.apronMinZ - 20 && lz <= af.apronMaxZ + 20) {
            onAirfield = true;
          }
        }
        const warpX = (fbm(lx * 0.004 + 1.3, lz * 0.004 + 4.7) - 0.5) * 145;
        const warpZ = (fbm(lx * 0.004 + 6.9, lz * 0.004 + 2.1) - 0.5) * 145;
        const indDist = Math.hypot((lx + warpX * 0.7 - 165) / 560, (lz + warpZ * 0.7 + 95) / 540);
        const wTownDist = Math.hypot((lx + warpX - -1050) / 480, (lz + warpZ - -235) / 440);
        const nTownDist = Math.hypot((lx + warpX * 0.85 - -710) / 340, (lz + warpZ * 0.85 - -1835) / 375);
        const onIndustrialBlend = 1 - smoothstep(0.68, 1.05, indDist);
        const onWTownBlend = 1 - smoothstep(0.65, 1.08, wTownDist);
        const onNTownBlend = 1 - smoothstep(0.65, 1.06, nTownDist);
        const onTownBlend = Math.max(onWTownBlend, onNTownBlend);
        const onZoneC = Math.hypot(lx - 1120, lz - 260) < 110;
        const onMotorPool = Math.hypot(lx + 520, lz - 1480) < 105 || Math.hypot(lx - 460, lz + 1620) < 105;
        const onLighthouseCliff = Math.hypot(lx - 3180, lz + 1720) < 320;

        if (y < 23 && onAirfield) {
          col.copy(apronCol);
        } else if (onLighthouseCliff) {
          col.copy(cliffRockCol).lerp(lushCol, (1 - smoothstep(0.14, 0.34, slope)) * 0.25);
        } else if (y < 128) {
          col.copy(grassCol).lerp(lushCol, smoothstep(8, 116, y));
          if (legacyIsAgriculturalZone(lx, lz) && slope < 0.26) {
            const u = lx * 0.8 + lz * 0.6;
            const v = -lx * 0.6 + lz * 0.8;
            const cellCol = hash2(Math.floor(u / 170), Math.floor(v / 140));
            const rowStripe = 0.5 + 0.5 * Math.sin(u * 0.085 + cellCol * 4.0);
            if (cellCol > 0.62) blendFarm.copy(wheat).lerp(soil, rowStripe * 0.22);
            else if (cellCol > 0.32) blendFarm.copy(meadow).lerp(wheat, rowStripe * 0.3);
            else blendFarm.copy(soil).lerp(lushCol, 0.25 + rowStripe * 0.25);
            col.lerp(blendFarm, (1 - smoothstep(0.16, 0.26, slope)) * 0.78);
          }
          const forestD = legacyGetForestDensity(lx, lz);
          if (forestD > 0.15) col.lerp(forestFloorCol, clamp01(forestD * 0.85));
          const dtDist = Math.hypot((lx + warpX * 0.5 - -40) / 620, (lz + warpZ * 0.5 + 160) / 600);
          const onDowntownBlend = 1 - smoothstep(0.62, 1.02, dtDist);
          if (y < 60 && onDowntownBlend > 0.01) col.lerp(downtownCol, onDowntownBlend * 0.8);
          if (y < 56 && (onIndustrialBlend > 0.01 || onMotorPool)) {
            col.lerp(industrialPadCol, onMotorPool ? 0.9 : onIndustrialBlend * 0.72);
          }
          if (y < 64 && (onTownBlend > 0.01 || onZoneC)) {
            col.lerp(townPadCol, onZoneC ? 0.78 : onTownBlend * 0.66);
          }
          if (slope > 0.28) col.lerp(cliffRockCol, smoothstep(0.28, 0.48, slope));
        } else if (y < 292) {
          col.copy(lushCol).lerp(rockCol, smoothstep(128, 236, y));
        } else {
          col.copy(rockCol).lerp(snowCol, smoothstep(292, 384, y));
        }

        if (!onAirfield && y > 5.2 && y < 156) {
          const roadMask = legacyComputeTankRoadMask(lx, lz);
          if (roadMask > 0.01) {
            const roadInfo = legacyComputeTankRoadInfo(lx, lz);
            const rc = roadInfo.surface === 'asphalt' ? asphaltRoadCol : dirtRoadCol;
            col.lerp(rc, roadMask * 0.88);
          }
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
        vec2 wp = vTerrWPos.xz * 0.5;
        float nFine = tFbm(wp * 0.055);
        float nMed = tFbm(wp * 0.011 + vec2(4.2, 1.7));
        float nDx = tNoise((wp + vec2(3.5, 0.0)) * 0.08) - tNoise((wp - vec2(3.5, 0.0)) * 0.08);
        float nDz = tNoise((wp + vec2(0.0, 3.5)) * 0.08) - tNoise((wp - vec2(0.0, 3.5)) * 0.08);
        float bump = dot(normalize(vec3(-nDx * 1.4, 1.0, -nDz * 1.4)), normalize(vec3(0.55, 0.78, 0.35)));
        float upSlope = clamp(vTerrNormal.y, 0.0, 1.0);
        float wy = vTerrWPos.y;
        float lowGrass = smoothstep(7.2, 15.0, wy) * (1.0 - smoothstep(92.0, 140.0, wy));
        float isNaturalGreen = step(0.025, diffuseColor.g - diffuseColor.b);

        float dFarm = min(
          min(farmBox(wp, vec2(-1550.0, 1400.0), vec2(850.0, 700.0)),
              farmBox(wp, vec2(1450.0, -2400.0), vec2(650.0, 500.0))),
          min(farmBox(wp, vec2(1600.0, 1000.0), vec2(700.0, 500.0)),
              min(farmBox(wp, vec2(-1100.0, -2625.0), vec2(520.0, 480.0)),
                  farmBox(wp, vec2(-1000.0, 2850.0), vec2(560.0, 600.0))))
        );
        float farmMask = (1.0 - smoothstep(-90.0, 110.0, dFarm + (nMed - 0.5) * 190.0)) *
                         smoothstep(0.88, 0.96, upSlope) *
                         smoothstep(8.0, 14.0, wy) *
                         (1.0 - smoothstep(84.0, 104.0, wy)) *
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
          if (cid > 0.66) plotCol = vec3(0.84, 0.72, 0.34) * furrow;
          else if (cid > 0.36) plotCol = vec3(0.46, 0.72, 0.31) * furrow;
          else plotCol = vec3(0.55, 0.42, 0.27) * furrow;
          plotCol = mix(vec3(0.20, 0.45, 0.22), plotCol, hedge);
          diffuseColor.rgb = mix(diffuseColor.rgb, plotCol, 0.76 * farmMask);
        }

        vec3 meadowTint = mix(vec3(0.92, 0.96, 0.86), vec3(1.08, 1.03, 0.85), nMed);
        diffuseColor.rgb *= mix(1.0, (0.86 + 0.24 * nFine) * meadowTint.r, lowGrass * isNaturalGreen * 0.65);
        diffuseColor.rgb *= mix(0.90, 1.12, clamp(bump * 0.5 + 0.35, 0.0, 1.0));

        float cliffMask = (1.0 - smoothstep(0.76, 0.91, upSlope)) * smoothstep(28.0, 56.0, wy);
        float strata = 0.84 + 0.24 * sin(wy * 0.34 + nFine * 4.5);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.49, 0.44, 0.39) * strata, cliffMask * 0.85);
        float snowMask = smoothstep(276.0, 324.0, wy + nFine * 20.0) * smoothstep(0.65, 0.90, upSlope);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.96, 0.98, 1.0), snowMask);

        float dryBeach = 1.0 - smoothstep(1.0, 8.0, wy + (nFine - 0.5) * 2.2);
        float wetSand = 1.0 - smoothstep(-0.8, 2.6, wy);
        vec3 sandTone = mix(vec3(0.93, 0.82, 0.58), vec3(0.68, 0.57, 0.39), wetSand) * (0.94 + 0.12 * nFine);
        diffuseColor.rgb = mix(diffuseColor.rgb, sandTone, dryBeach * 0.95);
        `,
      );
  };
  mat.customProgramCacheKey = () => 'toy-toon-terrain-micro-v7-28k';

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  scene.add(mesh);
  return mesh;
}
