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
  computeTankRoadMask,
  getForestDensity,
  getVisualTerrainHeight,
  queryDrivableSurfaceHeight,
} from './islandTerrain';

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
  group: THREE.Group;
  waypoints: Array<[number, number]>;
  wpIndex: number;
  posX: number;
  posZ: number;
  speedMs: number;
}

interface FallingBasketState {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  grounded: boolean;
  splashTriggered: boolean;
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
    if (Math.abs(x - 65) < 250 && (Math.abs(z - 1760) < 820 || Math.abs(z + 2075) < 800)) return false;
    if (Math.abs(x - 140) < 405 && Math.abs(z + 110) < 405) return false;
    if (Math.abs(x + 1050) < 350 && Math.abs(z + 220) < 320) return false;
    if (Math.abs(x + 710) < 240 && Math.abs(z + 1850) < 295) return false;
    if (Math.hypot(x - 1720, z + 1480) < 120) return false;
    if (Math.hypot(x - 960, z - 1780) < 95) return false;
    if (Math.hypot(x - 440, z - 2120) < 85) return false;
    if (Math.hypot(x - 720, z - 1520) < 95) return false;
    if (Math.hypot(x - 1320, z + 180) < 210) return false;
    if (Math.abs(x - 1320) < 195 && z > 210 && z < 760) return false;
    if (Math.hypot(x + 240, z + 1080) < 210 || Math.hypot(x - 460, z + 1080) < 210) return false;
    if (Math.hypot(x - 780, z - 180) < 155) return false;
    if (Math.hypot(x + 380, z - 1240) < 140 || Math.hypot(x - 360, z + 1520) < 140) return false;
    if (computeTankRoadMask(x, z) > 0.18) return false;
    return true;
  };

  const hash = (n: number): number => {
    const s = Math.sin(n * 127.1 + 31.7) * 43758.5453;
    return s - Math.floor(s);
  };

  const dummy = new THREE.Object3D();
  const c = new THREE.Color();

  // 1a. Dense Cohesive Forest Belts (open-ended cylinder trunks cut hidden caps -> -15,000 tris!)
  const maxBroadleaf = 1200;
  const trunkGeo = new THREE.CylinderGeometry(0.85, 1.3, 4.6, 5, 1, true);
  const crownGeo = new THREE.IcosahedronGeometry(3.6, 0); // Crisp 20-tri low-poly toy foliage!
  const trunkMat = createToyMaterial({ color: 0x734a2d, roughness: 0.8 });
  const crownMat = createToyMaterial({ color: 0xffffff, roughness: 0.68 });

  const blTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, maxBroadleaf);
  const blCrowns = new THREE.InstancedMesh(crownGeo, crownMat, maxBroadleaf);
  blTrunks.castShadow = false;
  blCrowns.castShadow = false;
  blCrowns.receiveShadow = true;

  const leafPalette = [0x389e47, 0x4db848, 0x2f8543, 0x67bf45, 0x8cc63f];
  let blIdx = 0;
  for (let i = 0; i < 6500 && blIdx < maxBroadleaf; i++) {
    const rx = (hash(i * 3.7 + 1) - 0.5) * 4400;
    const rz = (hash(i * 5.3 + 2) - 0.5) * 5800;
    if (!isClearZone(rx, rz)) continue;
    const fDens = getForestDensity(rx, rz);
    if (fDens < 0.30) continue;
    const ty = getVisualTerrainHeight(rx, rz);
    if (ty < 4.5 || ty > 74) continue;

    // Plant tight 2-3 tree mini-clumps for cohesive canopy instead of single isolated dots!
    const clusterN = 1 + (i % 3);
    for (let k = 0; k < clusterN && blIdx < maxBroadleaf; k++) {
      const cx = rx + (k === 0 ? 0 : (hash(i * 11.3 + k * 7) - 0.5) * 14);
      const cz = rz + (k === 0 ? 0 : (hash(i * 13.7 + k * 9) - 0.5) * 14);
      const cty = k === 0 ? ty : getVisualTerrainHeight(cx, cz);
      if (cty < 4.5 || cty > 76) continue;
      const sc = 0.95 + hash(i * 7.1 + k) * 0.9;

      dummy.position.set(cx, cty + 2.0 * sc, cz);
      dummy.rotation.set(0, hash(i * 4.2 + k) * Math.PI * 2, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      blTrunks.setMatrixAt(blIdx, dummy.matrix);

      dummy.position.set(cx, cty + 5.9 * sc, cz);
      dummy.scale.set(sc * 1.15, sc * 1.25, sc * 1.15);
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

  // 1b. Merged 2-tier Alpine Conifers in Highland Taiga & Forest Belts (open-ended cones -> -1 draw call & -5,190 tris!)
  const maxPines = 1000;
  const pLowG = new THREE.ConeGeometry(3.5, 6.8, 5, 1, true).toNonIndexed();
  const pTopG = new THREE.ConeGeometry(2.5, 5.4, 5, 1, true).toNonIndexed();
  pTopG.translate(0, 3.4, 0);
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
  for (let i = 0; i < 6500 && pineIdx < maxPines; i++) {
    const rx = (hash(i * 9.1 + 11) - 0.5) * 4400;
    const rz = (hash(i * 11.7 + 13) - 0.5) * 5800;
    if (!isClearZone(rx, rz)) continue;
    const ty = getVisualTerrainHeight(rx, rz);
    const inAlpineTaiga = ty >= 34 && ty <= 142;
    const inForestBelt = ty >= 12 && ty <= 142 && getForestDensity(rx, rz) >= 0.42;
    if (!inAlpineTaiga && !inForestBelt) continue;

    const sc = 1.0 + hash(i * 13.3) * 1.05;
    dummy.position.set(rx, ty + 2.0 * sc, rz);
    dummy.rotation.set(0, hash(i * 2.7) * Math.PI * 2, 0);
    dummy.scale.set(sc * 0.9, sc, sc * 0.9);
    dummy.updateMatrix();
    pineTrunks.setMatrixAt(pineIdx, dummy.matrix);

    dummy.position.set(rx, ty + 6.0 * sc, rz);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    pineFoliage.setMatrixAt(pineIdx, dummy.matrix);

    const pCol = c.setHex(pinePalette[pineIdx % pinePalette.length]);
    pineFoliage.setColorAt(pineIdx, pCol);
    pineIdx++;
  }
  pineTrunks.count = pineIdx;
  pineFoliage.count = pineIdx;
  pineTrunks.instanceMatrix.needsUpdate = true;
  pineFoliage.instanceMatrix.needsUpdate = true;
  if (pineFoliage.instanceColor) pineFoliage.instanceColor.needsUpdate = true;
  rawGroup.add(pineTrunks, pineFoliage);

  // 1c. Coastal Palms (220 cohesive shore clusters, open-ended trunk & crown)
  const maxPalms = 220;
  const palmTrunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.45, 0.7, 7.2, 5, 1, true), trunkMat, maxPalms);
  const palmCrowns = new THREE.InstancedMesh(new THREE.ConeGeometry(3.2, 2.2, 5, 1, true), createToyMaterial({ color: 0x4bc250 }), maxPalms);
  let palmIdx = 0;
  for (let i = 0; i < 4200 && palmIdx < maxPalms; i++) {
    const rx = (hash(i * 31.7 + 17) - 0.5) * 4800;
    const rz = (hash(i * 37.3 + 19) - 0.5) * 5800;
    if (!isClearZone(rx, rz)) continue;
    if (Math.hypot(rx - 1720, rz + 1480) < 260) continue; // Keep rocky lighthouse cliffs bare!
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
  rawGroup.add(palmTrunks, palmCrowns);

  // 1d. 12 Agricultural Farmsteads strictly inside SW Agricultural Valley & NE Farm Basin
  const farmWinMat = createToyMaterial({
    color: 0xffe49e,
    emissive: 0xffb347,
    emissiveIntensity: 0.05,
    roughness: 0.25,
    unique: true,
  });
  const barnSpots: Array<[number, number, number]> = [
    [-580, 920, 0.25],
    [-860, 1020, -0.4],
    [-1120, 940, 0.9],
    [-640, 1280, -0.2],
    [-880, 1460, 0.45],
    [-1360, 1520, 0.55],
    [-560, 1680, -0.7],
    [-1080, 1740, 0.3],
    [560, -1760, 1.1],
    [820, -1840, -0.5],
    [1040, -2060, 0.75],
    [680, -2240, -0.35],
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

  // Scenic Railway Loop connecting Industrial City -> Harbor Town -> Strait Rail Bridge -> Northern Island
  const railCurve = new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(460, 0, -520),
      new THREE.Vector3(-420, 0, -450),
      new THREE.Vector3(-820, 0, -120),
      new THREE.Vector3(-560, 0, 560),
      new THREE.Vector3(240, 0, 520),
      new THREE.Vector3(620, 0, -280),
      new THREE.Vector3(460, 0, -885),
      new THREE.Vector3(460, 0, -1275),
      new THREE.Vector3(380, 0, -1580),
      new THREE.Vector3(-340, 0, -1620),
      new THREE.Vector3(-240, 0, -1275),
      new THREE.Vector3(-240, 0, -885),
      new THREE.Vector3(40, 0, -680),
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
    const ry = Math.max(20.2, getVisualTerrainHeight(p.x, p.z));
    const trackY = Math.abs(p.z + 1080) < 210 ? (Math.abs(p.x - 460) < 60 ? 22.3 : 26.3) : getVisualTerrainHeight(p.x, p.z) + 0.15;
    dummy.position.set(p.x, Math.max(0.4, trackY), p.z);
    void ry;
    dummy.rotation.set(0, Math.atan2(tan.x, tan.z), 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    ties.setMatrixAt(i, dummy.matrix);
  }
  ties.instanceMatrix.needsUpdate = true;
  rawGroup.add(ties);

  const trainCars: THREE.Group[] = [];
  const locoColors = [0xd93829, 0x2b7de9, 0xf2a922, 0x27ae60, 0xd9483b];
  for (let car = 0; car < 5; car++) {
    const cg = new THREE.Group();
    cg.name = `train_car_${car}`;
    cg.userData.dynamic = true;
    if (car === 0) {
      const boiler = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.8, 7.5, 8), createToyMaterial({ color: 0x2a313a }));
      boiler.rotation.x = Math.PI / 2;
      boiler.position.set(0, 2.4, -1.2);
      cg.add(boiler);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(4.2, 4.4, 4.2), createToyMaterial({ color: locoColors[0] }));
      cab.position.set(0, 3.0, 3.8);
      cg.add(cab);
      const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.5, 2.6, 7), createToyMaterial({ color: 0xd93829 }));
      stack.position.set(0, 4.6, -3.5);
      cg.add(stack);
    } else {
      const wagon = new THREE.Mesh(new THREE.BoxGeometry(4.0, 3.2, 10.5), createToyMaterial({ color: locoColors[car] }));
      wagon.position.y = 2.1;
      wagon.castShadow = true;
      cg.add(wagon);
    }
    rawGroup.add(cg);
    trainCars.push(cg);
  }

  // 2. 6 Animated Toy Ships cruising open water channels
  const ships: ShipState[] = [];
  const hullColors = [0xd93829, 0x2b7de9, 0x1ca898, 0xe59a24, 0xd9483b, 0x3f8ae2];
  const shipRoutes = [
    { cx: 110, cz: -1080, rx: 620, rz: 45, ang: 0.0, spd: 0.024 },
    { cx: 1320, cz: -320, rx: 28, rz: 360, ang: 1.5, spd: 0.030 },
    { cx: 1850, cz: -620, rx: 220, rz: 520, ang: 2.2, spd: 0.025 },
    { cx: -2150, cz: 320, rx: 260, rz: 480, ang: 5.1, spd: 0.024 },
    { cx: 100, cz: 2950, rx: 740, rz: 140, ang: 1.1, spd: 0.020 },
    { cx: -120, cz: -3250, rx: 820, rz: 160, ang: 3.8, spd: 0.022 },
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

  // 3. 5 Road Cargo Trucks patrolling the connected combined-arms highways & Strait bridges
  const roadVehicles: RoadVehicleState[] = [];
  const roadLoops: Array<Array<[number, number]>> = [
    [[-380, 1240], [-180, 520], [140, -110], [-180, 520]],
    [[140, -110], [-520, -165], [-1050, -220], [-520, -165]],
    [[140, -110], [780, 180], [140, -110], [-380, 1240]],
    [[-240, -820], [-240, -1340], [-710, -1850], [360, -1520], [-710, -1850], [-240, -1340]],
    [[-380, 1240], [-820, 880], [-1180, 1280], [-820, 880]],
  ];
  const carColors = [0xd94436, 0x2f80ed, 0xf2a922, 0x27ae60, 0xe67e22];
  roadLoops.forEach((wps, idx) => {
    const cg = new THREE.Group();
    cg.name = `road_truck_${idx}`;
    cg.userData.dynamic = true;
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.8, 6.2), createToyMaterial({ color: carColors[idx] }));
    chassis.position.y = 1.4;
    cg.add(chassis);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.3, 3.0), whiteShipMat);
    roof.position.set(0, 2.8, -0.6);
    cg.add(roof);
    rawGroup.add(cg);
    const [sx, sz] = wps[0];
    roadVehicles.push({ group: cg, waypoints: wps, wpIndex: 1, posX: sx, posZ: sz, speedMs: 14 + idx * 1.4 });
  });

  // 4. 14 Shootable Hot-Air Balloons with Burst Shreds & Physically Falling Wooden Baskets!
  const balloons: BalloonState[] = [];
  const balloonPositions: Array<[number, number, number, number]> = [
    [-220, 175, 420, 0xff5a52],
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
    [1620, 185, -1420, 0xff9f3b],
    [-680, 220, -1620, 0xff7eb3],
  ];

  const bCount = balloonPositions.length;
  const balloonEnvelopes = new THREE.InstancedMesh(
    new THREE.SphereGeometry(12.0, 18, 12),
    createToyMaterial({ color: 0xffffff, roughness: 0.48, rimStrength: 0.35 }),
    bCount,
  );
  const balloonStripes = new THREE.InstancedMesh(
    new THREE.SphereGeometry(12.2, 18, 6, 0, Math.PI * 2, Math.PI * 0.35, Math.PI * 0.3),
    createToyMaterial({ color: 0xfaf6ec, roughness: 0.48, rimStrength: 0.3 }),
    bCount,
  );
  const balloonBaskets = new THREE.InstancedMesh(
    new THREE.BoxGeometry(4.4, 3.6, 4.4),
    createToyMaterial({ color: 0x7c4e2a }),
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
        pos: new THREE.Vector3(bx, by - 18.5, bz),
        vel: new THREE.Vector3(),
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

      // Detach & launch physical falling wooden basket!
      const fb = bState.fallingBasket;
      fb.active = true;
      fb.grounded = false;
      fb.splashTriggered = false;
      fb.pos.set(bx, burstY - 18.5, bz);
      fb.vel.set((Math.random() - 0.5) * 8, 2.5, (Math.random() - 0.5) * 8);
      fb.angVel.set((Math.random() - 0.5) * 4.2, (Math.random() - 0.5) * 3.0, (Math.random() - 0.5) * 4.2);

      onBalloonPop({ x: bx, y: burstY, z: bz }, colHex);
    });
  });
  if (balloonEnvelopes.instanceColor) balloonEnvelopes.instanceColor.needsUpdate = true;

  // 5. 32 Circling Toy Seagulls
  const gullGeo = new THREE.BoxGeometry(2.2, 0.25, 0.6);
  const gulls = new THREE.InstancedMesh(gullGeo, createToyMaterial({ color: 0xffffff }), 32);
  gulls.frustumCulled = false;
  rawGroup.add(gulls);

  const batchedProps = mergeStaticGroup(rawGroup, 'living_props_batched');
  scene.add(batchedProps);

  // Re-bind dynamic references to compacted pivots
  const finalTrainCars = trainCars.map((orig) => batchedProps.getObjectByName(orig.name) ?? orig);
  for (const s of ships) {
    s.group = (batchedProps.getObjectByName(s.group.name) as THREE.Group) ?? s.group;
  }
  for (const v of roadVehicles) {
    v.group = (batchedProps.getObjectByName(v.group.name) as THREE.Group) ?? v.group;
  }

  let t = 0;
  let instUploadAccum = 0.05;
  return {
    setQuality(quality: QualityPreset) {
      const treeScale = quality === 'high' ? 1.0 : quality === 'medium' ? 0.65 : 0.35;
      blTrunks.count = Math.round(blIdx * treeScale);
      blCrowns.count = Math.round(blIdx * treeScale);
      pineTrunks.count = Math.round(pineIdx * treeScale);
      pineFoliage.count = Math.round(pineIdx * treeScale);
      palmTrunks.count = Math.round(palmIdx * treeScale);
      palmCrowns.count = Math.round(palmIdx * treeScale);

      const showMediumProps = quality === 'high';
      bales.visible = showMediumProps;
      fences.visible = showMediumProps;
      gulls.visible = showMediumProps;
      ties.visible = quality !== 'low';
    },
    update(dt: number, nightFactor = 0) {
      t += dt;
      farmWinMat.emissiveIntensity = 0.04 + nightFactor * 1.45;

      const baseProg = (t * 0.0065) % 1;
      for (let cIdx = 0; cIdx < finalTrainCars.length; cIdx++) {
        const u = (baseProg - cIdx * 0.0024 + 1) % 1;
        const p = railCurve.getPointAt(u);
        const tan = railCurve.getTangentAt(u);
        const trackY = Math.abs(p.z + 1080) < 210 ? (Math.abs(p.x - 460) < 60 ? 22.4 : 26.4) : Math.max(0.4, getVisualTerrainHeight(p.x, p.z)) + 0.35;
        const carObj = finalTrainCars[cIdx];
        carObj.position.set(p.x, trackY, p.z);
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
        const gy = Math.max(0, queryDrivableSurfaceHeight(v.posX, v.posZ).height);
        v.group.position.set(v.posX, gy, v.posZ);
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

            if (fb.active && !fb.grounded) {
              fb.vel.y -= 9.81 * 0.033;
              fb.vel.multiplyScalar(Math.max(0, 1 - 0.14 * 0.033));
              fb.pos.addScaledVector(fb.vel, 0.033);

              const groundY = getVisualTerrainHeight(fb.pos.x, fb.pos.z);
              const floorY = Math.max(0, groundY) + 1.8;
              if (fb.pos.y <= floorY) {
                fb.pos.y = floorY;
                if (groundY <= 0.2 && !fb.splashTriggered) {
                  fb.splashTriggered = true;
                  onWaterSplash?.(fb.pos.x, fb.pos.z);
                }
                if (Math.abs(fb.vel.y) > 4.5 && groundY > 0.2) {
                  fb.vel.y = -fb.vel.y * 0.28;
                  fb.vel.x *= 0.5;
                  fb.vel.z *= 0.5;
                  fb.angVel.multiplyScalar(0.5);
                } else {
                  fb.grounded = true;
                  fb.vel.set(0, 0, 0);
                }
              }
            }

            dummy.position.copy(fb.pos);
            dummy.rotation.set(
              fb.grounded ? 0.35 : t * fb.angVel.x,
              fb.grounded ? b.rotY : t * fb.angVel.y,
              fb.grounded ? 0.22 : t * fb.angVel.z,
            );
            dummy.scale.setScalar(1);
            dummy.updateMatrix();
            balloonBaskets.setMatrixAt(i, dummy.matrix);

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

          dummy.position.set(b.baseX, ny - 18.5, b.baseZ);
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
          for (let i = 0; i < 32; i++) {
            const a = t * 0.45 + (i / 32) * Math.PI * 2;
            const r = 140 + (i % 4) * 75;
            const cx = i < 20 ? -1020 : 1720;
            const cz = i < 20 ? -820 : -1480;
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
        }
      }
    },
  };
}
