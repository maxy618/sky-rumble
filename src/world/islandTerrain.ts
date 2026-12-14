import * as THREE from 'three';
import { createToyMaterial } from '../render/toonPbrMaterial';

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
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
export const TERRAIN_SEGS = 240;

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

/**
 * Cohesive forest zone density (0..1) so trees grow in rich dense woodland belts
 * around hills, canyons, and frontlines instead of tiny black scattered dots.
 */
export function getForestDensity(x: number, z: number): number {
  const zones: Array<{ cx: number; cz: number; sx: number; sz: number; strength: number }> = [
    // Western foothill forest belt
    { cx: -920, cz: 540, sx: 440, sz: 340, strength: 1.0 },
    // Southern alpine pine woodland
    { cx: 740, cz: 1320, sx: 460, sz: 290, strength: 1.0 },
    // Eastern canyon taiga ridge
    { cx: 880, cz: 260, sx: 260, sz: 540, strength: 0.95 },
    // Central park / riverbank grove near industrial city edge
    { cx: -460, cz: -120, sx: 210, sz: 240, strength: 0.78 },
    // Northern enemy northwest timber ridge
    { cx: -1160, cz: -2100, sx: 360, sz: 460, strength: 1.0 },
    // Northern northeast woodland
    { cx: 560, cz: -2320, sx: 320, sz: 290, strength: 0.92 },
  ];

  let d = 0;
  for (const zn of zones) {
    const radial = Math.hypot((x - zn.cx) / zn.sx, (z - zn.cz) / zn.sz);
    const patch = (1 - smoothstep(0.45, 1.05, radial)) * zn.strength;
    if (patch > d) d = patch;
  }

  // Subtract cleared zones (roads, towns, airfields, water)
  if (Math.abs(x - 65) < 270 && ((z > 940 && z < 2580) || (z > -2880 && z < -1260))) return 0;
  if (Math.abs(x - 140) < 440 && Math.abs(z + 130) < 420) return 0; // Industrial city
  if (Math.abs(x + 1050) < 410 && Math.abs(z + 220) < 380) return 0; // Harbor town
  if (Math.abs(x + 710) < 280 && Math.abs(z + 1850) < 330) return 0; // Northern town
  return d * (0.65 + 0.35 * fbm(x * 0.004 + 2.1, z * 0.004 + 5.7));
}

export function isAgriculturalZone(x: number, z: number): boolean {
  const swFarm = x >= -1560 && x <= -420 && z >= 760 && z <= 1860;
  const neFarm = x >= 440 && x <= 1180 && z >= -2440 && z <= -1660;
  return swFarm || neFarm;
}

/**
 * Deterministic 8.4km x 8.4km Twin-Frontline Archipelago heightfield shared identically
 * between physics, buildings, bridges, dams, roads, forests, and Three.js terrain mesh.
 */
export function getTerrainHeight(x: number, z: number): number {
  // 1. Southern Mainland Island
  const distSouth = Math.hypot(x * 0.64, (z - 780) * 0.68);
  const southMask = 1 - smoothstep(1050, 2050, distSouth);

  // 2. Northern Enemy Island (shifted slightly west so NE Lighthouse Peninsula (1720, -1480) juts cleanly into open sea!)
  const distNorth = Math.hypot((x + 120) * 0.72, (z + 2140) * 0.90);
  const northMask = (1 - smoothstep(820, 1420, distNorth)) * 0.96;

  // 3. Dramatic Rocky Lighthouse Peninsula (surrounded by open ocean on 3 sides!)
  const distLight = Math.hypot((x - 1720) * 1.15, (z + 1480) * 1.15);
  const lightMask = (1 - smoothstep(125, 295, distLight)) * 0.98;
  // Thin rocky neck connecting promontory back toward Eastern headland
  const neckDist = Math.hypot((x - 1510) * 0.72, (z + 1220) * 1.15);
  const neckMask = (1 - smoothstep(160, 340, neckDist)) * 0.62;

  // 4. Eastern Canyon Highland Wing
  const distEast = Math.hypot((x - 1340) * 0.82, (z - 120) * 0.62);
  const eastMask = (1 - smoothstep(540, 1080, distEast)) * 0.95;

  // 5. Western Windmill & Harbor Wing
  const distWest = Math.hypot((x + 1260) * 0.78, (z - 380) * 0.56);
  const westMask = (1 - smoothstep(560, 1180, distWest)) * 0.94;

  const baseHeight = Math.max(southMask, northMask, lightMask, neckMask, eastMask, westMask);
  if (baseHeight <= 0.01) return -5.5;

  const n = fbm(x * 0.0012 + 3.1, z * 0.0012 + 7.4);
  let h = -4.2 + baseHeight * 26.0 + (n - 0.35) * 34.0 * smoothstep(0.25, 0.85, baseHeight);

  // Western Windmill Highlands (-1180, 1280)
  h += (1 - smoothstep(120, 620, Math.hypot((x + 1180) * 0.85, (z - 1280) * 0.80))) * 108.0;

  // Southeast Alpine Mountains: Castle (960, 1780), Observatory (440, 2120), Chalet Saddle (720, 1520), East Alp (1350, 1720)
  h += (1 - smoothstep(60, 520, Math.hypot(x - 960, z - 1780))) * 144.0;
  h += (1 - smoothstep(65, 580, Math.hypot(x - 440, z - 2120))) * 188.0;
  h += (1 - smoothstep(70, 540, Math.hypot(x - 1350, z - 1720))) * 178.0;

  // Northwest Enemy Forest Ridge (-1180, -2120)
  h += (1 - smoothstep(90, 520, Math.hypot(x + 1180, z + 2120))) * 88.0;

  // Eastern Canyon Twin Walls (x = 1320) & Sea Channel / Reservoir Basin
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

  // Carve Turquoise Northern Strait (z = -1080, x in [-1600, 1280]) cleanly to y = -6.0m
  const straitSpanX = 1 - smoothstep(1050, 1620, Math.abs(x + 150));
  const straitCarve = (1 - smoothstep(115, 185, Math.abs(z + 1080))) * straitSpanX;
  h = h * (1 - straitCarve) + -6.0 * straitCarve;

  // Carve Harbor Bay cove around Western Quay (-1020, -840)
  const bayCarve = 1 - smoothstep(125, 240, Math.hypot((x + 1020) * 0.72, z + 860));
  h = h * (1 - bayCarve) + -6.0 * bayCarve;

  // Carve Offshore Carrier Bay at (-1820, -1120)
  const carrierBay = 1 - smoothstep(220, 460, Math.hypot(x + 1820, z + 1120));
  h = h * (1 - carrierBay) + -6.0 * carrierBay;

  // Anchor Grand Steel Arch Bridge (-240, -1080) & Industrial Rail Bridge (460, -1080)
  const b1S = 1 - smoothstep(45, 110, Math.hypot(x + 240, z + 885));
  const b1N = 1 - smoothstep(45, 110, Math.hypot(x + 240, z + 1275));
  const b2S = 1 - smoothstep(45, 110, Math.hypot(x - 460, z + 885));
  const b2N = 1 - smoothstep(45, 110, Math.hypot(x - 460, z + 1275));
  const bridgeAnchors = Math.max(b1S, b1N, b2S, b2N);
  h = h * (1 - bridgeAnchors) + 12.0 * bridgeAnchors;

  // Western Harbor Concrete Quay (-1020, -710) & Northern Quay (-710, -1370) cleanly at y = 3.6m
  const wQuay = 1 - smoothstep(0, 42, Math.hypot(Math.max(0, Math.abs(x + 1020) - 140), Math.max(0, Math.abs(z + 710) - 24)));
  const nQuay = 1 - smoothstep(0, 42, Math.hypot(Math.max(0, Math.abs(x + 710) - 120), Math.max(0, Math.abs(z + 1370) - 24)));
  const qFlat = Math.max(wQuay, nQuay);
  h = h * (1 - qFlat) + 3.6 * qFlat;

  // Eastern Canyon Stone Viaduct rims (1135, -180) and (1505, -180) at y = 66.0m
  const vWest = 1 - smoothstep(48, 125, Math.hypot(x - 1135, z + 180));
  const vEast = 1 - smoothstep(48, 125, Math.hypot(x - 1505, z + 180));
  const vRims = Math.max(vWest, vEast);
  h = h * (1 - vRims) + 66.0 * vRims;

  // Allied Southern Airfield Plateau (z in [980, 2550], x in [-140, 260]) -> y = 10.0m
  const afSouthFlat = 1 - smoothstep(0, 175, Math.hypot(Math.max(0, Math.abs(x - 65) - 195), Math.max(0, Math.abs(z - 1760) - 775)));
  // Enemy Northern Airfield Plateau (z in [-2850, -1320], x in [-140, 260]) -> y = 10.0m
  const afNorthFlat = 1 - smoothstep(0, 175, Math.hypot(Math.max(0, Math.abs(x - 65) - 195), Math.max(0, Math.abs(z + 2075) - 755)));
  const afFlat = Math.max(afSouthFlat, afNorthFlat);
  h = h * (1 - afFlat) + RUNWAY_BOUNDS.elevation * afFlat;

  // Central Industrial Factory City Terrace (x in [-260, 560], z in [-520, 320]) -> y = 14.0m
  const indFlat = 1 - smoothstep(0, 145, Math.hypot(Math.max(0, Math.abs(x - 140) - 380), Math.max(0, Math.abs(z + 110) - 380)));
  h = h * (1 - indFlat) + 14.0 * indFlat;

  // Western Coastal Harbor Town Terrace (x in [-1400, -700], z in [-540, 100]) -> y = 14.0m
  const wTownFlat = 1 - smoothstep(0, 130, Math.hypot(Math.max(0, Math.abs(x + 1050) - 320), Math.max(0, Math.abs(z + 220) - 290)));
  h = h * (1 - wTownFlat) + 14.0 * wTownFlat;

  // Northern Coastal Town Terrace (x in [-920, -490], z in [-2140, -1560]) -> y = 14.0m
  const nTownFlat = 1 - smoothstep(0, 125, Math.hypot(Math.max(0, Math.abs(x + 710) - 200), Math.max(0, Math.abs(z + 1850) - 265)));
  h = h * (1 - nTownFlat) + 14.0 * nTownFlat;

  // Alpine Castle Summit (960, 1780) -> y = 162m, Observatory (440, 2120) -> y = 205m, Chalet Saddle (720, 1520) -> y = 108m
  const csFlat = 1 - smoothstep(45, 130, Math.hypot(x - 960, z - 1780));
  h = h * (1 - csFlat) + 162.0 * csFlat;

  const obFlat = 1 - smoothstep(38, 120, Math.hypot(x - 440, z - 2120));
  h = h * (1 - obFlat) + 205.0 * obFlat;

  const chFlat = 1 - smoothstep(55, 140, Math.hypot(x - 720, z - 1520));
  h = h * (1 - chFlat) + 108.0 * chFlat;

  // Rocky Cliffside Lighthouse Summit (1720, -1480) -> y = 28.0m crisp crag!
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

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const c1 = vx * wx + vz * wz;
  if (c1 <= 0) return Math.hypot(px - ax, pz - az);
  const c2 = vx * vx + vz * vz;
  if (c2 <= c1) return Math.hypot(px - bx, pz - bz);
  const t = c1 / c2;
  return Math.hypot(px - (ax + t * vx), pz - (az + t * vz));
}

function computeCountryRoadMask(x: number, z: number): number {
  const wobble = (valueNoise(x * 0.0055 + 1.7, z * 0.0055 + 4.3) - 0.5) * 22;
  const px = x + wobble;
  const pz = z - wobble * 0.7;
  const segments: Array<[number, number, number, number]> = [
    [0, 1020, 40, 340],       // Allied base north to Industrial city
    [-260, -100, -700, -160], // Industrial city west to Harbor town
    [-260, 200, -820, 880],   // Industrial city to SW Farm valley
    [-820, 880, -1180, 1280], // SW Farms to Windmill Ridge
    [520, -100, 1135, -180],  // Industrial city east to Canyon Viaduct
    [1505, -180, 1650, -1260], // Canyon rim to Lighthouse cliff access
    [-240, -520, -240, -885], // South approach to Grand Arch Bridge
    [-240, -1275, -520, -1600], // North bridge exit to Northern town
    [460, -520, 460, -885],   // Rail bridge south approach
    [460, -1275, 220, -1420], // Rail bridge north approach to Enemy base
  ];
  let minD = 9999;
  for (const [ax, az, bx, bz] of segments) {
    const d = distToSegment(px, pz, ax, az, bx, bz);
    if (d < minD) minD = d;
  }
  return 1 - smoothstep(7.0, 16.0, minD);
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
  const roadCol = new THREE.Color(0xd1b888);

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
      const onLighthouseCliff = Math.hypot(x - 1720, z + 1480) < 250;

      if (y < 2.2) {
        col.copy(sandCol);
      } else if (y < 11.5 && onAirfield) {
        col.copy(apronCol);
      } else if (y < 15.8 && onIndustrial) {
        col.copy(industrialPadCol);
      } else if (y < 15.8 && (onWTown || onNTown)) {
        col.copy(townPadCol);
      } else if (onLighthouseCliff) {
        // Dramatic rocky sea cliff around lighthouse (zero flat farmland grass!)
        col.copy(cliffRockCol).lerp(lushCol, (1 - smoothstep(0.14, 0.34, slope)) * 0.25);
      } else if (y < 64) {
        col.copy(grassCol).lerp(lushCol, smoothstep(4, 58, y));

        // Soft organic terraced farmland ONLY in designated SW & NE Agricultural Valleys (zero pixelated checkerboard!)
        if (isAgriculturalZone(x, z) && slope < 0.26) {
          const wave1 = fbm(x * 0.0022 + 1.1, z * 0.0022 + 3.4);
          const wave2 = Math.sin((x * 0.75 + z * 0.65) * 0.0065) * 0.5 + 0.5;
          const farmMix = smoothstep(0.28, 0.72, wave1 * 0.65 + wave2 * 0.35);
          const wheat = new THREE.Color(0xcfb858);
          const meadow = new THREE.Color(0x6ebf4e);
          const soil = new THREE.Color(0x9b794e);
          const blendFarm = wave1 > 0.56 ? wheat.clone().lerp(soil, smoothstep(0.68, 0.85, wave1) * 0.55) : meadow;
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

      if (!onAirfield && !onIndustrial && !onWTown && !onNTown && y > 3.2 && y < 74) {
        const road = computeCountryRoadMask(x, z);
        if (road > 0.01) {
          col.lerp(roadCol, road * 0.85);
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
        float grassFleck = sin(vTerrWPos.x * 0.28) * cos(vTerrWPos.z * 0.28) * 0.5 + 0.5;
        float lowMask = smoothstep(3.5, 8.0, vTerrWPos.y) * (1.0 - smoothstep(46.0, 68.0, vTerrWPos.y));
        float cliffBand = smoothstep(46.0, 66.0, vTerrWPos.y) * (0.5 + 0.5 * sin(vTerrWPos.y * 0.72 + vTerrWPos.x * 0.04));
        diffuseColor.rgb *= mix(1.0, 0.94 + 0.09 * grassFleck, lowMask);
        diffuseColor.rgb *= mix(1.0, 0.89 + 0.16 * cliffBand, smoothstep(44.0, 64.0, vTerrWPos.y));
        `,
      );
  };
  mat.customProgramCacheKey = () => 'toy-toon-terrain-micro-v2';

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  scene.add(mesh);
  return mesh;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
