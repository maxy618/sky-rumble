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

export const TERRAIN_SIZE = 3400;
export const TERRAIN_SEGS = 240;

export const RUNWAY_SURFACE_Y = 10.175;
export const APRON_SURFACE_Y = 10.15;

export const RUNWAY_BOUNDS = {
  minX: -24,
  maxX: 24,
  minZ: -445,
  maxZ: 415,
  elevation: 10.0,
};

export function isOnRunway(x: number, z: number): boolean {
  return (
    x >= RUNWAY_BOUNDS.minX &&
    x <= RUNWAY_BOUNDS.maxX &&
    z >= RUNWAY_BOUNDS.minZ &&
    z <= RUNWAY_BOUNDS.maxZ
  );
}

export function isOnApron(x: number, z: number): boolean {
  return x >= 37 && x <= 153 && z >= -130 && z <= 210;
}

/**
 * Deterministic archipelago heightfield used identically by physics, buildings, trees, and terrain mesh.
 * Sea level is y = 0.
 */
export function getTerrainHeight(x: number, z: number): number {
  // 1. Main island envelope
  const distMain = Math.hypot(x * 0.85, (z - 40) * 0.92);
  let islandMask = 1 - smoothstep(820, 1480, distMain);

  // 2. Lighthouse promontory peninsula (north-east)
  const distLight = Math.hypot(x - 460, z + 1020);
  const lightMask = (1 - smoothstep(140, 290, distLight)) * 0.72;

  // 3. Outer northern reef/town headland across the bay
  const distNorth = Math.hypot((x + 480) * 0.8, (z + 620) * 1.1);
  const northMask = (1 - smoothstep(320, 620, distNorth)) * 0.88;

  // 4. Eastern canyon twin-ridge island
  const distEast = Math.hypot((x - 860) * 0.95, (z + 100) * 0.85);
  const eastMask = (1 - smoothstep(340, 660, distEast)) * 0.95;

  let baseHeight = Math.max(islandMask, lightMask, northMask, eastMask);
  if (baseHeight <= 0.01) return -4.0;

  // Organic rolling hills noise
  const n = fbm(x * 0.0022 + 3.1, z * 0.0022 + 7.4);
  let h = -4.0 + baseHeight * 24.0 + (n - 0.35) * 32.0 * smoothstep(0.25, 0.85, baseHeight);

  // Western green hills with windmills
  const hillDist = Math.hypot((x + 680) * 0.9, (z - 450) * 0.85);
  h += (1 - smoothstep(80, 480, hillDist)) * 96.0;

  // Southern volcanic/pine peak
  const peakDist = Math.hypot(x - 240, z - 840);
  h += (1 - smoothstep(40, 380, peakDist)) * 128.0;

  // Eastern canyon twin cliffs + carved water channel at x ≈ 760
  const canyonRidgeDist = Math.hypot((x - 760) * 0.75, (z + 120) * 1.1);
  h += (1 - smoothstep(60, 340, canyonRidgeDist)) * 88.0;
  // Carve dramatic flyable water channel through x ≈ 760, z ∈ [-520, +320] with organic shoreline noise
  const wobC = (n - 0.5) * 95.0;
  const channelDist = Math.abs(x - 760 + wobC * 0.5);
  const channelZ = 1 - smoothstep(180, 440, Math.abs(z + 120 + wobC * 0.4));
  const channelCarve = (1 - smoothstep(45, 145, channelDist)) * channelZ;
  h = h * (1 - channelCarve) + -5.0 * channelCarve;

  // Carve natural curved Turquoise Harbor Bay between main airfield and north town/lighthouse (z ≈ -780)
  const harborWob = (n - 0.5) * 140.0;
  const harborChannelZ = Math.abs(z + 780 + harborWob * 0.6);
  const harborSpanX = 1 - smoothstep(220, 690, Math.abs(x - 80 + harborWob));
  const harborCarve = (1 - smoothstep(75, 190, harborChannelZ)) * harborSpanX;
  h = h * (1 - harborCarve) + -5.0 * harborCarve;

  // Flatten Airfield Plateau (x ∈ [-110, 240], z ∈ [-560, 520]) to y = 10.0m
  const afDx = Math.max(0, Math.abs(x - 65) - 165);
  const afDz = Math.max(0, Math.abs(z + 20) - 510);
  const afDist = Math.hypot(afDx, afDz);
  const afFlat = 1 - smoothstep(0, 145, afDist);
  h = h * (1 - afFlat) + RUNWAY_BOUNDS.elevation * afFlat;

  // Flatten Coastal Town Terrace (x ∈ [-760, -280], z ∈ [-700, -240]) to y = 14.0m
  const twDx = Math.max(0, Math.abs(x + 520) - 210);
  const twDz = Math.max(0, Math.abs(z + 470) - 200);
  const twFlat = 1 - smoothstep(0, 120, Math.hypot(twDx, twDz));
  h = h * (1 - twFlat) + 14.0 * twFlat;

  // Flatten Lighthouse Promontory peak to y = 16.0m
  const lhFlat = 1 - smoothstep(25, 95, Math.hypot(x - 460, z + 1020));
  h = h * (1 - lhFlat) + 16.0 * lhFlat;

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

/**
 * Exact barycentric height matching the rendered Three.js PlaneGeometry triangles
 * (`rotateX(-Math.PI / 2)` splits each quad along diagonal b(0,1)-d(1,0)).
 */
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
  const wobble = (valueNoise(x * 0.008 + 1.7, z * 0.008 + 4.3) - 0.5) * 18;
  const px = x + wobble;
  const pz = z - wobble * 0.7;
  const segments: Array<[number, number, number, number]> = [
    [-115, 45, -310, 175],
    [-310, 175, -540, 390],
    [-310, 175, -455, -240],
    [-540, 390, -210, 560],
    [-210, 560, 190, 520],
    [190, 520, 445, 360],
    [225, -45, 395, -110],
    [395, -110, 620, -120],
  ];
  let minD = 9999;
  for (const [ax, az, bx, bz] of segments) {
    const d = distToSegment(px, pz, ax, az, bx, bz);
    if (d < minD) minD = d;
  }
  return 1 - smoothstep(4.5, 11.5, minD);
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

  const sandCol = new THREE.Color(0xf2d399);
  const grassCol = new THREE.Color(0x52ad47);
  const lushCol = new THREE.Color(0x3a8f3e);
  const rockCol = new THREE.Color(0x9a846c);
  const snowCol = new THREE.Color(0xf4f7fb);
  const apronCol = new THREE.Color(0x6e8b52);
  const roadCol = new THREE.Color(0xd5b982);
  const fieldPalette = [
    new THREE.Color(0xd7be5a), // golden wheat
    new THREE.Color(0x6cc44a), // bright meadow
    new THREE.Color(0x49a644), // clover pasture
    new THREE.Color(0xa67c4e), // warm plowed earth
    new THREE.Color(0x88bf46), // spring hayfield
  ];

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

      const onAirfield = Math.abs(x - 65) < 195 && Math.abs(z + 20) < 535;
      const onTown = Math.abs(x + 520) < 235 && Math.abs(z + 470) < 225;

      if (y < 2.2) {
        col.copy(sandCol);
      } else if (y < 11.5 && onAirfield) {
        col.copy(apronCol);
      } else if (y < 46) {
        col.copy(grassCol).lerp(lushCol, (y - 2) / 44);
        if (!onAirfield && !onTown && y > 4.2 && slope < 0.28) {
          const u = Math.floor((x * 0.8 + z * 0.6) / 96);
          const v = Math.floor((-x * 0.6 + z * 0.8) / 132);
          const patchId = Math.floor(hash2(u * 1.37, v * 2.19) * fieldPalette.length);
          const patchStrength = (1 - smoothstep(0.16, 0.28, slope)) * (1 - smoothstep(32, 46, y)) * 0.72;
          col.lerp(fieldPalette[patchId % fieldPalette.length], patchStrength);
        }
      } else if (y < 108) {
        col.copy(lushCol).lerp(rockCol, smoothstep(46, 86, y));
      } else {
        col.copy(rockCol).lerp(snowCol, smoothstep(108, 134, y));
      }

      if (!onAirfield && !onTown && y > 3.2 && y < 65) {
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
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  scene.add(mesh);
  return mesh;
}
