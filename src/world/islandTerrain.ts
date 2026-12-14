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

export function queryTerrainForPhysics(x: number, z: number): { height: number; onRunway: boolean } {
  return {
    height: Math.max(0, getTerrainHeight(x, z)),
    onRunway: isOnRunway(x, z),
  };
}

export function buildIslandTerrainMesh(scene: THREE.Scene): THREE.Mesh {
  const size = 3400;
  const segs = 180;
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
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

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = getTerrainHeight(x, z);
    pos.setY(i, y);

    if (y < 2.2) {
      col.copy(sandCol);
    } else if (y < 11.5 && Math.abs(x - 65) < 190 && Math.abs(z + 20) < 530) {
      col.copy(apronCol);
    } else if (y < 46) {
      col.copy(grassCol).lerp(lushCol, (y - 2) / 44);
    } else if (y < 108) {
      col.copy(lushCol).lerp(rockCol, smoothstep(46, 86, y));
    } else {
      col.copy(rockCol).lerp(snowCol, smoothstep(108, 134, y));
    }

    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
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
