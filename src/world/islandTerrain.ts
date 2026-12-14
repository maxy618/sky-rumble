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
export const TERRAIN_SEGS = 320;

export const RUNWAY_SURFACE_Y = 10.175;
export const APRON_SURFACE_Y = 10.15;

export const RUNWAY_BOUNDS = {
  minX: -28,
  maxX: 28,
  minZ: -740,
  maxZ: 710,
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
  return x >= 38 && x <= 200 && z >= -240 && z <= 320;
}

/**
 * Deterministic 8.4km x 8.4km archipelago heightfield used identically by physics,
 * architecture, bridges, dams, props, and Three.js terrain mesh. Sea level is y = 0.
 */
export function getTerrainHeight(x: number, z: number): number {
  // 1. Expanded main island envelope
  const distMain = Math.hypot(x * 0.72, (z - 80) * 0.76);
  const islandMask = 1 - smoothstep(1820, 3250, distMain);

  // 2. Lighthouse promontory peninsula (north-east)
  const distLight = Math.hypot(x - 840, z + 1840);
  const lightMask = (1 - smoothstep(210, 480, distLight)) * 0.82;

  // 3. Northern coastal headland across harbor bay
  const distNorth = Math.hypot((x + 420) * 0.62, (z + 1620) * 0.95);
  const northMask = (1 - smoothstep(480, 1060, distNorth)) * 0.92;

  // 4. Eastern canyon twin-ridge peninsula
  const distEast = Math.hypot((x - 1420) * 0.82, (z - 120) * 0.72);
  const eastMask = (1 - smoothstep(620, 1280, distEast)) * 0.96;

  // 5. Far western bush plateau headland
  const distWest = Math.hypot((x + 1780) * 0.85, (z - 220) * 0.72);
  const westMask = (1 - smoothstep(480, 960, distWest)) * 0.92;

  const baseHeight = Math.max(islandMask, lightMask, northMask, eastMask, westMask);
  if (baseHeight <= 0.01) return -5.5;

  const n = fbm(x * 0.0012 + 3.1, z * 0.0012 + 7.4);
  let h = -4.2 + baseHeight * 26.5 + (n - 0.35) * 40.0 * smoothstep(0.25, 0.85, baseHeight);

  // Western green highlands with 7 spinning windmills
  const hillDist = Math.hypot((x + 1150) * 0.85, (z - 820) * 0.80);
  h += (1 - smoothstep(130, 740, hillDist)) * 114.0;

  // Southern Alpine mountain range: Castle Peak (380,1480), Snowy Observatory (-360,1620), East Alp (960,1740)
  h += (1 - smoothstep(60, 560, Math.hypot(x - 380, z - 1480))) * 144.0;
  h += (1 - smoothstep(65, 620, Math.hypot(x + 360, z - 1620))) * 190.0;
  h += (1 - smoothstep(70, 590, Math.hypot(x - 960, z - 1740))) * 212.0;

  // Eastern Canyon twin mountain walls framing channel (x = 1320) & reservoir basin (z = 260..760)
  const canyonWestWall = 1 - smoothstep(75, 420, Math.hypot((x - 1090) * 1.15, (z - 140) * 0.58));
  const canyonEastWall = 1 - smoothstep(75, 420, Math.hypot((x - 1560) * 1.15, (z - 140) * 0.58));
  h += Math.max(canyonWestWall, canyonEastWall) * 92.0;

  // Carve downstream Eastern Canyon sea channel (z ∈ [-760, 270], x ≈ 1320) cleanly to y = -6.0m
  const chanX = Math.abs(x - 1320);
  const chanZ = (1 - smoothstep(235, 300, z)) * smoothstep(-920, -640, z);
  const channelCarve = (1 - smoothstep(75, 170, chanX)) * chanZ;
  h = h * (1 - channelCarve) + -6.0 * channelCarve;

  // Flatten Reservoir Basin behind Dam (x ≈ 1320, z ∈ [275, 740]) to y = 30m underwater bed
  const resDx = Math.max(0, Math.abs(x - 1320) - 90);
  const resDz = Math.max(0, Math.abs(z - 510) - 215);
  const resBed = 1 - smoothstep(0, 75, Math.hypot(resDx, resDz));
  h = h * (1 - resBed) + 30.0 * resBed;

  // Carve Turquoise Harbor Bay channel (z ≈ -1245, x ∈ [-900, 620]) cleanly to y = -6.0m
  const harborSpanX = 1 - smoothstep(460, 1180, Math.abs(x + 120));
  const harborChannelZ = Math.abs(z + 1245);
  const harborCarve = (1 - smoothstep(105, 165, harborChannelZ)) * harborSpanX;
  h = h * (1 - harborCarve) + -6.0 * harborCarve;

  // Carve Northwestern Deep Carrier Bay around (-1480, -1820)
  const carrierBay = 1 - smoothstep(220, 480, Math.hypot(x + 1480, z + 1820));
  h = h * (1 - carrierBay) + -6.0 * carrierBay;

  // Anchor Harbor Arch Bridge ends solidly at (-240, -1045) & (-240, -1435) at y = 12.0m
  const b1South = 1 - smoothstep(45, 105, Math.hypot(x + 240, z + 1045));
  const b1North = 1 - smoothstep(45, 105, Math.hypot(x + 240, z + 1435));
  const b1Anchors = Math.max(b1South, b1North);
  h = h * (1 - b1Anchors) + 12.0 * b1Anchors;

  // Anchor Harbor Concrete Quay Terrace (-620, -1055) cleanly at y = 3.6m right at water's edge
  const qDx = Math.max(0, Math.abs(x + 620) - 140);
  const qDz = Math.max(0, Math.abs(z + 1055) - 25);
  const qFlat = 1 - smoothstep(0, 42, Math.hypot(qDx, qDz));
  h = h * (1 - qFlat) + 3.6 * qFlat;

  // Anchor Eastern Canyon Stone Viaduct rims (1135, -180) and (1505, -180) cleanly to y = 66.0m
  const b2West = 1 - smoothstep(48, 125, Math.hypot(x - 1135, z + 180));
  const b2East = 1 - smoothstep(48, 125, Math.hypot(x - 1505, z + 180));
  const b2Rims = Math.max(b2West, b2East);
  h = h * (1 - b2Rims) + 66.0 * b2Rims;

  // Flatten Expanded Airfield Plateau (x ∈ [-130, 250], z ∈ [-830, 800]) to y = 10.0m
  const afDx = Math.max(0, Math.abs(x - 65) - 210);
  const afDz = Math.max(0, Math.abs(z + 15) - 795);
  const afFlat = 1 - smoothstep(0, 190, Math.hypot(afDx, afDz));
  h = h * (1 - afFlat) + RUNWAY_BOUNDS.elevation * afFlat;

  // Flatten Coastal Town Terrace (x ∈ [-1120, -480], z ∈ [-980, -460]) to y = 14.0m
  const twDx = Math.max(0, Math.abs(x + 800) - 290);
  const twDz = Math.max(0, Math.abs(z + 720) - 235);
  const twFlat = 1 - smoothstep(0, 145, Math.hypot(twDx, twDz));
  h = h * (1 - twFlat) + 14.0 * twFlat;

  // Flatten Western Bush Dirt Airstrip Plateau (x = -1820, z ∈ [-160, 620]) to y = 26.0m
  const baDx = Math.max(0, Math.abs(x + 1820) - 85);
  const baDz = Math.max(0, Math.abs(z - 220) - 380);
  const baFlat = 1 - smoothstep(0, 140, Math.hypot(baDx, baDz));
  h = h * (1 - baFlat) + 26.0 * baFlat;

  // Flatten Southeastern Refinery / Industrial Terrace (960, 860) to y = 24.0m
  const refDx = Math.max(0, Math.abs(x - 960) - 115);
  const refDz = Math.max(0, Math.abs(z - 860) - 95);
  const refFlat = 1 - smoothstep(0, 120, Math.hypot(refDx, refDz));
  h = h * (1 - refFlat) + 24.0 * refFlat;

  // Flatten Castle Summit (380, 1480) to y = 162m, Observatory (-360, 1620) to y = 205m, Chalet Saddle (20, 1480) to y = 105m
  const csFlat = 1 - smoothstep(45, 130, Math.hypot(x - 380, z - 1480));
  h = h * (1 - csFlat) + 162.0 * csFlat;

  const obFlat = 1 - smoothstep(38, 120, Math.hypot(x + 360, z - 1620));
  h = h * (1 - obFlat) + 205.0 * obFlat;

  const chFlat = 1 - smoothstep(55, 140, Math.hypot(x - 20, z - 1480));
  h = h * (1 - chFlat) + 105.0 * chFlat;

  // Flatten Lighthouse Promontory (840, -1840) to y = 18.0m
  const lhFlat = 1 - smoothstep(40, 140, Math.hypot(x - 840, z + 1840));
  h = h * (1 - lhFlat) + 18.0 * lhFlat;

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
  const wobble = (valueNoise(x * 0.0055 + 1.7, z * 0.0055 + 4.3) - 0.5) * 26;
  const px = x + wobble;
  const pz = z - wobble * 0.7;
  const segments: Array<[number, number, number, number]> = [
    [-160, 80, -480, 260],
    [-480, 260, -820, 560],
    [-480, 260, -760, -420],
    [-820, 560, -280, 880],
    [-280, 880, 320, 840],
    [320, 840, 960, 860],
    [960, 860, 1135, -180],
    [280, -60, 660, -180],
    [660, -180, 1135, -180],
    [-820, 560, -1720, 240],
    [-480, -760, -240, -1045],
    [-240, -1435, 320, -1620],
    [320, -1620, 820, -1820],
  ];
  let minD = 9999;
  for (const [ax, az, bx, bz] of segments) {
    const d = distToSegment(px, pz, ax, az, bx, bz);
    if (d < minD) minD = d;
  }
  return 1 - smoothstep(6.0, 15.0, minD);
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
  const bushDirtCol = new THREE.Color(0xb89666);
  const refineryPadCol = new THREE.Color(0xb39a78);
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

      const onAirfield = Math.abs(x - 65) < 235 && Math.abs(z + 15) < 835;
      const onTown = Math.abs(x + 800) < 325 && Math.abs(z + 720) < 265;
      const onBushStrip = Math.abs(x + 1820) < 28 && Math.abs(z - 220) < 290;
      const onRefinery = Math.abs(x - 960) < 120 && Math.abs(z - 860) < 100;

      if (y < 2.2) {
        col.copy(sandCol);
      } else if (onBushStrip) {
        col.copy(bushDirtCol);
      } else if (onRefinery) {
        col.copy(refineryPadCol);
      } else if (y < 11.5 && onAirfield) {
        col.copy(apronCol);
      } else if (y < 58) {
        col.copy(grassCol).lerp(lushCol, (y - 2) / 56);
        if (!onAirfield && !onTown && y > 4.2 && slope < 0.28) {
          const u = Math.floor((x * 0.8 + z * 0.6) / 115);
          const v = Math.floor((-x * 0.6 + z * 0.8) / 155);
          const patchId = Math.floor(hash2(u * 1.37, v * 2.19) * fieldPalette.length);
          const patchStrength = (1 - smoothstep(0.16, 0.28, slope)) * (1 - smoothstep(40, 58, y)) * 0.72;
          col.lerp(fieldPalette[patchId % fieldPalette.length], patchStrength);
        }
      } else if (y < 146) {
        col.copy(lushCol).lerp(rockCol, smoothstep(56, 112, y));
      } else {
        col.copy(rockCol).lerp(snowCol, smoothstep(146, 192, y));
      }

      if (!onAirfield && !onTown && y > 3.2 && y < 74) {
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

  // World-space procedural micro-detail (crop furrows, grass flecks, beach ripples, rock strata)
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
        float grassFleck = sin(vTerrWPos.x * 0.65) * cos(vTerrWPos.z * 0.65) * 0.5 + 0.5;
        float furrow = sin((vTerrWPos.x * 0.8 + vTerrWPos.z * 0.6) * 0.95) * 0.5 + 0.5;
        float lowMask = smoothstep(3.5, 8.0, vTerrWPos.y) * (1.0 - smoothstep(46.0, 68.0, vTerrWPos.y));
        float cliffBand = smoothstep(46.0, 66.0, vTerrWPos.y) * (0.5 + 0.5 * sin(vTerrWPos.y * 0.72 + vTerrWPos.x * 0.04));
        diffuseColor.rgb *= mix(1.0, 0.91 + 0.14 * mix(grassFleck, furrow, 0.45), lowMask);
        diffuseColor.rgb *= mix(1.0, 0.89 + 0.16 * cliffBand, smoothstep(44.0, 64.0, vTerrWPos.y));
        `,
      );
  };
  mat.customProgramCacheKey = () => 'toy-toon-terrain-micro-v1';

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  scene.add(mesh);
  return mesh;
}
