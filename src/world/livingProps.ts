import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { QualityPreset } from '../input/settings';
import { createToyMaterial } from '../render/toonPbrMaterial';
import {
  buildToyBarn,
  buildToyHouse,
  buildToySilo,
  createFenceSegmentGeometry,
} from './architecture';
import { ColliderWorld } from './colliderWorld';
import { mergeStaticGroup } from './geometryBatcher';
import {
  WORLD_LANDMARKS,
  computeTankRoadMask,
  getForestDensity,
  getVisualTerrainHeight,
  queryDrivableSurfaceHeight,
} from './islandTerrain';
import { createRailCurve, isNearRailway } from './roadNetwork';

export interface LivingPropsRuntime {
  update: (dt: number, nightFactor?: number) => void;
  setQuality: (quality: QualityPreset) => void;
}

interface ShipState {
  group: THREE.Group;
  centerX: number;
  centerZ: number;
  rx: number;
  rz: number;
  angle: number;
  speed: number;
}

interface RoadVehicleState {
  waypoints: Array<[number, number]>;
  wpIndex: number;
  posX: number;
  posZ: number;
  rotY: number;
  speedMs: number;
}

interface PatrolBoatState {
  centerX: number;
  centerZ: number;
  rx: number;
  rz: number;
  angle: number;
  speed: number;
}

interface FallingBasketState {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Vector3;
  angVel: THREE.Vector3;
  grounded: boolean;
  splashTriggered: boolean;
}

/**
 * Builds a single hollow open-top wicker hot-air balloon basket with top rim lip
 * and 4 corner suspension struts up to an overhead burner frame (~90 tris, 1 draw call).
 */
function createWickerBasketGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const pushBox = (w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, rz = 0) => {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    if (g.attributes.uv) g.deleteAttribute('uv');
    if (rx !== 0) g.rotateX(rx);
    if (rz !== 0) g.rotateZ(rz);
    g.translate(x, y, z);
    parts.push(g);
  };

  // Floor plate (4.2 x 4.2)
  pushBox(4.2, 0.45, 4.2, 0, -2.0, 0);
  // 4 separate slightly flared hollow walls (4.4 m tall)
  const wallH = 4.2;
  const wallT = 0.45;
  pushBox(4.8, wallH, wallT, 0, 0.1, 2.25, 0.12, 0);
  pushBox(4.8, wallH, wallT, 0, 0.1, -2.25, -0.12, 0);
  pushBox(wallT, wallH, 4.8, 2.25, 0.1, 0, 0, -0.12);
  pushBox(wallT, wallH, 4.8, -2.25, 0.1, 0, 0, 0.12);
  // Thick woven top rim lip (open center ~4.1 m!)
  pushBox(5.5, 0.55, 0.65, 0, 2.35, 2.42);
  pushBox(5.5, 0.55, 0.65, 0, 2.35, -2.42);
  pushBox(0.65, 0.55, 4.2, 2.42, 2.35, 0);
  pushBox(0.65, 0.55, 4.2, -2.42, 2.35, 0);
  // 4 corner suspension struts rising to overhead burner frame
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      pushBox(0.24, 5.0, 0.24, sx * 1.85, 4.85, sz * 1.85, -sz * 0.22, sx * 0.22);
    }
  }
  // Overhead burner frame ring
  pushBox(2.6, 0.35, 0.35, 0, 7.1, 1.15);
  pushBox(2.6, 0.35, 0.35, 0, 7.1, -1.15);
  pushBox(0.35, 0.35, 2.0, 1.15, 7.1, 0);
  pushBox(0.35, 0.35, 2.0, -1.15, 7.1, 0);

  return mergeGeometries(parts, false) ?? new THREE.BoxGeometry(4.4, 3.6, 4.4);
}

interface BalloonState {
  id: string;
  index: number;
  colorHex: number;
  baseX: number;
  baseY: number;
  baseZ: number;
  rotY: number;
  phase: number;
  alive: boolean;
  respawnTimer: number;
  fallingBasket: FallingBasketState;
}

export function buildLivingProps(
  scene: THREE.Scene,
  colliders: ColliderWorld,
  onBalloonPop: (worldPos: { x: number; y: number; z: number }, colorHex: number) => void,
  onWaterSplash?: (x: number, z: number) => void,
): LivingPropsRuntime {
  const rawGroup = new THREE.Group();

  const isClearZone = (x: number, z: number): boolean => {
    // 4 airfields (runway + apron footprints)
    if (Math.abs(x) < 250 && z > 2050 && z < 3650) return false; // Allied Alpha
    if (Math.abs(x + 2650) < 230 && z > 950 && z < 2300) return false; // Allied Bravo
    if (Math.abs(x) < 250 && z < -2200 && z > -3750) return false; // Enemy Alpha
    if (Math.abs(x - 2550) < 230 && z < -1300 && z > -2650) return false; // Enemy Bravo
    // Downtown skyline core + industrial district + refinery
    if (Math.abs(x + 40) < 700 && Math.abs(z + 160) < 640) return false;
    if (Math.abs(x - 140) < 460 && Math.abs(z + 110) < 460) return false;
    if (Math.abs(x - 440) < 220 && Math.abs(z - 140) < 220) return false;
    // Harbor metropolis, Northern citadel, suburbs & villages
    if (Math.abs(x + 1050) < 480 && Math.abs(z + 220) < 440) return false;
    if (Math.abs(x + 710) < 340 && Math.abs(z + 1850) < 395) return false;
    if (Math.hypot(x + 180, z - 1180) < 330) return false; // South Hamlet suburb
    if (Math.hypot(x + 1820, z - 720) < 200) return false; // West Valley village
    if (Math.hypot(x - WORLD_LANDMARKS.nwVillage.x, z - WORLD_LANDMARKS.nwVillage.z) < 200) return false;
    if (Math.hypot(x - WORLD_LANDMARKS.eastBayVillage.x, z - WORLD_LANDMARKS.eastBayVillage.z) < 200) return false;
    if (Math.hypot(x + 1520, z + 260) < 210 || Math.hypot(x - 740, z - 320) < 210 || Math.hypot(x + 710, z + 2340) < 210 || Math.hypot(x + 1680, z - 620) < 200) return false;
    if (Math.hypot(x - 1120, z - 260) < 210) return false; // Crossroads village
    if (Math.hypot(x - 1020, z - 1780) < 160) return false; // Alpine chalets
    if (Math.hypot(x + 2300, z - 1500) < 260) return false; // Windmill ridge
    // Landmarks
    if (Math.hypot(x - 3180, z + 1720) < 140) return false;
    if (Math.hypot(x - 1480, z - 2380) < 110) return false;
    if (Math.hypot(x - 920, z - 2860) < 100) return false;
    if (Math.hypot(x - 1650, z + 180) < 230) return false; // Canyon viaduct
    if (Math.abs(x - 1650) < 210 && z > 260 && z < 820) return false; // Dam + reservoir
    if (Math.hypot(x + 240, z + 1080) < 210 || Math.hypot(x - 460, z + 1080) < 210 || Math.hypot(x + 1120, z + 1080) < 210) return false;
    if (Math.hypot(x + 520, z - 1480) < 160 || Math.hypot(x - 460, z + 1620) < 160) return false; // ground spawns
    if (computeTankRoadMask(x, z) > 0.18) return false;
    if (isNearRailway(x, z, 22)) return false;
    return true;
  };

  const hash = (n: number): number => {
    const s = Math.sin(n * 127.1 + 31.7) * 43758.5453;
    return s - Math.floor(s);
  };

  const dummy = new THREE.Object3D();
  const c = new THREE.Color();

  // 1a. Dense Cohesive Forest Groves (open-ended cylinder trunks, lush overlapping canopies!)
  const maxBroadleaf = 5800;
  const trunkGeo = new THREE.CylinderGeometry(0.95, 1.45, 5.2, 5, 1, true);
  const crownGeo = new THREE.IcosahedronGeometry(4.8, 0);
  const trunkMat = createToyMaterial({ color: 0x734a2d, roughness: 0.8 });
  const crownMat = createToyMaterial({ color: 0xffffff, roughness: 0.68 });

  const blTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, maxBroadleaf);
  const blCrowns = new THREE.InstancedMesh(crownGeo, crownMat, maxBroadleaf);
  blTrunks.castShadow = false;
  blCrowns.castShadow = false;
  blCrowns.receiveShadow = true;

  const leafPalette = [0x389e47, 0x4db848, 0x2f8543, 0x67bf45, 0x8cc63f];
  let blIdx = 0;
  // Reserve ~350 broadleaf slots for countryside agricultural hedgerows along field lines (0 extra draw calls)
  for (let i = 0; i < 18000 && blIdx < maxBroadleaf - 350; i++) {
    const rx = (hash(i * 3.7 + 1) - 0.5) * 8800;
    const rz = (hash(i * 5.3 + 2) - 0.5) * 10400;
    if (!isClearZone(rx, rz)) continue;
    const fDens = getForestDensity(rx, rz);
    if (fDens < 0.24) continue;
    const ty = getVisualTerrainHeight(rx, rz);
    if (ty < 4.5 || ty > 76) continue;

    // Plant tight 4-6 tree overlapping groves for lush forest canopy
    const clusterN = 3 + (i % 4);
    for (let k = 0; k < clusterN && blIdx < maxBroadleaf - 350; k++) {
      const cx = rx + (k === 0 ? 0 : (hash(i * 11.3 + k * 7) - 0.5) * 19);
      const cz = rz + (k === 0 ? 0 : (hash(i * 13.7 + k * 9) - 0.5) * 19);
      if (isNearRailway(cx, cz, 20)) continue;
      const cty = k === 0 ? ty : getVisualTerrainHeight(cx, cz);
      if (cty < 4.5 || cty > 78) continue;
      const sc = 1.0 + hash(i * 7.1 + k) * 0.95;

      dummy.position.set(cx, cty + 2.3 * sc, cz);
      dummy.rotation.set(0, hash(i * 4.2 + k) * Math.PI * 2, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      blTrunks.setMatrixAt(blIdx, dummy.matrix);

      dummy.position.set(cx, cty + 6.8 * sc, cz);
      dummy.scale.set(sc * 1.2, sc * 1.25, sc * 1.2);
      dummy.updateMatrix();
      blCrowns.setMatrixAt(blIdx, dummy.matrix);
      blCrowns.setColorAt(blIdx, c.setHex(leafPalette[blIdx % leafPalette.length]));
      blIdx++;
    }
  }
  // Countryside hedgerows framing SW and SE agricultural plots (folded into same blTrunks/blCrowns InstancedMesh!)
  const hedgerowLines: Array<[number, number, number, number, number]> = [
    [-2100, 950, -1350, 950, 22],
    [-1950, 1450, -1100, 1450, 24],
    [-1800, 1850, -1050, 1850, 20],
    [1150, 750, 2050, 750, 24],
    [1150, 1250, 2100, 1250, 24],
  ];
  for (const [ax, az, bx, bz, steps] of hedgerowLines) {
    for (let s = 0; s < steps && blIdx < maxBroadleaf; s++) {
      const u = s / Math.max(1, steps - 1);
      const hx = ax + (bx - ax) * u + (hash(blIdx * 3.1) - 0.5) * 8;
      const hz = az + (bz - az) * u + (hash(blIdx * 4.7) - 0.5) * 8;
      if (!isClearZone(hx, hz)) continue;
      const hy = getVisualTerrainHeight(hx, hz);
      if (hy < 4.5 || hy > 65) continue;
      const sc = 0.8 + hash(blIdx * 2.9) * 0.5;
      dummy.position.set(hx, hy + 1.8 * sc, hz);
      dummy.rotation.set(0, hash(blIdx * 6.3) * Math.PI * 2, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      blTrunks.setMatrixAt(blIdx, dummy.matrix);
      dummy.position.set(hx, hy + 5.2 * sc, hz);
      dummy.scale.set(sc * 1.15, sc * 1.2, sc * 1.15);
      dummy.updateMatrix();
      blCrowns.setMatrixAt(blIdx, dummy.matrix);
      blCrowns.setColorAt(blIdx, c.setHex(leafPalette[blIdx % leafPalette.length]));
      blIdx++;
    }
  }
  blTrunks.count = blIdx;
  blCrowns.count = blIdx;
  blTrunks.instanceMatrix.needsUpdate = true;
  blCrowns.instanceMatrix.needsUpdate = true;
  if (blCrowns.instanceColor) blCrowns.instanceColor.needsUpdate = true;
  rawGroup.add(blTrunks, blCrowns);

  // 1b. Merged 2-tier Alpine Conifers in Highland Taiga & Forest Belts
  const maxPines = 3400;
  const pLowG = new THREE.ConeGeometry(4.0, 7.6, 5, 1, true).toNonIndexed();
  const pTopG = new THREE.ConeGeometry(2.8, 6.0, 5, 1, true).toNonIndexed();
  pTopG.translate(0, 3.8, 0);
  const pineMergedGeo = mergeGeometries([pLowG, pTopG], false) ?? pLowG;
  pLowG.dispose();
  pTopG.dispose();
  const pineMat = createToyMaterial({ color: 0xffffff, roughness: 0.72 });
  const pineTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, maxPines);
  const pineFoliage = new THREE.InstancedMesh(pineMergedGeo, pineMat, maxPines);
  pineFoliage.castShadow = false;
  pineFoliage.receiveShadow = true;
  const pinePalette = [0x246b3b, 0x2d7c46, 0x1e5c34, 0x35874c];

  let pineIdx = 0;
  for (let i = 0; i < 14000 && pineIdx < maxPines; i++) {
    const rx = (hash(i * 9.1 + 11) - 0.5) * 8800;
    const rz = (hash(i * 11.7 + 13) - 0.5) * 10400;
    if (!isClearZone(rx, rz)) continue;
    const ty = getVisualTerrainHeight(rx, rz);
    const inAlpineTaiga = ty >= 32 && ty <= 144;
    const inForestBelt = ty >= 10 && ty <= 144 && getForestDensity(rx, rz) >= 0.34;
    if (!inAlpineTaiga && !inForestBelt) continue;

    const clumps = 2 + (i % 3);
    for (let k = 0; k < clumps && pineIdx < maxPines; k++) {
      const cx = rx + (k === 0 ? 0 : (hash(i * 15.1 + k * 5) - 0.5) * 17);
      const cz = rz + (k === 0 ? 0 : (hash(i * 17.3 + k * 7) - 0.5) * 17);
      const cty = k === 0 ? ty : getVisualTerrainHeight(cx, cz);
      if (cty < 8 || cty > 144) continue;
      const sc = 1.1 + hash(i * 13.3 + k) * 1.0;
      dummy.position.set(cx, cty + 2.2 * sc, cz);
      dummy.rotation.set(0, hash(i * 2.7 + k) * Math.PI * 2, 0);
      dummy.scale.set(sc * 0.9, sc, sc * 0.9);
      dummy.updateMatrix();
      pineTrunks.setMatrixAt(pineIdx, dummy.matrix);

      dummy.position.set(cx, cty + 6.4 * sc, cz);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      pineFoliage.setMatrixAt(pineIdx, dummy.matrix);

      const pCol = c.setHex(pinePalette[pineIdx % pinePalette.length]);
      pineFoliage.setColorAt(pineIdx, pCol);
      pineIdx++;
    }
  }
  pineTrunks.count = pineIdx;
  pineFoliage.count = pineIdx;
  pineTrunks.instanceMatrix.needsUpdate = true;
  pineFoliage.instanceMatrix.needsUpdate = true;
  if (pineFoliage.instanceColor) pineFoliage.instanceColor.needsUpdate = true;
  rawGroup.add(pineTrunks, pineFoliage);

  // 1c. Coastal Palms (420 cohesive shore clusters)
  const maxPalms = 420;
  const palmTrunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.45, 0.7, 7.2, 5, 1, true), trunkMat, maxPalms);
  const palmCrowns = new THREE.InstancedMesh(new THREE.ConeGeometry(3.5, 2.4, 5, 1, true), createToyMaterial({ color: 0x4bc250 }), maxPalms);
  let palmIdx = 0;
  for (let i = 0; i < 6500 && palmIdx < maxPalms; i++) {
    const rx = (hash(i * 31.7 + 17) - 0.5) * 9600;
    const rz = (hash(i * 37.3 + 19) - 0.5) * 10400;
    if (!isClearZone(rx, rz)) continue;
    if (Math.hypot(rx - 3180, rz + 1720) < 280) continue; // Keep rocky lighthouse cliffs bare!
    const ty = getVisualTerrainHeight(rx, rz);
    if (ty < 0.7 || ty > 4.6) continue;

    const sc = 0.88 + hash(i * 4.7) * 0.6;
    dummy.position.set(rx, ty + 3.4 * sc, rz);
    dummy.rotation.set(0.08 * Math.sin(i), hash(i * 3.1) * Math.PI * 2, 0.08 * Math.cos(i));
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    palmTrunks.setMatrixAt(palmIdx, dummy.matrix);

    dummy.position.set(rx, ty + 7.2 * sc, rz);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    palmCrowns.setMatrixAt(palmIdx, dummy.matrix);
    palmIdx++;
  }
  palmTrunks.count = palmIdx;
  palmCrowns.count = palmIdx;
  palmTrunks.instanceMatrix.needsUpdate = true;
  palmCrowns.instanceMatrix.needsUpdate = true;
  rawGroup.add(palmTrunks, palmCrowns);

  // 1c-bis. 360 Mossy Hillside & Coastal Boulders / Rock Outcrops (1 InstancedMesh = 1 draw call!)
  const maxBoulders = 360;
  const boulders = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(3.2, 0),
    createToyMaterial({ color: 0x7c7469, roughness: 0.9 }),
    maxBoulders,
  );
  boulders.receiveShadow = true;
  let bldIdx = 0;
  for (let i = 0; i < 4500 && bldIdx < maxBoulders; i++) {
    const rx = (hash(i * 21.3 + 5) - 0.5) * 8600;
    const rz = (hash(i * 27.9 + 9) - 0.5) * 9800;
    if (!isClearZone(rx, rz)) continue;
    const by = getVisualTerrainHeight(rx, rz);
    if (by < 1.2 || by > 155) continue;
    // Concentrate boulders near hillsides, shorelines & riverbanks
    if (by > 5 && by < 22 && hash(i * 41.1) > 0.28) continue;
    const sx = 0.7 + hash(i * 5.1) * 1.4;
    const sy = 0.45 + hash(i * 7.3) * 0.75;
    const sz = 0.7 + hash(i * 9.7) * 1.3;
    dummy.position.set(rx, by + sy * 0.4, rz);
    dummy.rotation.set(hash(i * 1.3) * 1.2, hash(i * 2.9) * Math.PI * 2, hash(i * 3.7) * 1.2);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    boulders.setMatrixAt(bldIdx++, dummy.matrix);
  }
  boulders.count = bldIdx;
  boulders.instanceMatrix.needsUpdate = true;
  rawGroup.add(boulders);

  // 1d. 12 Agricultural Farmsteads strictly inside SW Agricultural Valley & NE Farm Basin
  const farmWinMat = createToyMaterial({
    color: 0xffe49e,
    emissive: 0xffb347,
    emissiveIntensity: 0.05,
    roughness: 0.25,
    unique: true,
  });
  const barnSpots: Array<[number, number, number]> = [
    // SW agricultural valley (x -2400..-700, z 700..2100)
    [-1500, 1000, 0.25],
    [-1900, 1200, -0.4],
    [-1200, 1500, 0.9],
    [-1700, 1800, -0.2],
    [-2100, 900, 0.45],
    [-1000, 1900, 0.55],
    [-1600, 2050, -0.7],
    [-2200, 1700, 0.3],
    // NE farm basin (x 800..2100, z -2900..-1900)
    [1100, -2200, 1.1],
    [1500, -2500, -0.5],
    [1900, -2100, 0.75],
    [1300, -2700, -0.35],
    // SE farmland (x 900..2300, z 500..1500)
    [1200, 800, 0.6],
    [1700, 1100, -0.9],
    [2100, 700, 0.15],
    [1500, 1400, 1.3],
    // NW farmland & coastal plains
    [-1250, -2550, 0.4],
    [-850, -2950, -0.8],
    [-1500, -2800, 1.0],
    // Southern plains behind Allied Alpha
    [-1250, 2650, -0.35],
    [-850, 3050, 0.55],
    [-1550, 2900, 1.2],
    // Far West & East outskirts
    [-2800, 250, 0.2],
    [2500, 450, -0.5],
  ];
  const barnColors = [0xd94436, 0xe07e2c, 0xc93b32, 0xd46a2e];
  const barnRoofColors = [0x3d4854, 0x4b5866, 0x2f5a44, 0x4a4e5c];
  const cottageColors = [0xf5e5c0, 0xf2c6b6, 0xcbe3ef, 0xd8ecc4];

  barnSpots.forEach(([fx, fz, rotY], idx) => {
    const fy = getVisualTerrainHeight(fx, fz);
    if (fy < 4) return;
    const barn = buildToyBarn(18, 12, 24, barnColors[idx % barnColors.length], barnRoofColors[idx % barnRoofColors.length], farmWinMat);
    barn.position.set(fx, fy, fz);
    barn.rotation.y = rotY;
    rawGroup.add(barn);
    colliders.addBox({
      id: `farm_barn_${idx}`,
      minX: fx - 12.5,
      maxX: fx + 12.5,
      minY: fy - 2,
      maxY: fy + 21,
      minZ: fz - 13.5,
      maxZ: fz + 13.5,
      kind: 'building',
    });

    const sx = fx + Math.cos(rotY) * 16;
    const sz = fz - Math.sin(rotY) * 16;
    const sy = getVisualTerrainHeight(sx, sz);
    const silo = buildToySilo(4.3, 21);
    silo.position.set(sx, sy, sz);
    rawGroup.add(silo);
    colliders.addCylinder(`farm_silo_${idx}`, sx, sz, 4.3, sy - 2, sy + 22, 'building');

    const cx = fx - Math.cos(rotY) * 21;
    const cz = fz + Math.sin(rotY) * 17;
    const cy = getVisualTerrainHeight(cx, cz);
    if (cy > 3.5) {
      const cottage = buildToyHouse(11.5, 10.0, 12.5, cottageColors[idx % cottageColors.length], 0xc84638, farmWinMat, false, true);
      cottage.position.set(cx, cy, cz);
      cottage.rotation.y = rotY + 0.35;
      rawGroup.add(cottage);
      colliders.addBox({
        id: `farm_cottage_${idx}`,
        minX: cx - 6.8,
        maxX: cx + 6.8,
        minY: cy - 2,
        maxY: cy + 16,
        minZ: cz - 6.8,
        maxZ: cz + 6.8,
        kind: 'building',
      });
    }
  });

  // Hay Bales & Fences in Agricultural Valleys (6-sided hay bales save ~1,500 tris)
  const maxBales = 240;
  const baleGeo = new THREE.CylinderGeometry(2.0, 2.0, 2.7, 6);
  baleGeo.rotateZ(Math.PI / 2);
  const bales = new THREE.InstancedMesh(baleGeo, createToyMaterial({ color: 0xe6c14c, roughness: 0.78 }), maxBales);
  bales.receiveShadow = true;
  let baleIdx = 0;
  for (let i = 0; i < 800 && baleIdx < maxBales; i++) {
    const [bx0, bz0] = barnSpots[i % barnSpots.length];
    const ang = hash(i * 6.3 + 2) * Math.PI * 2;
    const rad = 28 + hash(i * 4.9 + 7) * 155;
    const rx = bx0 + Math.cos(ang) * rad;
    const rz = bz0 + Math.sin(ang) * rad;
    if (!isClearZone(rx, rz)) continue;
    const by = getVisualTerrainHeight(rx, rz);
    if (by < 4.5 || by > 58) continue;
    const sc = 0.85 + hash(i * 2.2) * 0.4;
    dummy.position.set(rx, by + 1.75 * sc, rz);
    dummy.rotation.set(0, hash(i * 8.1) * Math.PI, 0);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    bales.setMatrixAt(baleIdx++, dummy.matrix);
  }
  bales.count = baleIdx;
  bales.instanceMatrix.needsUpdate = true;
  rawGroup.add(bales);

  const maxFences = 220;
  const fences = new THREE.InstancedMesh(createFenceSegmentGeometry(), createToyMaterial({ color: 0x99683c, roughness: 0.82 }), maxFences);
  fences.receiveShadow = true;
  let fenceIdx = 0;
  for (let b = 0; b < barnSpots.length && fenceIdx < maxFences; b++) {
    const [bx0, bz0] = barnSpots[b];
    for (let s = 0; s < 10 && fenceIdx < maxFences; s++) {
      const rx = bx0 - 58 + s * 13;
      const rz = bz0 + 44;
      const fy = getVisualTerrainHeight(rx, rz);
      if (fy < 4) continue;
      dummy.position.set(rx, fy - 0.15, rz);
      dummy.rotation.set(0, 0.08, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      fences.setMatrixAt(fenceIdx++, dummy.matrix);
    }
  }
  fences.count = fenceIdx;
  fences.instanceMatrix.needsUpdate = true;
  rawGroup.add(fences);

  // Scenic Railway Loop routed cleanly around downtown core and crossing the Strait strictly via bridges
  const railCurve = createRailCurve();
  const railTrackHeight = (px: number, pz: number): number => {
    // Bridge deck height with SMOOTH ramp blends on both approaches. The old
    // hard switch at |z+1080|=185 made the ballast ribbon float at deck
    // height over open water past the ramp feet (railway leaving the
    // bridge, seen in survey tiles) and step abruptly at the boundary.
    const deckY = Math.abs(px - 460) < 60 ? 22.15 : 26.15;
    const dz = Math.abs(pz + 1080);
    const groundY = Math.max(0.4, getVisualTerrainHeight(px, pz));
    if (dz < 185) return deckY;
    if (dz > 265) return groundY;
    const t = (dz - 185) / 80;
    return deckY + (groundY - deckY) * (t * t * (3 - 2 * t));
  };

  // Continuous crushed-gravel railway ballast embankment + twin metallic steel rails along entire spline (only 2 draw calls!)
  const railSegs = 240;
  const bPos: number[] = [];
  const bIdx: number[] = [];
  const rPos: number[] = [];
  const rIdx: number[] = [];

  for (let i = 0; i <= railSegs; i++) {
    const u = (i % railSegs) / railSegs;
    const p = railCurve.getPointAt(u);
    const tan = railCurve.getTangentAt(u);
    const tLen = Math.hypot(tan.x, tan.z) || 1;
    const rx = -tan.z / tLen;
    const rz = tan.x / tLen;
    const dzRail = Math.abs(p.z + 1080);
    const gy = railTrackHeight(p.x, p.z);
    // Blend bridge-deck profile into the embankment profile across the ramp
    // zone (185..265 m) so crown/skirt never step at the seam, and sample
    // side ground so the gravel bed never dips below side slopes on hills.
    const bfRaw = Math.min(1, Math.max(0, (dzRail - 185) / 80));
    const bf = bfRaw * bfRaw * (3 - 2 * bfRaw);
    const sideY = Math.max(gy, getVisualTerrainHeight(p.x - rx * 2.5, p.z - rz * 2.5), getVisualTerrainHeight(p.x + rx * 2.5, p.z + rz * 2.5));
    const baseY = gy + (sideY - gy) * bf;
    const crownY = baseY + 0.08 + bf * 0.20;
    const skirtY = baseY - 0.02 - bf * 0.53;

    // Ballast 4-vertex trapezoid profile: outerL, topL, topR, outerR
    bPos.push(
      p.x - rx * 3.1, skirtY, p.z - rz * 3.1,
      p.x - rx * 2.0, crownY, p.z - rz * 2.0,
      p.x + rx * 2.0, crownY, p.z + rz * 2.0,
      p.x + rx * 3.1, skirtY, p.z + rz * 3.1,
    );

    // Twin metallic rails (gauge ~2.3 m centered at +/- 1.15 m): 2 rectangular prism profiles per segment = 8 verts
    const railBase = crownY + 0.02;
    const railTop = crownY + 0.30;
    for (const sideOffset of [-1.15, 1.15]) {
      const cx = p.x + rx * sideOffset;
      const cz = p.z + rz * sideOffset;
      const hw = 0.13;
      rPos.push(
        cx - rx * hw, railBase, cz - rz * hw,
        cx - rx * hw, railTop, cz - rz * hw,
        cx + rx * hw, railTop, cz + rz * hw,
        cx + rx * hw, railBase, cz + rz * hw,
      );
    }

    if (i < railSegs) {
      const bb0 = i * 4;
      const bb1 = (i + 1) * 4;
      for (let k = 0; k < 3; k++) {
        bIdx.push(bb0 + k, bb0 + k + 1, bb1 + k, bb0 + k + 1, bb1 + k + 1, bb1 + k);
      }

      for (let side = 0; side < 2; side++) {
        const rb0 = i * 8 + side * 4;
        const rb1 = (i + 1) * 8 + side * 4;
        for (let k = 0; k < 3; k++) {
          rIdx.push(rb0 + k, rb0 + k + 1, rb1 + k, rb0 + k + 1, rb1 + k + 1, rb1 + k);
        }
      }
    }
  }

  const ballastGeo = new THREE.BufferGeometry();
  ballastGeo.setAttribute('position', new THREE.Float32BufferAttribute(bPos, 3));
  ballastGeo.setIndex(bIdx);
  ballastGeo.computeVertexNormals();
  const ballastMesh = new THREE.Mesh(
    ballastGeo,
    createToyMaterial({ color: 0x67625a, roughness: 0.94, rimStrength: 0.02 }),
  );
  ballastMesh.receiveShadow = true;
  rawGroup.add(ballastMesh);

  const railsGeo = new THREE.BufferGeometry();
  railsGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
  railsGeo.setIndex(rIdx);
  railsGeo.computeVertexNormals();
  const railsMesh = new THREE.Mesh(
    railsGeo,
    createToyMaterial({ color: 0xc2ccd6, roughness: 0.26, metalness: 0.72 }),
  );
  rawGroup.add(railsMesh);

  // Dense creosote wooden sleepers sitting cleanly inside gravel bed beneath the steel rails
  const tiesCount = 460;
  const ties = new THREE.InstancedMesh(
    new THREE.BoxGeometry(3.8, 0.22, 0.85),
    createToyMaterial({ color: 0x4a311f, roughness: 0.88 }),
    tiesCount,
  );
  for (let i = 0; i < tiesCount; i++) {
    const p = railCurve.getPointAt(i / tiesCount);
    const tan = railCurve.getTangentAt(i / tiesCount);
    const dzRail = Math.abs(p.z + 1080);
    const gy = railTrackHeight(p.x, p.z);
    const bfRaw = Math.min(1, Math.max(0, (dzRail - 185) / 80));
    const bf = bfRaw * bfRaw * (3 - 2 * bfRaw);
    const tLen = Math.hypot(tan.x, tan.z) || 1;
    const rx = -tan.z / tLen;
    const rz = tan.x / tLen;
    const sideY = Math.max(gy, getVisualTerrainHeight(p.x - rx * 2.0, p.z - rz * 2.0), getVisualTerrainHeight(p.x + rx * 2.0, p.z + rz * 2.0));
    const baseY = gy + (sideY - gy) * bf;
    dummy.position.set(p.x, baseY + 0.04 + bf * 0.18, p.z);
    dummy.rotation.set(0, Math.atan2(tan.x, tan.z), 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    ties.setMatrixAt(i, dummy.matrix);
  }
  ties.instanceMatrix.needsUpdate = true;
  rawGroup.add(ties);

  // Dual Animated Trains (2 trains x 5 cars = 10 instances -> only 2 draw calls!)
  const trainBodiesInst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(4.0, 3.2, 10.2),
    createToyMaterial({ color: 0xffffff }),
    10,
  );
  trainBodiesInst.castShadow = true;
  trainBodiesInst.frustumCulled = false;
  const locoChimneyGeo = new THREE.CylinderGeometry(0.75, 0.9, 2.8, 7);
  const trainStacksInst = new THREE.InstancedMesh(
    locoChimneyGeo,
    createToyMaterial({ color: 0x2a313a }),
    2,
  );
  trainStacksInst.frustumCulled = false;
  const locoColors = [0xd93829, 0x2b7de9, 0xf2a922, 0x27ae60, 0xd9483b];
  for (let i = 0; i < 10; i++) {
    trainBodiesInst.setColorAt(i, c.setHex(locoColors[i % 5]));
  }
  if (trainBodiesInst.instanceColor) trainBodiesInst.instanceColor.needsUpdate = true;
  rawGroup.add(trainBodiesInst, trainStacksInst);

  // 2. 6 Animated Toy Ships cruising open water channels
  const ships: ShipState[] = [];
  const hullColors = [0xd93829, 0x2b7de9, 0x1ca898, 0xe59a24, 0xd9483b, 0x3f8ae2];
  const shipRoutes = [
    { cx: 110, cz: -1080, rx: 900, rz: 45, ang: 0.0, spd: 0.024 },
    { cx: 1650, cz: -320, rx: 28, rz: 420, ang: 1.5, spd: 0.030 },
    { cx: 2600, cz: -900, rx: 300, rz: 600, ang: 2.2, spd: 0.025 },
    { cx: -3200, cz: 200, rx: 340, rz: 620, ang: 5.1, spd: 0.024 },
    { cx: 100, cz: 4200, rx: 1100, rz: 160, ang: 1.1, spd: 0.020 },
    { cx: -120, cz: -4600, rx: 1200, rz: 180, ang: 3.8, spd: 0.022 },
    { cx: -2450, cz: -1120, rx: 120, rz: 90, ang: 0.7, spd: 0.018 },
  ];
  const wakeMat = new THREE.MeshBasicMaterial({ color: 0xe6f8ff, transparent: true, opacity: 0.42 });
  const whiteShipMat = createToyMaterial({ color: 0xf7f5ef });
  const darkFunnelMat = createToyMaterial({ color: 0x2a313a });

  shipRoutes.forEach((rt, idx) => {
    const sg = new THREE.Group();
    sg.name = `ship_${idx}`;
    sg.userData.dynamic = true;
    const hull = new THREE.Mesh(new THREE.BoxGeometry(11, 5.5, 34), createToyMaterial({ color: hullColors[idx % hullColors.length] }));
    hull.position.y = 2.2;
    hull.castShadow = true;
    sg.add(hull);
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(8, 6.5, 13), whiteShipMat);
    cabin.position.set(0, 7.5, -2);
    sg.add(cabin);
    const funnel = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.6, 6, 8), darkFunnelMat);
    funnel.position.set(0, 12.2, 2);
    sg.add(funnel);
    const wake = new THREE.Mesh(new THREE.PlaneGeometry(10, 26), wakeMat);
    wake.rotation.x = -Math.PI / 2;
    wake.position.set(0, 0.35, 29);
    sg.add(wake);
    rawGroup.add(sg);
    ships.push({ group: sg, centerX: rt.cx, centerZ: rt.cz, rx: rt.rx, rz: rt.rz, angle: rt.ang, speed: rt.spd });
  });

  // 2b. 12 Animated Coastal Patrol & Fishing Boats (2 InstancedMeshes = 2 draw calls!)
  const boatRoutes: PatrolBoatState[] = [
    { centerX: -890, centerZ: -920, rx: 140, rz: 48, angle: 0.2, speed: 0.08 },
    { centerX: -540, centerZ: -1020, rx: 180, rz: 40, angle: 1.4, speed: 0.06 },
    { centerX: -1400, centerZ: -1080, rx: 240, rz: 55, angle: 2.8, speed: 0.05 },
    { centerX: 160, centerZ: -1120, rx: 210, rz: 45, angle: 4.1, speed: 0.07 },
    { centerX: 820, centerZ: -1050, rx: 280, rz: 60, angle: 0.9, speed: 0.05 },
    { centerX: 2950, centerZ: -1350, rx: 160, rz: 220, angle: 1.7, speed: 0.06 },
    { centerX: 2950, centerZ: -450, rx: 140, rz: 190, angle: 3.3, speed: 0.05 },
    { centerX: -2450, centerZ: -1120, rx: 165, rz: 135, angle: 2.1, speed: 0.07 },
    { centerX: -2800, centerZ: -1650, rx: 200, rz: 150, angle: 5.2, speed: 0.05 },
    { centerX: -1250, centerZ: -3500, rx: 320, rz: 110, angle: 0.5, speed: 0.04 },
    { centerX: 2900, centerZ: 1500, rx: 150, rz: 320, angle: 2.4, speed: 0.05 },
    { centerX: -2800, centerZ: 3100, rx: 260, rz: 140, angle: 4.5, speed: 0.05 },
  ];
  const pBoatGeo = (() => {
    const hG = new THREE.BoxGeometry(4.2, 2.2, 12.5).toNonIndexed();
    hG.translate(0, 1.1, 0);
    const cG = new THREE.BoxGeometry(3.0, 2.0, 4.6).toNonIndexed();
    cG.translate(0, 3.0, -1.2);
    if (hG.attributes.uv) hG.deleteAttribute('uv');
    if (cG.attributes.uv) cG.deleteAttribute('uv');
    return mergeGeometries([hG, cG], false) ?? hG;
  })();
  const patrolBoatsInst = new THREE.InstancedMesh(pBoatGeo, createToyMaterial({ color: 0xffffff }), boatRoutes.length);
  const patrolWakesInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(4.0, 11.0), wakeMat, boatRoutes.length);
  patrolWakesInst.geometry.rotateX(-Math.PI / 2);
  patrolBoatsInst.frustumCulled = false;
  patrolWakesInst.frustumCulled = false;
  const boatPalette = [0xf8f6f0, 0x3b9eff, 0xe86b3a, 0x2ea87e, 0xf4b41a];
  for (let i = 0; i < boatRoutes.length; i++) {
    patrolBoatsInst.setColorAt(i, c.setHex(boatPalette[i % boatPalette.length]));
  }
  if (patrolBoatsInst.instanceColor) patrolBoatsInst.instanceColor.needsUpdate = true;
  rawGroup.add(patrolBoatsInst, patrolWakesInst);

  // 3. 36 Instanced Highway & City Vehicles patrolling all islands, bridges & airfields (2 draw calls total!)
  const roadLoops: Array<Array<[number, number]>> = [
    [[-180, 1180], [-180, 520], [140, -110], [-180, 520]],
    [[140, -110], [-520, -165], [-1050, -220], [-520, -165]],
    [[140, -110], [1120, 260], [140, -110], [-180, 1180]],
    [[-240, -820], [-240, -1340], [-710, -1850], [360, -1520], [-710, -1850], [-240, -1340]],
    [[-180, 1180], [-1500, 1000], [-2300, 1500], [-1500, 1000]],
    [[-1120, -820], [-1120, -1340], [-1820, 720], [-1120, -820]],
    [[0, -2300], [0, -2975], [2550, -1975], [0, -2300]],
    [[-460, 160], [420, 160], [420, -580], [-460, -580]],
    [[460, -820], [460, -1340], [460, -1620], [460, -1340]],
    [[0, 2150], [1020, 1780], [1480, 2380], [1020, 1780]],
    [[0, -2300], [-1250, -3100], [-710, -1850], [-1250, -3100]],
    [[-1050, -220], [-2550, -280], [-2650, 1050], [-2550, -280]],
  ];
  const roadVehicles: RoadVehicleState[] = [];
  const carColors = [0xd94436, 0x2f80ed, 0xf2a922, 0x27ae60, 0xe67e22, 0xe8edf2, 0x7b8896];
  const vehicleTotal = 36;
  const vehicleChassis = new THREE.InstancedMesh(
    new THREE.BoxGeometry(3.2, 1.8, 6.2),
    createToyMaterial({ color: 0xffffff }),
    vehicleTotal,
  );
  const vehicleCabins = new THREE.InstancedMesh(
    new THREE.BoxGeometry(2.8, 1.3, 3.0),
    whiteShipMat,
    vehicleTotal,
  );
  vehicleChassis.frustumCulled = false;
  vehicleCabins.frustumCulled = false;
  for (let i = 0; i < vehicleTotal; i++) {
    const wps = roadLoops[i % roadLoops.length];
    const startWp = Math.floor(i / roadLoops.length) % wps.length;
    const nextWp = (startWp + 1) % wps.length;
    const [ax, az] = wps[startWp];
    const [bx, bz] = wps[nextWp];
    const t0 = ((i * 0.37) % 0.85) + 0.05;
    roadVehicles.push({
      waypoints: wps,
      wpIndex: nextWp,
      posX: ax + (bx - ax) * t0,
      posZ: az + (bz - az) * t0,
      rotY: Math.atan2(bx - ax, bz - az),
      speedMs: 14 + (i % 6) * 2.2,
    });
    vehicleChassis.setColorAt(i, c.setHex(carColors[i % carColors.length]));
  }
  if (vehicleChassis.instanceColor) vehicleChassis.instanceColor.needsUpdate = true;
  rawGroup.add(vehicleChassis, vehicleCabins);

  // 4. 14 Shootable Hot-Air Balloons with Burst Shreds & Physically Falling Wooden Baskets!
  const balloons: BalloonState[] = [];
  const balloonPositions: Array<[number, number, number, number]> = [
    [-520, 175, 420, 0xff5a52],
    [280, 195, -540, 0xffc83d],
    [1260, 215, -380, 0x3ec6ff],
    [-920, 220, 380, 0x56d86e],
    [480, 185, 760, 0xff7eb3],
    [-160, 165, -1080, 0xff9f3b],
    [-1120, 210, 1180, 0x9b59b6],
    [680, 245, 1380, 0xff5a52],
    [1320, 195, 420, 0x3ec6ff],
    [440, 295, 2020, 0xffc83d],
    [960, 270, 1780, 0xff5a52],
    [-1620, 190, -1060, 0x56d86e],
    [2900, 200, -1500, 0xff9f3b],
    [-680, 220, -1620, 0xff7eb3],
    [-2600, 230, 900, 0x3ec6ff],
    [2400, 210, -2400, 0xff5a52],
    [-180, 260, 2600, 0x56d86e],
    [900, 240, -900, 0xffc83d],
  ];

  const bCount = balloonPositions.length;
  const balloonEnvelopes = new THREE.InstancedMesh(
    new THREE.SphereGeometry(12.0, 12, 9),
    createToyMaterial({ color: 0xffffff, roughness: 0.48, rimStrength: 0.35 }),
    bCount,
  );
  const balloonStripes = new THREE.InstancedMesh(
    new THREE.SphereGeometry(12.2, 12, 5, 0, Math.PI * 2, Math.PI * 0.35, Math.PI * 0.3),
    createToyMaterial({ color: 0xfaf6ec, roughness: 0.48, rimStrength: 0.3 }),
    bCount,
  );
  const balloonBaskets = new THREE.InstancedMesh(
    createWickerBasketGeometry(),
    createToyMaterial({ color: 0x9e6b3b, roughness: 0.85 }),
    bCount,
  );
  balloonEnvelopes.frustumCulled = false;
  balloonStripes.frustumCulled = false;
  balloonBaskets.frustumCulled = false;
  rawGroup.add(balloonEnvelopes, balloonStripes, balloonBaskets);

  balloonPositions.forEach(([bx, by, bz, colHex], idx) => {
    balloonEnvelopes.setColorAt(idx, c.setHex(colHex));

    const id = `balloon_${idx}`;
    const bState: BalloonState = {
      id,
      index: idx,
      colorHex: colHex,
      baseX: bx,
      baseY: by,
      baseZ: bz,
      rotY: idx * 0.4,
      phase: idx * 1.1,
      alive: true,
      respawnTimer: 0,
      fallingBasket: {
        active: false,
        pos: new THREE.Vector3(bx, by - 20.5, bz),
        vel: new THREE.Vector3(),
        rot: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        grounded: false,
        splashTriggered: false,
      },
    };
    balloons.push(bState);

    colliders.addBalloon(id, { x: bx, y: by, z: bz }, 13.0, () => {
      bState.alive = false;
      bState.respawnTimer = 18;
      const burstY = bState.baseY + Math.sin(t * 0.9 + bState.phase) * 7.5;

      // Detach & launch physical falling wicker basket (immediate downward drop!)
      const fb = bState.fallingBasket;
      fb.active = true;
      fb.grounded = false;
      fb.splashTriggered = false;
      fb.pos.set(bx, burstY - 20.5, bz);
      fb.rot.set(0, bState.rotY, 0);
      fb.vel.set((Math.random() - 0.5) * 6, -3.5, (Math.random() - 0.5) * 6);
      fb.angVel.set((Math.random() - 0.5) * 3.8, (Math.random() - 0.5) * 2.6, (Math.random() - 0.5) * 3.8);

      onBalloonPop({ x: bx, y: burstY, z: bz }, colHex);
    });
  });
  if (balloonEnvelopes.instanceColor) balloonEnvelopes.instanceColor.needsUpdate = true;

  // 5. High-Voltage Steel Power Pylons from Hydro Dam (1650, 320) to Refinery (440, 140) (1 InstancedMesh = 1 draw call!)
  {
    const pParts: THREE.BufferGeometry[] = [];
    const addBeam = (w: number, h: number, d: number, x: number, y: number, z: number, rz = 0) => {
      const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
      if (g.attributes.uv) g.deleteAttribute('uv');
      if (rz !== 0) g.rotateZ(rz);
      g.translate(x, y, z);
      pParts.push(g);
    };
    addBeam(0.9, 28, 0.9, -2.0, 14, 0, -0.09);
    addBeam(0.9, 28, 0.9, 2.0, 14, 0, 0.09);
    addBeam(14, 0.7, 0.8, 0, 21.5, 0);
    addBeam(11, 0.6, 0.8, 0, 26.0, 0);
    const pylonGeo = mergeGeometries(pParts, false) ?? new THREE.BoxGeometry(2, 26, 2);
    const pylonSpots: Array<[number, number]> = [];
    const pylonN = 10;
    for (let i = 0; i < pylonN; i++) {
      const u = (i + 0.5) / pylonN;
      const px = WORLD_LANDMARKS.hydroDam.x * (1 - u) + WORLD_LANDMARKS.refinery.x * u;
      const pz = (WORLD_LANDMARKS.hydroDam.z - 65) * (1 - u) + (WORLD_LANDMARKS.refinery.z - 90) * u;
      if (isClearZone(px, pz) && getVisualTerrainHeight(px, pz) > 4.5) {
        pylonSpots.push([px, pz]);
      }
    }
    if (pylonSpots.length > 0) {
      const pylons = new THREE.InstancedMesh(
        pylonGeo,
        createToyMaterial({ color: 0x62707d, roughness: 0.55, metalness: 0.25 }),
        pylonSpots.length,
      );
      const yaw = Math.atan2(
        WORLD_LANDMARKS.refinery.x - WORLD_LANDMARKS.hydroDam.x,
        WORLD_LANDMARKS.refinery.z - WORLD_LANDMARKS.hydroDam.z,
      );
      pylonSpots.forEach(([px, pz], i) => {
        const py = getVisualTerrainHeight(px, pz);
        dummy.position.set(px, py - 0.5, pz);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        pylons.setMatrixAt(i, dummy.matrix);
      });
      pylons.instanceMatrix.needsUpdate = true;
      rawGroup.add(pylons);
    }
  }

  // 6. 72 Circling Toy Seagulls across Harbor, Lighthouse, East Bay & Carrier Bay (0 extra draw calls)
  const gullGeo = new THREE.BoxGeometry(2.2, 0.25, 0.6);
  const gulls = new THREE.InstancedMesh(gullGeo, createToyMaterial({ color: 0xffffff }), 72);
  gulls.frustumCulled = false;
  rawGroup.add(gulls);

  const batchedProps = mergeStaticGroup(rawGroup, 'living_props_batched');
  scene.add(batchedProps);

  // Re-bind dynamic references to compacted pivots
  for (const s of ships) {
    s.group = (batchedProps.getObjectByName(s.group.name) as THREE.Group) ?? s.group;
  }

  let t = 0;
  let instUploadAccum = 0.05;
  return {
    setQuality(quality: QualityPreset) {
      const isHigh = quality === 'high';
      const treeScale = isHigh ? 1.0 : quality === 'medium' ? 0.45 : 0.18;
      blTrunks.count = Math.round(blIdx * treeScale);
      blCrowns.count = Math.round(blIdx * treeScale);
      pineTrunks.count = Math.round(pineIdx * treeScale);
      pineFoliage.count = Math.round(pineIdx * treeScale);
      palmTrunks.count = Math.round(palmIdx * treeScale);
      palmCrowns.count = Math.round(palmIdx * treeScale);
      boulders.visible = quality !== 'low';
      vehicleChassis.visible = quality !== 'low';
      vehicleCabins.visible = quality !== 'low';
      patrolBoatsInst.visible = quality !== 'low';
      patrolWakesInst.visible = quality !== 'low';

      const showMediumProps = isHigh;
      bales.visible = showMediumProps;
      fences.visible = showMediumProps;
      gulls.visible = showMediumProps;
      ties.visible = quality !== 'low';
    },
    update(dt: number, nightFactor = 0) {
      t += dt;
      farmWinMat.emissiveIntensity = 0.04 + nightFactor * 1.45;

      const baseProg = (t * 0.0065) % 1;
      for (let trainIdx = 0; trainIdx < 2; trainIdx++) {
        const offsetU = trainIdx * 0.5;
        for (let cIdx = 0; cIdx < 5; cIdx++) {
          const u = (baseProg + offsetU - cIdx * 0.0024 + 2) % 1;
          const p = railCurve.getPointAt(u);
          const tan = railCurve.getTangentAt(u);
          const yaw = Math.atan2(tan.x, tan.z) + Math.PI;
          // Ride the same blended track height as the ribbon/sleepers so the
          // train ramps smoothly onto/off bridges instead of stepping at the
          // old hard |z+1080|=185 switch (+0.38 on-deck rail top, +0.58 crown).
          const trainBaseY =
            railTrackHeight(p.x, p.z) + (Math.abs(p.z + 1080) < 185 ? 0.38 : 0.58);
          dummy.position.set(p.x, trainBaseY + 1.60, p.z);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          trainBodiesInst.setMatrixAt(trainIdx * 5 + cIdx, dummy.matrix);
          if (cIdx === 0) {
            dummy.position.set(p.x + Math.sin(yaw) * 3.0, trainBaseY + 3.9, p.z + Math.cos(yaw) * 3.0);
            dummy.updateMatrix();
            trainStacksInst.setMatrixAt(trainIdx, dummy.matrix);
          }
        }
      }
      trainBodiesInst.instanceMatrix.needsUpdate = true;
      trainStacksInst.instanceMatrix.needsUpdate = true;

      for (const s of ships) {
        s.angle += s.speed * dt;
        const nx = s.centerX + Math.cos(s.angle) * s.rx;
        const nz = s.centerZ + Math.sin(s.angle) * s.rz;
        const dx = -Math.sin(s.angle) * s.rx;
        const dz = Math.cos(s.angle) * s.rz;
        s.group.position.set(nx, Math.sin(t * 1.5 + s.angle) * 0.25, nz);
        s.group.rotation.y = Math.atan2(dx, dz) + Math.PI;
      }

      if (patrolBoatsInst.visible) {
        for (let i = 0; i < boatRoutes.length; i++) {
          const br = boatRoutes[i];
          br.angle += br.speed * dt;
          const bx = br.centerX + Math.cos(br.angle) * br.rx;
          const bz = br.centerZ + Math.sin(br.angle) * br.rz;
          const dx = -Math.sin(br.angle) * br.rx;
          const dz = Math.cos(br.angle) * br.rz;
          const yaw = Math.atan2(dx, dz) + Math.PI;
          dummy.position.set(bx, Math.sin(t * 2.1 + i) * 0.18, bz);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.setScalar(1);
          dummy.updateMatrix();
          patrolBoatsInst.setMatrixAt(i, dummy.matrix);
          dummy.position.set(bx - Math.sin(yaw) * 10.5, 0.28, bz - Math.cos(yaw) * 10.5);
          dummy.updateMatrix();
          patrolWakesInst.setMatrixAt(i, dummy.matrix);
        }
        patrolBoatsInst.instanceMatrix.needsUpdate = true;
        patrolWakesInst.instanceMatrix.needsUpdate = true;
      }

      if (vehicleChassis.visible) {
        for (let i = 0; i < roadVehicles.length; i++) {
          const v = roadVehicles[i];
          const [tx, tz] = v.waypoints[v.wpIndex];
          const dx = tx - v.posX;
          const dz = tz - v.posZ;
          const dist = Math.hypot(dx, dz);
          if (dist < 10) {
            v.wpIndex = (v.wpIndex + 1) % v.waypoints.length;
          } else {
            const step = Math.min(dist, v.speedMs * dt);
            v.posX += (dx / dist) * step;
            v.posZ += (dz / dist) * step;
            v.rotY = Math.atan2(dx, dz);
          }
          const gy = Math.max(0, queryDrivableSurfaceHeight(v.posX, v.posZ).height);
          dummy.position.set(v.posX, gy + 1.4, v.posZ);
          dummy.rotation.set(0, v.rotY, 0);
          dummy.scale.setScalar(1);
          dummy.updateMatrix();
          vehicleChassis.setMatrixAt(i, dummy.matrix);
          dummy.position.set(v.posX - Math.sin(v.rotY) * 0.6, gy + 2.8, v.posZ - Math.cos(v.rotY) * 0.6);
          dummy.updateMatrix();
          vehicleCabins.setMatrixAt(i, dummy.matrix);
        }
        vehicleChassis.instanceMatrix.needsUpdate = true;
        vehicleCabins.instanceMatrix.needsUpdate = true;
      }

      // Integrate actively falling wicker baskets EVERY frame for crisp high-gravity plummet
      let anyFallingBasket = false;
      for (let i = 0; i < balloons.length; i++) {
        const b = balloons[i];
        const fb = b.fallingBasket;
        if (!b.alive && fb.active && !fb.grounded) {
          anyFallingBasket = true;
          fb.vel.y -= 24.0 * dt;
          fb.vel.multiplyScalar(Math.max(0, 1 - 0.035 * dt));
          fb.pos.addScaledVector(fb.vel, dt);
          fb.rot.x += fb.angVel.x * dt;
          fb.rot.y += fb.angVel.y * dt;
          fb.rot.z += fb.angVel.z * dt;

          const groundY = getVisualTerrainHeight(fb.pos.x, fb.pos.z);
          const floorY = Math.max(0, groundY) + 2.2;
          if (fb.pos.y <= floorY) {
            fb.pos.y = floorY;
            if (groundY <= 0.2 && !fb.splashTriggered) {
              fb.splashTriggered = true;
              onWaterSplash?.(fb.pos.x, fb.pos.z);
            }
            if (Math.abs(fb.vel.y) > 5.5 && groundY > 0.2) {
              fb.vel.y = -fb.vel.y * 0.26;
              fb.vel.x *= 0.5;
              fb.vel.z *= 0.5;
              fb.angVel.multiplyScalar(0.5);
            } else {
              fb.grounded = true;
              fb.vel.set(0, 0, 0);
              fb.rot.set(0.35, b.rotY, 0.22);
            }
          }
          dummy.position.copy(fb.pos);
          dummy.rotation.set(fb.rot.x, fb.rot.y, fb.rot.z);
          dummy.scale.setScalar(1);
          dummy.updateMatrix();
          balloonBaskets.setMatrixAt(i, dummy.matrix);
        }
      }
      if (anyFallingBasket) {
        balloonBaskets.instanceMatrix.needsUpdate = true;
      }

      instUploadAccum += dt;
      const shouldUploadInst = instUploadAccum >= 0.033;
      if (shouldUploadInst) {
        instUploadAccum = 0;
        for (let i = 0; i < balloons.length; i++) {
          const b = balloons[i];
          const fb = b.fallingBasket;
          if (!b.alive) {
            dummy.position.set(b.baseX, -500, b.baseZ);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.setScalar(0.0001);
            dummy.updateMatrix();
            balloonEnvelopes.setMatrixAt(i, dummy.matrix);
            balloonStripes.setMatrixAt(i, dummy.matrix);

            if (!fb.active || fb.grounded) {
              dummy.position.copy(fb.pos);
              dummy.rotation.set(fb.rot.x, fb.rot.y, fb.rot.z);
              dummy.scale.setScalar(1);
              dummy.updateMatrix();
              balloonBaskets.setMatrixAt(i, dummy.matrix);
            }

            b.respawnTimer -= 0.033;
            if (b.respawnTimer <= 0) {
              b.alive = true;
              fb.active = false;
              const cEntry = colliders.dynamicBalloons.find((db) => db.id === b.id);
              if (cEntry) cEntry.alive = true;
            }
            continue;
          }

          const ny = b.baseY + Math.sin(t * 0.9 + b.phase) * 7.5;
          b.rotY += 0.033 * 0.15;
          dummy.position.set(b.baseX, ny, b.baseZ);
          dummy.rotation.set(0, b.rotY, 0);
          dummy.scale.set(1, 1.24, 1);
          dummy.updateMatrix();
          balloonEnvelopes.setMatrixAt(i, dummy.matrix);
          balloonStripes.setMatrixAt(i, dummy.matrix);

          dummy.position.set(b.baseX, ny - 20.5, b.baseZ);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          balloonBaskets.setMatrixAt(i, dummy.matrix);

          const cEntry = colliders.dynamicBalloons.find((db) => db.id === b.id);
          if (cEntry) cEntry.pos.y = ny;
        }
        balloonEnvelopes.instanceMatrix.needsUpdate = true;
        balloonStripes.instanceMatrix.needsUpdate = true;
        balloonBaskets.instanceMatrix.needsUpdate = true;

        if (gulls.visible) {
          for (let i = 0; i < 72; i++) {
            const a = t * 0.45 + (i / 72) * Math.PI * 2;
            const r = 130 + (i % 4) * 75;
            const flock = i % 4;
            const cx = flock === 0 ? -920 : flock === 1 ? WORLD_LANDMARKS.lighthouse.x : flock === 2 ? WORLD_LANDMARKS.eastBayVillage.x : WORLD_LANDMARKS.carrier.x;
            const cz = flock === 0 ? -820 : flock === 1 ? WORLD_LANDMARKS.lighthouse.z : flock === 2 ? WORLD_LANDMARKS.eastBayVillage.z - 220 : WORLD_LANDMARKS.carrier.z;
            const gx = cx + Math.cos(a) * r;
            const gz = cz + Math.sin(a) * r;
            const gy = 54 + Math.sin(t * 3 + i) * 5;
            dummy.position.set(gx, gy, gz);
            dummy.rotation.set(0, -a, Math.sin(t * 8 + i) * 0.25);
            dummy.scale.setScalar(1);
            dummy.updateMatrix();
            gulls.setMatrixAt(i, dummy.matrix);
          }
          gulls.instanceMatrix.needsUpdate = true;
        }
      }
    },
  };
}
