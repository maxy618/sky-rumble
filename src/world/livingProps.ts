import * as THREE from 'three';
import { createToyMaterial } from '../render/toonPbrMaterial';
import {
  buildToyBarn,
  buildToyHouse,
  buildToySilo,
  createFenceSegmentGeometry,
} from './architecture';
import { ColliderWorld } from './colliderWorld';
import { getVisualTerrainHeight } from './islandTerrain';

export interface LivingPropsRuntime {
  update: (dt: number, nightFactor?: number) => void;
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
  group: THREE.Group;
  waypoints: Array<[number, number]>;
  wpIndex: number;
  posX: number;
  posZ: number;
  speedMs: number;
}

interface BalloonState {
  id: string;
  group: THREE.Group;
  baseY: number;
  phase: number;
  alive: boolean;
  respawnTimer: number;
}

export function buildLivingProps(
  scene: THREE.Scene,
  colliders: ColliderWorld,
  onBalloonPop: () => void,
): LivingPropsRuntime {
  const group = new THREE.Group();

  const isClearZone = (x: number, z: number): boolean => {
    if (Math.abs(x - 65) < 252 && Math.abs(z + 15) < 855) return false;
    if (Math.abs(x + 800) < 345 && Math.abs(z + 720) < 290) return false;
    if (Math.abs(x + 1820) < 115 && Math.abs(z - 220) < 395) return false;
    if (Math.abs(x - 960) < 130 && Math.abs(z - 860) < 110) return false;
    if (Math.hypot(x - 840, z + 1840) < 75) return false;
    if (Math.hypot(x - 380, z - 1480) < 85) return false;
    if (Math.hypot(x + 360, z - 1620) < 75) return false;
    if (Math.hypot(x - 20, z - 1480) < 95) return false;
    if (Math.hypot(x - 1320, z + 180) < 210) return false;
    if (Math.abs(x - 1320) < 195 && z > 210 && z < 760) return false;
    if (Math.hypot(x + 240, z + 1240) < 230) return false;
    if (Math.abs(x + 620) < 180 && Math.abs(z + 1090) < 95) return false;
    return true;
  };

  const hash = (n: number): number => {
    const s = Math.sin(n * 127.1 + 31.7) * 43758.5453;
    return s - Math.floor(s);
  };

  const dummy = new THREE.Object3D();
  const c = new THREE.Color();

  // 1a. 2,200 Dense Broadleaf Oak/Maple Forest Trees (instanced -> only 2 draw calls!)
  const maxBroadleaf = 2200;
  const trunkGeo = new THREE.CylinderGeometry(0.85, 1.3, 4.6, 6);
  const crownGeo = new THREE.IcosahedronGeometry(3.5, 1);
  const trunkMat = createToyMaterial({ color: 0x734a2d, roughness: 0.8 });
  const crownMat = createToyMaterial({ color: 0xffffff, roughness: 0.68 });

  const blTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, maxBroadleaf);
  const blCrowns = new THREE.InstancedMesh(crownGeo, crownMat, maxBroadleaf);
  blTrunks.castShadow = false;
  blCrowns.castShadow = true;
  blCrowns.receiveShadow = true;

  const leafPalette = [0x389e47, 0x4db848, 0x2f8543, 0x67bf45, 0x8cc63f];
  const groveCenters: Array<[number, number, number]> = [
    [-330, -360, 145],
    [-350, 95, 130],
    [-420, 480, 150],
    [375, -430, 145],
    [400, 160, 140],
    [450, 560, 155],
    [-220, 940, 170],
    [220, -760, 125],
    [-860, 260, 160],
    [-580, -180, 130],
    [820, -480, 165],
    [860, 420, 165],
    [-1320, 220, 165],
    [-640, 1220, 185],
    [440, -1650, 165],
    [-320, -1720, 155],
    [1640, -420, 150],
    [-1560, -320, 160],
  ];

  let blIdx = 0;
  for (let i = 0; i < 6500 && blIdx < maxBroadleaf; i++) {
    let rx: number;
    let rz: number;
    if (i < 3400) {
      const [gx, gz, rad] = groveCenters[i % groveCenters.length];
      const ang = hash(i * 1.3 + 5) * Math.PI * 2;
      const rr = Math.pow(hash(i * 2.1 + 9), 0.62) * rad;
      rx = gx + Math.cos(ang) * rr;
      rz = gz + Math.sin(ang) * rr;
    } else if (i < 4200) {
      const row = i % 10;
      const t = (i - 3400) / 800;
      rx = -1450 + row * 310 + (hash(i * 2.9) - 0.5) * 16;
      rz = -850 + t * 1850;
    } else {
      rx = (hash(i * 3.7 + 1) - 0.5) * 6400;
      rz = (hash(i * 5.3 + 2) - 0.5) * 6400;
    }
    if (!isClearZone(rx, rz)) continue;
    const ty = getVisualTerrainHeight(rx, rz);
    if (ty < 4.5 || ty > 72) continue;

    const sc = 0.9 + hash(i * 7.1) * 0.95;
    dummy.position.set(rx, ty + 2.0 * sc, rz);
    dummy.rotation.set(0, hash(i * 4.2) * Math.PI * 2, 0);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    blTrunks.setMatrixAt(blIdx, dummy.matrix);

    dummy.position.set(rx, ty + 5.9 * sc, rz);
    dummy.scale.set(sc * 1.08, sc * 1.24, sc * 1.08);
    dummy.updateMatrix();
    blCrowns.setMatrixAt(blIdx, dummy.matrix);
    blCrowns.setColorAt(blIdx, c.setHex(leafPalette[blIdx % leafPalette.length]));
    blIdx++;
  }
  blTrunks.count = blIdx;
  blCrowns.count = blIdx;
  blTrunks.instanceMatrix.needsUpdate = true;
  blCrowns.instanceMatrix.needsUpdate = true;
  if (blCrowns.instanceColor) blCrowns.instanceColor.needsUpdate = true;
  group.add(blTrunks, blCrowns);

  // 1b. 1,800 Layered Alpine Conifer / Pine Trees covering high hills & canyon ridges
  const maxPines = 1800;
  const pineLowGeo = new THREE.ConeGeometry(3.4, 6.2, 7);
  const pineTopGeo = new THREE.ConeGeometry(2.4, 5.2, 7);
  const pineMat = createToyMaterial({ color: 0xffffff, roughness: 0.72 });
  const pineTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, maxPines);
  const pineLow = new THREE.InstancedMesh(pineLowGeo, pineMat, maxPines);
  const pineTop = new THREE.InstancedMesh(pineTopGeo, pineMat, maxPines);
  pineTrunks.castShadow = false;
  pineLow.castShadow = true;
  pineTop.castShadow = false;
  const pinePalette = [0x246b3b, 0x2d7c46, 0x1e5c34, 0x35874c];

  let pineIdx = 0;
  for (let i = 0; i < 8200 && pineIdx < maxPines; i++) {
    const rx = (hash(i * 9.1 + 11) - 0.5) * 6400;
    const rz = (hash(i * 11.7 + 13) - 0.5) * 6400;
    if (!isClearZone(rx, rz)) continue;
    const ty = getVisualTerrainHeight(rx, rz);
    if (ty < 24 || ty > 144) continue;

    const sc = 0.95 + hash(i * 13.3) * 1.05;
    dummy.position.set(rx, ty + 2.0 * sc, rz);
    dummy.rotation.set(0, hash(i * 2.7) * Math.PI * 2, 0);
    dummy.scale.set(sc * 0.9, sc, sc * 0.9);
    dummy.updateMatrix();
    pineTrunks.setMatrixAt(pineIdx, dummy.matrix);

    dummy.position.set(rx, ty + 6.0 * sc, rz);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    pineLow.setMatrixAt(pineIdx, dummy.matrix);

    dummy.position.set(rx, ty + 9.4 * sc, rz);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    pineTop.setMatrixAt(pineIdx, dummy.matrix);

    const pCol = c.setHex(pinePalette[pineIdx % pinePalette.length]);
    pineLow.setColorAt(pineIdx, pCol);
    pineTop.setColorAt(pineIdx, pCol);
    pineIdx++;
  }
  pineTrunks.count = pineIdx;
  pineLow.count = pineIdx;
  pineTop.count = pineIdx;
  pineTrunks.instanceMatrix.needsUpdate = true;
  pineLow.instanceMatrix.needsUpdate = true;
  pineTop.instanceMatrix.needsUpdate = true;
  if (pineLow.instanceColor) pineLow.instanceColor.needsUpdate = true;
  if (pineTop.instanceColor) pineTop.instanceColor.needsUpdate = true;
  group.add(pineTrunks, pineLow, pineTop);

  // 1c. 550 Autumn / Golden Birch Trees for rich biome color variety
  const maxBirch = 550;
  const birchTrunks = new THREE.InstancedMesh(trunkGeo, createToyMaterial({ color: 0xe6e0d4, roughness: 0.78 }), maxBirch);
  const birchCrowns = new THREE.InstancedMesh(crownGeo, crownMat, maxBirch);
  birchCrowns.castShadow = true;
  const birchPalette = [0xf2b738, 0xe88b2e, 0xf5cf56, 0xda6932];
  let birchIdx = 0;
  for (let i = 0; i < 4200 && birchIdx < maxBirch; i++) {
    const rx = (hash(i * 19.3 + 21) - 0.5) * 6000;
    const rz = (hash(i * 23.1 + 29) - 0.5) * 6000;
    if (!isClearZone(rx, rz)) continue;
    const ty = getVisualTerrainHeight(rx, rz);
    if (ty < 8 || ty > 88) continue;

    const sc = 0.85 + hash(i * 5.4) * 0.85;
    dummy.position.set(rx, ty + 2.1 * sc, rz);
    dummy.rotation.set(0, hash(i * 7.8) * Math.PI * 2, 0);
    dummy.scale.set(sc * 0.75, sc * 1.15, sc * 0.75);
    dummy.updateMatrix();
    birchTrunks.setMatrixAt(birchIdx, dummy.matrix);

    dummy.position.set(rx, ty + 6.3 * sc, rz);
    dummy.scale.set(sc * 0.92, sc * 1.32, sc * 0.92);
    dummy.updateMatrix();
    birchCrowns.setMatrixAt(birchIdx, dummy.matrix);
    birchCrowns.setColorAt(birchIdx, c.setHex(birchPalette[birchIdx % birchPalette.length]));
    birchIdx++;
  }
  birchTrunks.count = birchIdx;
  birchCrowns.count = birchIdx;
  birchTrunks.instanceMatrix.needsUpdate = true;
  birchCrowns.instanceMatrix.needsUpdate = true;
  if (birchCrowns.instanceColor) birchCrowns.instanceColor.needsUpdate = true;
  group.add(birchTrunks, birchCrowns);

  // 1d. 350 Coastal Shoreline Palms & Cypresses
  const maxPalms = 350;
  const palmTrunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.45, 0.7, 7.2, 6), trunkMat, maxPalms);
  const palmCrowns = new THREE.InstancedMesh(new THREE.ConeGeometry(3.2, 2.2, 6), createToyMaterial({ color: 0x4bc250 }), maxPalms);
  let palmIdx = 0;
  for (let i = 0; i < 4800 && palmIdx < maxPalms; i++) {
    const rx = (hash(i * 31.7 + 17) - 0.5) * 6400;
    const rz = (hash(i * 37.3 + 19) - 0.5) * 6400;
    if (!isClearZone(rx, rz)) continue;
    const ty = getVisualTerrainHeight(rx, rz);
    if (ty < 0.7 || ty > 4.2) continue;

    const sc = 0.85 + hash(i * 4.7) * 0.55;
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
  group.add(palmTrunks, palmCrowns);

  // 1e. 16 Zero-Skew Toy Farmsteads distributed across entire 8.4 km island
  const farmWinMat = createToyMaterial({
    color: 0xffe49e,
    emissive: 0xffb347,
    emissiveIntensity: 0.05,
    roughness: 0.25,
  });
  const barnSpots: Array<[number, number, number]> = [
    [-340, 220, 0.25],
    [-480, 560, -0.4],
    [-740, 220, 0.9],
    [-360, -280, -0.2],
    [-560, -60, 0.45],
    [360, 380, 0.55],
    [480, -140, -0.7],
    [420, -560, 0.3],
    [-160, 940, 1.1],
    [660, 660, -0.5],
    [-920, -140, 0.75],
    [740, 240, -0.35],
    [-1320, -220, 0.4],
    [520, -1580, -0.25],
    [-560, -1620, 0.6],
    [1680, 320, 0.15],
  ];
  const barnColors = [0xd94436, 0xe07e2c, 0xc93b32, 0xd46a2e];
  const barnRoofColors = [0x3d4854, 0x4b5866, 0x2f5a44, 0x4a4e5c];
  const cottageColors = [0xf5e5c0, 0xf2c6b6, 0xcbe3ef, 0xd8ecc4];

  barnSpots.forEach(([fx, fz, rotY], idx) => {
    if (!isClearZone(fx, fz)) return;
    const fy = getVisualTerrainHeight(fx, fz);
    if (fy < 4) return;

    const bw = 18;
    const bh = 12;
    const bd = 24;
    const barn = buildToyBarn(
      bw,
      bh,
      bd,
      barnColors[idx % barnColors.length],
      barnRoofColors[idx % barnRoofColors.length],
      farmWinMat,
    );
    barn.position.set(fx, fy, fz);
    barn.rotation.y = rotY;
    group.add(barn);

    colliders.addBox({
      id: `farm_barn_${idx}`,
      minX: fx - 12.5,
      maxX: fx + 12.5,
      minY: fy - 2,
      maxY: fy + bh + 9,
      minZ: fz - 13.5,
      maxZ: fz + 13.5,
      kind: 'building',
    });

    const sx = fx + Math.cos(rotY) * 16;
    const sz = fz - Math.sin(rotY) * 16;
    const sy = getVisualTerrainHeight(sx, sz);
    const silo = buildToySilo(4.3, 21);
    silo.position.set(sx, sy, sz);
    group.add(silo);

    colliders.addBox({
      id: `farm_silo_${idx}`,
      minX: sx - 4.6,
      maxX: sx + 4.6,
      minY: sy - 2,
      maxY: sy + 25,
      minZ: sz - 4.6,
      maxZ: sz + 4.6,
      kind: 'building',
    });

    const cx = fx - Math.cos(rotY) * 21;
    const cz = fz + Math.sin(rotY) * 17;
    const cy = getVisualTerrainHeight(cx, cz);
    if (cy > 3.5) {
      const cottage = buildToyHouse(
        11.5,
        10.0,
        12.5,
        cottageColors[idx % cottageColors.length],
        0xc84638,
        farmWinMat,
        false,
        true,
      );
      cottage.position.set(cx, cy, cz);
      cottage.rotation.y = rotY + 0.35;
      group.add(cottage);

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

  // 1f. Western Bush Dirt Airstrip Props (x = -1820, z ∈ [-140, 580], y = 26m)
  const bushY = getVisualTerrainHeight(-1820, 220);
  const bushShack = buildToyHouse(12, 8.0, 18, 0xd8c3a2, 0x3b6e52, farmWinMat, true, true);
  bushShack.position.set(-1778, bushY, 190);
  group.add(bushShack);
  colliders.addBox({
    id: 'bush_airstrip_shack',
    minX: -1785,
    maxX: -1771,
    minY: bushY - 2,
    maxY: bushY + 14,
    minZ: 180,
    maxZ: 200,
    kind: 'building',
  });
  const bushConeMat = createToyMaterial({ color: 0xff6b35, roughness: 0.5 });
  for (let bz = -60; bz <= 500; bz += 70) {
    for (const bx of [-1846, -1794]) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.9, 1.4, 8), bushConeMat);
      cone.position.set(bx, getVisualTerrainHeight(bx, bz) + 0.7, bz);
      group.add(cone);
    }
  }

  // 1g. 340 Golden Round Toy Hay Bales + 420 Pasture Fences + 320 Boulders + 2,200 Grass Tufts/Wildflowers
  const maxBales = 340;
  const baleGeo = new THREE.CylinderGeometry(2.0, 2.0, 2.7, 10);
  baleGeo.rotateZ(Math.PI / 2);
  const baleMat = createToyMaterial({ color: 0xe6c14c, roughness: 0.78 });
  const bales = new THREE.InstancedMesh(baleGeo, baleMat, maxBales);
  bales.receiveShadow = true;
  let baleIdx = 0;
  for (let i = 0; i < 1200 && baleIdx < maxBales; i++) {
    const [bx0, bz0] = barnSpots[i % barnSpots.length];
    const ang = hash(i * 6.3 + 2) * Math.PI * 2;
    const rad = 28 + hash(i * 4.9 + 7) * 165;
    const rx = bx0 + Math.cos(ang) * rad;
    const rz = bz0 + Math.sin(ang) * rad;
    if (!isClearZone(rx, rz)) continue;
    const by = getVisualTerrainHeight(rx, rz);
    if (by < 4.5 || by > 58) continue;

    const sc = 0.85 + hash(i * 2.2) * 0.42;
    dummy.position.set(rx, by + 1.75 * sc, rz);
    dummy.rotation.set(0, hash(i * 8.1) * Math.PI, 0);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    bales.setMatrixAt(baleIdx++, dummy.matrix);
  }
  bales.count = baleIdx;
  bales.instanceMatrix.needsUpdate = true;
  group.add(bales);

  const maxFences = 420;
  const fenceGeo = createFenceSegmentGeometry();
  const fenceMat = createToyMaterial({ color: 0x99683c, roughness: 0.82 });
  const fences = new THREE.InstancedMesh(fenceGeo, fenceMat, maxFences);
  fences.receiveShadow = true;
  let fenceIdx = 0;
  for (let z = -800; z <= 760 && fenceIdx < maxFences; z += 18) {
    for (const fx of [-262, 332]) {
      if (fenceIdx >= maxFences) break;
      const fy = getVisualTerrainHeight(fx, z);
      if (fy < 4) continue;
      dummy.position.set(fx, fy - 0.15, z);
      dummy.rotation.set(0, Math.PI / 2, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      fences.setMatrixAt(fenceIdx++, dummy.matrix);
    }
  }
  for (let b = 0; b < barnSpots.length && fenceIdx < maxFences; b++) {
    const [bx0, bz0] = barnSpots[b];
    for (let s = 0; s < 10 && fenceIdx < maxFences; s++) {
      const rx = bx0 - 58 + s * 13;
      const rz = bz0 + 44;
      if (!isClearZone(rx, rz)) continue;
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
  group.add(fences);

  const maxRocks = 320;
  const rockGeo = new THREE.DodecahedronGeometry(2.6, 0);
  const rockMat = createToyMaterial({ color: 0xffffff, roughness: 0.88 });
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, maxRocks);
  rocks.receiveShadow = true;
  const rockPalette = [0x8b847d, 0x9b8f7e, 0x7a7672, 0xa89b89];
  let rockIdx = 0;
  for (let i = 0; i < 2400 && rockIdx < maxRocks; i++) {
    const rx = (hash(i * 15.1 + 3) - 0.5) * 6400;
    const rz = (hash(i * 17.9 + 6) - 0.5) * 6400;
    if (!isClearZone(rx, rz)) continue;
    const ry = getVisualTerrainHeight(rx, rz);
    if (ry < 0.8) continue;
    if (ry > 6.0 && ry < 48.0 && i % 6 !== 0) continue;

    const sx = 0.8 + hash(i * 3.1) * 1.9;
    const sy = 0.55 + hash(i * 4.4) * 0.95;
    const sz = 0.8 + hash(i * 5.7) * 1.8;
    dummy.position.set(rx, ry + sy * 0.85, rz);
    dummy.rotation.set(hash(i * 2.1), hash(i * 6.4) * Math.PI, hash(i * 3.8));
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    rocks.setMatrixAt(rockIdx, dummy.matrix);
    rocks.setColorAt(rockIdx, c.setHex(rockPalette[rockIdx % rockPalette.length]));
    rockIdx++;
  }
  rocks.count = rockIdx;
  rocks.instanceMatrix.needsUpdate = true;
  if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
  group.add(rocks);

  const maxShrubs = 2200;
  const shrubGeo = new THREE.IcosahedronGeometry(1.35, 0);
  const shrubMat = createToyMaterial({ color: 0xffffff, roughness: 0.72 });
  const shrubs = new THREE.InstancedMesh(shrubGeo, shrubMat, maxShrubs);
  shrubs.castShadow = false;
  shrubs.receiveShadow = true;
  const shrubPalette = [0x45ab44, 0x61c246, 0x3b9641, 0xf2d14b, 0xf0788c, 0x8ad452];
  let shrubIdx = 0;
  for (let i = 0; i < 6500 && shrubIdx < maxShrubs; i++) {
    const rx = (hash(i * 21.3 + 4) - 0.5) * 5800;
    const rz = (hash(i * 23.7 + 8) - 0.5) * 5800;
    if (!isClearZone(rx, rz)) continue;
    const sy = getVisualTerrainHeight(rx, rz);
    if (sy < 3.5 || sy > 68) continue;

    const sc = 0.65 + hash(i * 9.8) * 0.95;
    const isFlower = i % 6 === 0;
    dummy.position.set(rx, sy + 0.45 * sc, rz);
    dummy.rotation.set(0, hash(i * 5.2) * Math.PI, 0);
    dummy.scale.set(sc * (isFlower ? 0.55 : 1.15), sc * (isFlower ? 0.42 : 0.68), sc * (isFlower ? 0.55 : 1.15));
    dummy.updateMatrix();
    shrubs.setMatrixAt(shrubIdx, dummy.matrix);
    const colHex = isFlower ? shrubPalette[3 + (shrubIdx % 2)] : shrubPalette[shrubIdx % 3];
    shrubs.setColorAt(shrubIdx, c.setHex(colHex));
    shrubIdx++;
  }
  shrubs.count = shrubIdx;
  shrubs.instanceMatrix.needsUpdate = true;
  if (shrubs.instanceColor) shrubs.instanceColor.needsUpdate = true;
  group.add(shrubs);

  // 1h. Scenic Countryside Railway Loop + Animated Toy Steam Train (1 InstancedMesh track ties + 5-car train)
  const railCurve = new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(-420, 0, -450),
      new THREE.Vector3(-920, 0, -280),
      new THREE.Vector3(-1350, 0, 180),
      new THREE.Vector3(-820, 0, 1080),
      new THREE.Vector3(120, 0, 1140),
      new THREE.Vector3(760, 0, 560),
      new THREE.Vector3(560, 0, -420),
      new THREE.Vector3(-120, 0, -920),
    ],
    true,
  );
  const tiesCount = 260;
  const ties = new THREE.InstancedMesh(
    new THREE.BoxGeometry(5.2, 0.35, 2.2),
    createToyMaterial({ color: 0x6b472a, roughness: 0.85 }),
    tiesCount,
  );
  for (let i = 0; i < tiesCount; i++) {
    const p = railCurve.getPointAt(i / tiesCount);
    const tan = railCurve.getTangentAt(i / tiesCount);
    const ry = Math.max(0.4, getVisualTerrainHeight(p.x, p.z));
    dummy.position.set(p.x, ry + 0.15, p.z);
    dummy.rotation.set(0, Math.atan2(tan.x, tan.z), 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    ties.setMatrixAt(i, dummy.matrix);
  }
  ties.instanceMatrix.needsUpdate = true;
  group.add(ties);

  const trainCars: THREE.Group[] = [];
  const locoColors = [0xd93829, 0x2b7de9, 0xf2a922, 0x27ae60, 0xd9483b];
  for (let car = 0; car < 5; car++) {
    const cg = new THREE.Group();
    if (car === 0) {
      const boiler = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.8, 7.5, 10), createToyMaterial({ color: 0x2a313a }));
      boiler.rotation.x = Math.PI / 2;
      boiler.position.set(0, 2.4, -1.2);
      cg.add(boiler);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(4.2, 4.4, 4.2), createToyMaterial({ color: locoColors[0] }));
      cab.position.set(0, 3.0, 3.8);
      cg.add(cab);
      const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.5, 2.6, 8), createToyMaterial({ color: 0xd93829 }));
      stack.position.set(0, 4.6, -3.5);
      cg.add(stack);
    } else {
      const wagon = new THREE.Mesh(new THREE.BoxGeometry(4.0, 3.2, 10.5), createToyMaterial({ color: locoColors[car] }));
      wagon.position.y = 2.1;
      wagon.castShadow = true;
      cg.add(wagon);
    }
    group.add(cg);
    trainCars.push(cg);
  }

  // 2. 8 Animated Toy Ships sailing through harbor, eastern canyon & open sea
  const ships: ShipState[] = [];
  const hullColors = [0xd93829, 0x2b7de9, 0x1ca898, 0xe59a24, 0xd9483b, 0x3f8ae2, 0x27ae60, 0x9b59b6];
  const routes = [
    { cx: 140, cz: -1245, rx: 520, rz: 45, ang: 0.0, spd: 0.026 },
    { cx: 1320, cz: -280, rx: 28, rz: 420, ang: 1.5, spd: 0.030 },
    { cx: 80, cz: -2150, rx: 1050, rz: 240, ang: 3.1, spd: 0.022 },
    { cx: -1120, cz: -1620, rx: 320, rz: 180, ang: 4.5, spd: 0.028 },
    { cx: 2150, cz: 780, rx: 280, rz: 460, ang: 2.2, spd: 0.026 },
    { cx: -2180, cz: 1040, rx: 360, rz: 280, ang: 5.1, spd: 0.024 },
    { cx: 420, cz: 2550, rx: 640, rz: 180, ang: 1.1, spd: 0.020 },
    { cx: 2180, cz: -1350, rx: 320, rz: 380, ang: 3.8, spd: 0.025 },
  ];

  routes.forEach((rt, idx) => {
    const sg = new THREE.Group();
    const hull = new THREE.Mesh(
      new THREE.BoxGeometry(11, 5.5, 34),
      createToyMaterial({ color: hullColors[idx % hullColors.length] }),
    );
    hull.position.y = 2.2;
    hull.castShadow = true;
    sg.add(hull);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(8, 6.5, 13), createToyMaterial({ color: 0xf7f5ef }));
    cabin.position.set(0, 7.5, -2);
    cabin.castShadow = true;
    sg.add(cabin);

    const funnel = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.6, 6, 10), createToyMaterial({ color: 0x2a313a }));
    funnel.position.set(0, 12.2, 2);
    sg.add(funnel);

    const wake = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 26),
      new THREE.MeshBasicMaterial({ color: 0xe6f8ff, transparent: true, opacity: 0.42 }),
    );
    wake.rotation.x = -Math.PI / 2;
    wake.position.set(0, 0.35, 29);
    sg.add(wake);

    group.add(sg);
    ships.push({ group: sg, centerX: rt.cx, centerZ: rt.cz, rx: rt.rx, rz: rt.rz, angle: rt.ang, speed: rt.spd });
  });

  // 3. 7 Animated Toy Cargo Trucks/Cars driving along expanded countryside roads
  const roadVehicles: RoadVehicleState[] = [];
  const roadLoops: Array<Array<[number, number]>> = [
    [[-160, 80], [-480, 260], [-820, 560], [-480, 260]],
    [[-480, 260], [-760, -420], [-480, 260], [-160, 80]],
    [[-820, 560], [-280, 880], [320, 840], [960, 860], [320, 840], [-280, 880]],
    [[280, -60], [660, -180], [1135, -180], [1505, -180], [1135, -180], [660, -180]],
    [[-820, 560], [-1720, 240], [-820, 560]],
    [[-480, -760], [-240, -1045], [-240, -1435], [320, -1620], [820, -1820], [320, -1620], [-240, -1435], [-240, -1045]],
    [[960, 860], [1135, -180], [960, 860]],
  ];
  const carColors = [0xd94436, 0x2f80ed, 0xf2a922, 0x27ae60, 0xe67e22, 0x9b59b6, 0x16a085];
  roadLoops.forEach((wps, idx) => {
    const cg = new THREE.Group();
    const chassis = new THREE.Mesh(
      new THREE.BoxGeometry(3.2, 1.8, 6.2),
      createToyMaterial({ color: carColors[idx % carColors.length] }),
    );
    chassis.position.y = 1.4;
    chassis.castShadow = true;
    cg.add(chassis);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.3, 3.0), createToyMaterial({ color: 0xf7f5ef }));
    roof.position.set(0, 2.8, -0.6);
    cg.add(roof);
    group.add(cg);

    const [sx, sz] = wps[0];
    roadVehicles.push({
      group: cg,
      waypoints: wps,
      wpIndex: 1,
      posX: sx,
      posZ: sz,
      speedMs: 14 + idx * 1.4,
    });
  });

  // 4. 14 Bobbing Shootable Toy Hot-Air Balloons over landmarks
  const balloons: BalloonState[] = [];
  const balloonPositions: Array<[number, number, number, number]> = [
    [-460, 165, -480, 0xff5a52],
    [480, 195, -960, 0xffc83d],
    [1260, 215, -380, 0x3ec6ff],
    [-920, 220, 380, 0x56d86e],
    [280, 185, 860, 0xff7eb3],
    [-160, 155, -1380, 0xff9f3b],
    [-1620, 210, 420, 0x9b59b6],
    [880, 245, 980, 0xff5a52],
    [1320, 195, 420, 0x3ec6ff],
    [-360, 295, 1620, 0xffc83d],
    [380, 270, 1480, 0xff5a52],
    [-1420, 190, -1720, 0x56d86e],
    [760, 175, -1820, 0xff9f3b],
    [-1120, 230, 820, 0xff7eb3],
  ];

  balloonPositions.forEach(([bx, by, bz, col], idx) => {
    const bg = new THREE.Group();
    bg.position.set(bx, by, bz);

    const env = new THREE.Mesh(
      new THREE.SphereGeometry(12.0, 14, 10),
      createToyMaterial({ color: col, roughness: 0.42 }),
    );
    env.scale.set(1, 1.24, 1);
    bg.add(env);

    const stripe = new THREE.Mesh(
      new THREE.SphereGeometry(12.2, 14, 7, 0, Math.PI * 2, Math.PI * 0.35, Math.PI * 0.3),
      createToyMaterial({ color: 0xfaf6ec }),
    );
    stripe.scale.set(1, 1.24, 1);
    bg.add(stripe);

    const basket = new THREE.Mesh(new THREE.BoxGeometry(4.4, 3.6, 4.4), createToyMaterial({ color: 0x7c4e2a }));
    basket.position.y = -18.5;
    bg.add(basket);

    group.add(bg);

    const id = `balloon_${idx}`;
    const bState: BalloonState = { id, group: bg, baseY: by, phase: idx * 1.1, alive: true, respawnTimer: 0 };
    balloons.push(bState);

    colliders.addBalloon(id, { x: bx, y: by, z: bz }, 13.0, () => {
      bState.alive = false;
      bState.respawnTimer = 14;
      bg.visible = false;
      onBalloonPop();
    });
  });

  // 5. 32 Circling Toy Seagulls near harbor/lighthouse/carrier
  const gullGeo = new THREE.BoxGeometry(2.2, 0.25, 0.6);
  const gullMat = createToyMaterial({ color: 0xffffff });
  const gulls = new THREE.InstancedMesh(gullGeo, gullMat, 32);
  gulls.frustumCulled = false;
  group.add(gulls);

  scene.add(group);

  let t = 0;
  return {
    update(dt: number, nightFactor = 0) {
      t += dt;
      farmWinMat.emissiveIntensity = 0.04 + nightFactor * 1.45;

      // Animate 5-car steam train along closed spline
      const baseProg = (t * 0.0085) % 1;
      for (let cIdx = 0; cIdx < trainCars.length; cIdx++) {
        const u = (baseProg - cIdx * 0.0032 + 1) % 1;
        const p = railCurve.getPointAt(u);
        const tan = railCurve.getTangentAt(u);
        const gy = Math.max(0.4, getVisualTerrainHeight(p.x, p.z));
        const carObj = trainCars[cIdx];
        carObj.position.set(p.x, gy + 0.35, p.z);
        carObj.rotation.y = Math.atan2(tan.x, tan.z) + Math.PI;
      }

      for (const s of ships) {
        s.angle += s.speed * dt;
        const nx = s.centerX + Math.cos(s.angle) * s.rx;
        const nz = s.centerZ + Math.sin(s.angle) * s.rz;
        const dx = -Math.sin(s.angle) * s.rx;
        const dz = Math.cos(s.angle) * s.rz;
        s.group.position.set(nx, Math.sin(t * 1.5 + s.angle) * 0.25, nz);
        s.group.rotation.y = Math.atan2(dx, dz) + Math.PI;
      }

      for (const v of roadVehicles) {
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
          v.group.rotation.y = Math.atan2(dx, dz);
        }
        const gy = Math.max(0, getVisualTerrainHeight(v.posX, v.posZ));
        v.group.position.set(v.posX, gy, v.posZ);
      }

      for (let i = 0; i < balloons.length; i++) {
        const b = balloons[i];
        if (!b.alive) {
          b.respawnTimer -= dt;
          if (b.respawnTimer <= 0) {
            b.alive = true;
            b.group.visible = true;
            const cEntry = colliders.dynamicBalloons.find((db) => db.id === b.id);
            if (cEntry) cEntry.alive = true;
          }
          continue;
        }
        const ny = b.baseY + Math.sin(t * 0.9 + b.phase) * 7.5;
        b.group.position.y = ny;
        b.group.rotation.y += dt * 0.15;
        const cEntry = colliders.dynamicBalloons.find((db) => db.id === b.id);
        if (cEntry) cEntry.pos.y = ny;
      }

      for (let i = 0; i < 32; i++) {
        const a = t * 0.45 + (i / 32) * Math.PI * 2;
        const r = 140 + (i % 4) * 75;
        const cx = i < 20 ? 480 : -1480;
        const cz = i < 20 ? -1360 : -1820;
        const gx = cx + Math.cos(a) * r;
        const gz = cz + Math.sin(a) * r;
        const gy = 56 + Math.sin(t * 3 + i) * 4;
        dummy.position.set(gx, gy, gz);
        dummy.rotation.set(0, -a, Math.sin(t * 8 + i) * 0.25);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        gulls.setMatrixAt(i, dummy.matrix);
      }
      gulls.instanceMatrix.needsUpdate = true;
    },
  };
}
