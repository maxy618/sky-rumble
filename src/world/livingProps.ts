import * as THREE from 'three';
import { createToyMaterial } from '../render/toonPbrMaterial';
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
    // Keep strictly clear of runway/apron, town terrace, lighthouse peak, and bridge approaches
    if (Math.abs(x - 65) < 218 && Math.abs(z + 20) < 565) return false;
    if (Math.abs(x + 520) < 250 && Math.abs(z + 470) < 240) return false;
    if (Math.hypot(x - 460, z + 1020) < 48) return false;
    if (Math.hypot(x - 760, z + 120) < 165) return false;
    if (Math.hypot(x + 190, z + 780) < 150) return false;
    return true;
  };

  const hash = (n: number): number => {
    const s = Math.sin(n * 127.1 + 31.7) * 43758.5453;
    return s - Math.floor(s);
  };

  const dummy = new THREE.Object3D();
  const c = new THREE.Color();

  // 1. Dense Multi-Species Toy Forests (~620 Broadleaf + ~480 Layered Pines = ~1,100 Trees!)
  const maxBroadleaf = 620;
  const trunkGeo = new THREE.CylinderGeometry(0.85, 1.3, 4.6, 6);
  const crownGeo = new THREE.IcosahedronGeometry(3.5, 1);
  const trunkMat = createToyMaterial({ color: 0x734a2d, roughness: 0.8 });
  const crownMat = createToyMaterial({ color: 0xffffff, roughness: 0.68 });

  const blTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, maxBroadleaf);
  const blCrowns = new THREE.InstancedMesh(crownGeo, crownMat, maxBroadleaf);
  blTrunks.castShadow = true;
  blCrowns.castShadow = true;
  blCrowns.receiveShadow = true;

  const leafPalette = [0x389e47, 0x4db848, 0x2f8543, 0x67bf45, 0x8cc63f];
  // Curated scenic woodland groves near airfield flanks, western pastures, southern hills & eastern coast
  const groveCenters: Array<[number, number, number]> = [
    [-265, -240, 85],
    [-290, 60, 75],
    [-335, 320, 90],
    [305, -280, 90],
    [325, 115, 80],
    [350, 390, 95],
    [-160, 650, 110],
    [180, -490, 85],
    [-580, 210, 100],
    [-420, -140, 80],
  ];

  let blIdx = 0;
  for (let i = 0; i < 1900 && blIdx < maxBroadleaf; i++) {
    let rx: number;
    let rz: number;
    if (i < 950) {
      const [gx, gz, rad] = groveCenters[i % groveCenters.length];
      const ang = hash(i * 1.3 + 5) * Math.PI * 2;
      const rr = Math.pow(hash(i * 2.1 + 9), 0.65) * rad;
      rx = gx + Math.cos(ang) * rr;
      rz = gz + Math.sin(ang) * rr;
    } else {
      rx = (hash(i * 3.7 + 1) - 0.5) * 2600;
      rz = (hash(i * 5.3 + 2) - 0.5) * 2600;
    }
    if (!isClearZone(rx, rz)) continue;
    const ty = getVisualTerrainHeight(rx, rz);
    if (ty < 4.5 || ty > 58) continue;

    const sc = 0.9 + hash(i * 7.1) * 0.85;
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

  // 1b. ~480 Layered Toy Conifer / Pine Trees on higher hills & ridges
  const maxPines = 480;
  const pineLowGeo = new THREE.ConeGeometry(3.4, 6.2, 7);
  const pineTopGeo = new THREE.ConeGeometry(2.4, 5.2, 7);
  const pineMat = createToyMaterial({ color: 0xffffff, roughness: 0.72 });
  const pineTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, maxPines);
  const pineLow = new THREE.InstancedMesh(pineLowGeo, pineMat, maxPines);
  const pineTop = new THREE.InstancedMesh(pineTopGeo, pineMat, maxPines);
  pineTrunks.castShadow = true;
  pineLow.castShadow = true;
  pineTop.castShadow = true;
  const pinePalette = [0x246b3b, 0x2d7c46, 0x1e5c34, 0x35874c];

  let pineIdx = 0;
  for (let i = 0; i < 2200 && pineIdx < maxPines; i++) {
    const rx = (hash(i * 9.1 + 11) - 0.5) * 2700;
    const rz = (hash(i * 11.7 + 13) - 0.5) * 2700;
    if (!isClearZone(rx, rz)) continue;
    const ty = getVisualTerrainHeight(rx, rz);
    if (ty < 18 || ty > 102) continue;

    const sc = 0.95 + hash(i * 13.3) * 0.95;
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

  // 1c. 10 Chunky Toy Farmsteads (Red/Ochre Barns + Grain Silos + Cottages + Colliders + Night Windows!)
  const farmWinMat = createToyMaterial({
    color: 0xffe49e,
    emissive: 0xffb347,
    emissiveIntensity: 0.05,
    roughness: 0.25,
  });
  const barnSpots: Array<[number, number, number]> = [
    [-280, 120, 0.25],
    [-365, 375, -0.4],
    [-515, 145, 0.9],
    [-255, -185, -0.2],
    [305, 255, 0.55],
    [375, -85, -0.7],
    [320, -405, 0.3],
    [-125, 625, 1.1],
    [455, 470, -0.5],
    [-640, -65, 0.75],
  ];
  const barnColors = [0xd94436, 0xe07e2c, 0xc93b32, 0xd46a2e];
  const trimMat = createToyMaterial({ color: 0xf7f2e6, roughness: 0.55 });
  const siloMetalMat = createToyMaterial({ color: 0xc8d2dc, roughness: 0.42, metalness: 0.15 });
  const cottageColors = [0xf5e5c0, 0xf2c6b6, 0xcbe3ef, 0xd8ecc4];

  barnSpots.forEach(([fx, fz, rotY], idx) => {
    if (!isClearZone(fx, fz)) return;
    const fy = getVisualTerrainHeight(fx, fz);
    if (fy < 4) return;

    // Barn body + pitched roof (extended -3m below terrain so hill slopes never reveal a floating edge)
    const bw = 18;
    const bh = 12;
    const bd = 24;
    const barnWall = new THREE.Mesh(
      new THREE.BoxGeometry(bw, bh + 3, bd),
      createToyMaterial({ color: barnColors[idx % barnColors.length], roughness: 0.58 }),
    );
    barnWall.position.set(fx, fy + (bh - 3) * 0.5, fz);
    barnWall.rotation.y = rotY;
    barnWall.castShadow = true;
    barnWall.receiveShadow = true;
    group.add(barnWall);

    const barnRoof = new THREE.Mesh(
      new THREE.ConeGeometry(bw * 0.78, 8.5, 4),
      createToyMaterial({ color: 0x4b5866, roughness: 0.52 }),
    );
    barnRoof.position.set(fx, fy + bh + 3.2, fz);
    barnRoof.rotation.y = rotY + Math.PI / 4;
    barnRoof.scale.set(1.0, 1.0, bd / bw);
    barnRoof.castShadow = true;
    group.add(barnRoof);

    // Glowing barn windows band
    const barnWins = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.35, 2.2, bd * 0.65), farmWinMat);
    barnWins.position.set(fx, fy + 6.5, fz);
    barnWins.rotation.y = rotY;
    group.add(barnWins);

    colliders.addBox({
      id: `farm_barn_${idx}`,
      minX: fx - 11.5,
      maxX: fx + 11.5,
      minY: fy - 2,
      maxY: fy + bh + 7,
      minZ: fz - 13,
      maxZ: fz + 13,
      kind: 'building',
    });

    // Cylindrical Grain Silo beside barn
    const sx = fx + Math.cos(rotY) * 14.5;
    const sz = fz - Math.sin(rotY) * 14.5;
    const sy = getVisualTerrainHeight(sx, sz);
    const silo = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.4, 21, 12), trimMat);
    silo.position.set(sx, sy + 7.5, sz);
    silo.castShadow = true;
    silo.receiveShadow = true;
    group.add(silo);
    const siloCap = new THREE.Mesh(new THREE.SphereGeometry(4.3, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), siloMetalMat);
    siloCap.position.set(sx, sy + 18, sz);
    group.add(siloCap);

    colliders.addBox({
      id: `farm_silo_${idx}`,
      minX: sx - 4.5,
      maxX: sx + 4.5,
      minY: sy - 2,
      maxY: sy + 22,
      minZ: sz - 4.5,
      maxZ: sz + 4.5,
      kind: 'building',
    });

    // Country Cottage nearby
    const cx = fx - Math.cos(rotY) * 19;
    const cz = fz + Math.sin(rotY) * 16;
    const cy = getVisualTerrainHeight(cx, cz);
    if (cy > 3.5) {
      const cot = new THREE.Mesh(
        new THREE.BoxGeometry(11, 10.5, 11),
        createToyMaterial({ color: cottageColors[idx % cottageColors.length], roughness: 0.62 }),
      );
      cot.position.set(cx, cy + 3.25, cz);
      cot.rotation.y = rotY + 0.35;
      cot.castShadow = true;
      cot.receiveShadow = true;
      group.add(cot);

      const cotRoof = new THREE.Mesh(
        new THREE.ConeGeometry(8.8, 6.2, 4),
        createToyMaterial({ color: 0xc84638, roughness: 0.5 }),
      );
      cotRoof.position.set(cx, cy + 11.2, cz);
      cotRoof.rotation.y = rotY + 0.35 + Math.PI / 4;
      cotRoof.castShadow = true;
      group.add(cotRoof);

      const cotWin = new THREE.Mesh(new THREE.BoxGeometry(11.3, 2.0, 7.2), farmWinMat);
      cotWin.position.set(cx, cy + 4.8, cz);
      cotWin.rotation.y = rotY + 0.35;
      group.add(cotWin);

      colliders.addBox({
        id: `farm_cottage_${idx}`,
        minX: cx - 6.2,
        maxX: cx + 6.2,
        minY: cy - 2,
        maxY: cy + 14,
        minZ: cz - 6.2,
        maxZ: cz + 6.2,
        kind: 'building',
      });
    }
  });

  // 1d. ~120 Golden Round Toy Hay Bales across farm fields & flanking lowlands
  const maxBales = 120;
  const baleGeo = new THREE.CylinderGeometry(2.0, 2.0, 2.7, 10);
  baleGeo.rotateZ(Math.PI / 2);
  const baleMat = createToyMaterial({ color: 0xe6c14c, roughness: 0.78 });
  const bales = new THREE.InstancedMesh(baleGeo, baleMat, maxBales);
  bales.castShadow = true;
  bales.receiveShadow = true;
  let baleIdx = 0;
  for (let i = 0; i < 420 && baleIdx < maxBales; i++) {
    const [bx0, bz0] = barnSpots[i % barnSpots.length];
    const ang = hash(i * 6.3 + 2) * Math.PI * 2;
    const rad = 28 + hash(i * 4.9 + 7) * 95;
    const rx = bx0 + Math.cos(ang) * rad;
    const rz = bz0 + Math.sin(ang) * rad;
    if (!isClearZone(rx, rz)) continue;
    const by = getVisualTerrainHeight(rx, rz);
    if (by < 4.5 || by > 52) continue;

    const sc = 0.85 + hash(i * 2.2) * 0.4;
    dummy.position.set(rx, by + 1.75 * sc, rz);
    dummy.rotation.set(0, hash(i * 8.1) * Math.PI, 0);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    bales.setMatrixAt(baleIdx++, dummy.matrix);
  }
  bales.count = baleIdx;
  bales.instanceMatrix.needsUpdate = true;
  group.add(bales);

  // 1e. ~180 Wooden Pasture Fence Rails lining farmsteads & fields near airfield
  const maxFences = 180;
  const fenceGeo = new THREE.BoxGeometry(10.5, 2.1, 0.55);
  const fenceMat = createToyMaterial({ color: 0x99683c, roughness: 0.82 });
  const fences = new THREE.InstancedMesh(fenceGeo, fenceMat, maxFences);
  fences.castShadow = true;
  fences.receiveShadow = true;
  let fenceIdx = 0;
  // Runway perimeter outer pasture fence rows (well outside plateau clearance!)
  for (let z = -520; z <= 500 && fenceIdx < maxFences; z += 18) {
    for (const fx of [-228, 290]) {
      if (fenceIdx >= maxFences) break;
      const fy = getVisualTerrainHeight(fx, z);
      if (fy < 4) continue;
      dummy.position.set(fx, fy + 0.85, z);
      dummy.rotation.set(0, Math.PI / 2, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      fences.setMatrixAt(fenceIdx++, dummy.matrix);
    }
  }
  // Farm field fence loops around each farmstead
  for (let b = 0; b < barnSpots.length && fenceIdx < maxFences; b++) {
    const [bx0, bz0] = barnSpots[b];
    for (let s = 0; s < 6 && fenceIdx < maxFences; s++) {
      const rx = bx0 - 42 + s * 14;
      const rz = bz0 + 36;
      if (!isClearZone(rx, rz)) continue;
      const fy = getVisualTerrainHeight(rx, rz);
      if (fy < 4) continue;
      dummy.position.set(rx, fy + 0.85, rz);
      dummy.rotation.set(0, 0.12, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      fences.setMatrixAt(fenceIdx++, dummy.matrix);
    }
  }
  fences.count = fenceIdx;
  fences.instanceMatrix.needsUpdate = true;
  group.add(fences);

  // 1f. ~150 Stylized Toy Boulders / Coastal & Canyon Rocks
  const maxRocks = 150;
  const rockGeo = new THREE.DodecahedronGeometry(2.5, 0);
  const rockMat = createToyMaterial({ color: 0xffffff, roughness: 0.88 });
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, maxRocks);
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  const rockPalette = [0x8b847d, 0x9b8f7e, 0x7a7672, 0xa89b89];
  let rockIdx = 0;
  for (let i = 0; i < 900 && rockIdx < maxRocks; i++) {
    const rx = (hash(i * 15.1 + 3) - 0.5) * 2800;
    const rz = (hash(i * 17.9 + 6) - 0.5) * 2800;
    if (!isClearZone(rx, rz)) continue;
    const ry = getVisualTerrainHeight(rx, rz);
    if (ry < 0.8) continue;
    // Prefer rocky ridges (>42m) or shoreline beaches (<5m)
    if (ry > 5.0 && ry < 42.0 && i % 4 !== 0) continue;

    const sx = 0.8 + hash(i * 3.1) * 1.6;
    const sy = 0.55 + hash(i * 4.4) * 0.9;
    const sz = 0.8 + hash(i * 5.7) * 1.5;
    dummy.position.set(rx, ry + sy * 0.9, rz);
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

  // 1g. ~180 Meadow Shrubs & Wildflower Tufts in open plains
  const maxShrubs = 180;
  const shrubGeo = new THREE.IcosahedronGeometry(1.35, 0);
  const shrubMat = createToyMaterial({ color: 0xffffff, roughness: 0.72 });
  const shrubs = new THREE.InstancedMesh(shrubGeo, shrubMat, maxShrubs);
  shrubs.receiveShadow = true;
  const shrubPalette = [0x45ab44, 0x61c246, 0x3b9641, 0xf2d14b, 0xf0788c];
  let shrubIdx = 0;
  for (let i = 0; i < 950 && shrubIdx < maxShrubs; i++) {
    const rx = (hash(i * 21.3 + 4) - 0.5) * 2300;
    const rz = (hash(i * 23.7 + 8) - 0.5) * 2300;
    if (!isClearZone(rx, rz)) continue;
    const sy = getVisualTerrainHeight(rx, rz);
    if (sy < 3.5 || sy > 48) continue;

    const sc = 0.7 + hash(i * 9.8) * 0.8;
    const isFlower = i % 7 === 0;
    dummy.position.set(rx, sy + 0.55 * sc, rz);
    dummy.rotation.set(0, hash(i * 5.2) * Math.PI, 0);
    dummy.scale.set(sc * (isFlower ? 0.55 : 1.1), sc * (isFlower ? 0.45 : 0.75), sc * (isFlower ? 0.55 : 1.1));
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

  // 2. 4 Animated Toy Ships sailing through harbor & under bridges
  const ships: ShipState[] = [];
  const hullColors = [0xd93829, 0x2b7de9, 0x1ca898, 0xe59a24];
  const routes = [
    { cx: 180, cz: -780, rx: 460, rz: 45, ang: 0.0, spd: 0.032 },
    { cx: 760, cz: -140, rx: 28, rz: 360, ang: 1.5, spd: 0.038 },
    { cx: 40, cz: -1120, rx: 520, rz: 160, ang: 3.1, spd: 0.025 },
    { cx: -650, cz: -950, rx: 260, rz: 140, ang: 4.5, spd: 0.035 },
  ];

  routes.forEach((rt, idx) => {
    const sg = new THREE.Group();
    const hull = new THREE.Mesh(
      new THREE.BoxGeometry(11, 5.5, 34),
      createToyMaterial({ color: hullColors[idx] }),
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

  // 3. 6 Bobbing Shootable Toy Hot-Air Balloons
  const balloons: BalloonState[] = [];
  const balloonPositions: Array<[number, number, number, number]> = [
    [-340, 145, -360, 0xff5a52],
    [320, 170, -680, 0xffc83d],
    [755, 165, -280, 0x3ec6ff],
    [-620, 190, 240, 0x56d86e],
    [180, 155, 580, 0xff7eb3],
    [-90, 130, -960, 0xff9f3b],
  ];

  balloonPositions.forEach(([bx, by, bz, col], idx) => {
    const bg = new THREE.Group();
    bg.position.set(bx, by, bz);

    const env = new THREE.Mesh(
      new THREE.SphereGeometry(11.5, 16, 12),
      createToyMaterial({ color: col, roughness: 0.42 }),
    );
    env.scale.set(1, 1.24, 1);
    env.castShadow = true;
    bg.add(env);

    const stripe = new THREE.Mesh(
      new THREE.SphereGeometry(11.7, 16, 8, 0, Math.PI * 2, Math.PI * 0.35, Math.PI * 0.3),
      createToyMaterial({ color: 0xfaf6ec }),
    );
    stripe.scale.set(1, 1.24, 1);
    bg.add(stripe);

    const basket = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.4, 4.2), createToyMaterial({ color: 0x7c4e2a }));
    basket.position.y = -18;
    bg.add(basket);

    group.add(bg);

    const id = `balloon_${idx}`;
    const bState: BalloonState = { id, group: bg, baseY: by, phase: idx * 1.1, alive: true, respawnTimer: 0 };
    balloons.push(bState);

    colliders.addBalloon(id, { x: bx, y: by, z: bz }, 12.5, () => {
      bState.alive = false;
      bState.respawnTimer = 14;
      bg.visible = false;
      onBalloonPop();
    });
  });

  // 4. Circling Toy Seagulls near harbor/lighthouse
  const gullGeo = new THREE.BoxGeometry(2.2, 0.25, 0.6);
  const gullMat = createToyMaterial({ color: 0xffffff });
  const gulls = new THREE.InstancedMesh(gullGeo, gullMat, 18);
  gulls.frustumCulled = false;
  group.add(gulls);

  scene.add(group);

  let t = 0;
  return {
    update(dt: number, nightFactor = 0) {
      t += dt;
      farmWinMat.emissiveIntensity = 0.04 + nightFactor * 1.45;

      for (const s of ships) {
        s.angle += s.speed * dt;
        const nx = s.centerX + Math.cos(s.angle) * s.rx;
        const nz = s.centerZ + Math.sin(s.angle) * s.rz;
        const dx = -Math.sin(s.angle) * s.rx;
        const dz = Math.cos(s.angle) * s.rz;
        s.group.position.set(nx, Math.sin(t * 1.5 + s.angle) * 0.25, nz);
        s.group.rotation.y = Math.atan2(dx, dz) + Math.PI;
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

      for (let i = 0; i < 18; i++) {
        const a = t * 0.45 + (i / 18) * Math.PI * 2;
        const r = 120 + (i % 3) * 55;
        const gx = 280 + Math.cos(a) * r;
        const gz = -880 + Math.sin(a) * r;
        const gy = 52 + Math.sin(t * 3 + i) * 4;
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
