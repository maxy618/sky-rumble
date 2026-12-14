import * as THREE from 'three';
import { createToyMaterial } from '../render/toonPbrMaterial';
import {
  buildAircraftCarrier,
  buildCanyonViaduct,
  buildCastleLandmark,
  buildGroundedArchBridge,
  buildHydroDam,
  buildIndustrialCity,
  buildObservatory,
  buildRefinery,
  buildToyHouse,
  createGableRoofGeometry,
  getRoofShingleTex,
  getStoneWallTex,
} from './architecture';
import { ColliderWorld } from './colliderWorld';
import { mergeStaticGroup } from './geometryBatcher';
import {
  BRIDGE_DECKS,
  GROUND_CAPTURE_ZONES,
  GROUND_SPAWN_BASES,
  getVisualTerrainHeight,
} from './islandTerrain';

export interface TownAndHarborRuntime {
  update: (dt: number, nightFactor: number) => void;
}

export function buildTownAndHarbor(scene: THREE.Scene, colliders: ColliderWorld): TownAndHarborRuntime {
  const rawGroup = new THREE.Group();

  const winMat = createToyMaterial({
    color: 0xffe49e,
    emissive: 0xffb347,
    emissiveIntensity: 0.04,
    roughness: 0.25,
    unique: true,
  });

  const wallPalette = [0xf7ede0, 0xf6c9b8, 0xc9e4f2, 0xd8f0c8, 0xf7df9c, 0xe8d5f2];
  const roofPalette = [0xd9483b, 0x2b7de9, 0xe08d28, 0x35966a, 0x455a6e];

  // 1. Central Industrial Factory City (140, -110) + Refinery Depot (440, 120)
  const indY = getVisualTerrainHeight(140, -110);
  rawGroup.add(buildIndustrialCity(140, indY, -110, winMat, colliders));
  const refY = getVisualTerrainHeight(440, 140);
  rawGroup.add(buildRefinery(440, refY, 140, winMat, colliders));

  // Animated Smoke Plumes drifting cleanly above the 3 Industrial Smokestacks (1 InstancedMesh = 1 draw call!)
  const plumeMat = createToyMaterial({
    color: 0xdce2ea,
    transparent: true,
    opacity: 0.45,
    roughness: 0.95,
    unique: true,
  });
  const plumeEntries: Array<{ baseX: number; baseY: number; baseZ: number; phase: number }> = [];
  const stackWorldOffsets: Array<[number, number]> = [
    [130, -320],
    [235, -320],
    [380, -295],
  ];
  stackWorldOffsets.forEach(([sx, sz], idx) => {
    for (let p = 0; p < 3; p++) {
      plumeEntries.push({ baseX: sx, baseY: indY + 67, baseZ: sz, phase: idx * 2.1 + p * 2.2 });
    }
  });
  const plumeInst = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(3.8, 0), plumeMat, plumeEntries.length);
  plumeInst.userData.dynamic = true;
  const plumeDummy = new THREE.Object3D();
  rawGroup.add(plumeInst);

  // 2. Western Coastal Harbor Town (-1050, -220) + Plaza + Clock Tower
  const townCx = -1050;
  const townCz = -220;
  const townGroundY = getVisualTerrainHeight(townCx, townCz);

  const plazaMat = createToyMaterial({ color: 0xc2b9a7, roughness: 0.88, map: getStoneWallTex() });
  const plaza = new THREE.Mesh(new THREE.BoxGeometry(116, 0.4, 136), plazaMat);
  plaza.position.set(townCx, townGroundY + 0.15, townCz);
  plaza.receiveShadow = true;
  rawGroup.add(plaza);

  const fountainPool = new THREE.Mesh(
    new THREE.CylinderGeometry(11, 12, 2.2, 14),
    createToyMaterial({ color: 0xd6cfc4, roughness: 0.78 }),
  );
  fountainPool.position.set(townCx, townGroundY + 1.1, townCz);
  fountainPool.receiveShadow = true;
  rawGroup.add(fountainPool);
  const fountainWater = new THREE.Mesh(
    new THREE.CylinderGeometry(9.6, 9.6, 1.8, 14),
    createToyMaterial({ color: 0x3ec8e8, roughness: 0.18 }),
  );
  fountainWater.position.set(townCx, townGroundY + 1.35, townCz);
  rawGroup.add(fountainWater);

  // Instanced neighborhoods across both Western Harbor Town & Northern Fortified Town
  const houseCount = 156;
  const wallGeo = new THREE.BoxGeometry(1, 1, 1);
  const roofGeo = createGableRoofGeometry(1, 1, 0.44, 0.08);
  const plinthGeo = new THREE.BoxGeometry(1.04, 1, 1.04);

  const wallMat = createToyMaterial({ color: 0xffffff, roughness: 0.65 });
  const roofMat = createToyMaterial({ color: 0xffffff, roughness: 0.52, map: getRoofShingleTex() });
  const plinthMat = createToyMaterial({ color: 0x878079, roughness: 0.85 });

  const walls = new THREE.InstancedMesh(wallGeo, wallMat, houseCount);
  const roofs = new THREE.InstancedMesh(roofGeo, roofMat, houseCount);
  const windows = new THREE.InstancedMesh(new THREE.BoxGeometry(1.02, 1, 0.68), winMat, houseCount);
  const plinths = new THREE.InstancedMesh(plinthGeo, plinthMat, houseCount);
  walls.castShadow = true;
  walls.receiveShadow = true;
  roofs.castShadow = true;
  roofs.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const c = new THREE.Color();
  let idx = 0;

  // Western Coastal Town grid (centered at -1050, -220 — wide central Capture Zone A plaza!)
  for (let gx = 0; gx < 13 && idx < houseCount; gx++) {
    for (let gz = 0; gz < 9 && idx < houseCount; gz++) {
      if (gx >= 4 && gx <= 8 && gz >= 2 && gz <= 6) continue;
      const hx = -1320 + gx * 45 + Math.sin(gx * 3.1 + gz) * 4;
      const hz = -435 + gz * 52 + Math.cos(gz * 2.7 + gx) * 4;
      const hy = getVisualTerrainHeight(hx, hz);
      if (hy < 6.5) continue;

      const w = 15 + ((gx * 7 + gz * 13) % 7);
      const d = 14 + ((gx * 11 + gz * 5) % 6);
      const h = 11 + ((gx * 3 + gz * 9) % 14);
      const rotY = ((gx + gz) % 4) * (Math.PI / 2);

      dummy.position.set(hx, hy - 1.5, hz);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(w, 4.0, d);
      dummy.updateMatrix();
      plinths.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(hx, hy + h * 0.5, hz);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      walls.setMatrixAt(idx, dummy.matrix);
      walls.setColorAt(idx, c.setHex(wallPalette[(gx + gz) % wallPalette.length]));

      dummy.position.set(hx, hy + h - 0.08, hz);
      dummy.scale.set(w, w, d);
      dummy.updateMatrix();
      roofs.setMatrixAt(idx, dummy.matrix);
      roofs.setColorAt(idx, c.setHex(roofPalette[(gx * 2 + gz) % roofPalette.length]));

      dummy.position.set(hx, hy + h * 0.58, hz);
      dummy.scale.set(w, h * 0.55, d);
      dummy.updateMatrix();
      windows.setMatrixAt(idx, dummy.matrix);

      const halfSpan = Math.max(w, d) * 0.52;
      colliders.addBox({
        id: `whouse_${idx}`,
        minX: hx - halfSpan,
        maxX: hx + halfSpan,
        minY: hy - 2,
        maxY: hy + h + w * 0.45,
        minZ: hz - halfSpan,
        maxZ: hz + halfSpan,
        kind: 'building',
      });
      idx++;
    }
  }

  // Northern Fortified Coastal Town grid (centered at -710, -1850)
  for (let gx = 0; gx < 7 && idx < houseCount; gx++) {
    for (let gz = 0; gz < 7 && idx < houseCount; gz++) {
      const hx = -860 + gx * 48;
      const hz = -2020 + gz * 54;
      const hy = getVisualTerrainHeight(hx, hz);
      if (hy < 6.5) continue;

      const w = 16 + ((gx * 5 + gz * 7) % 6);
      const d = 15 + ((gx * 9 + gz * 3) % 6);
      const h = 12 + ((gx * 7 + gz * 11) % 12);
      const rotY = ((gx + gz) % 4) * (Math.PI / 2);

      dummy.position.set(hx, hy - 1.5, hz);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(w, 4.0, d);
      dummy.updateMatrix();
      plinths.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(hx, hy + h * 0.5, hz);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      walls.setMatrixAt(idx, dummy.matrix);
      walls.setColorAt(idx, c.setHex(wallPalette[(gx + gz + 2) % wallPalette.length]));

      dummy.position.set(hx, hy + h - 0.08, hz);
      dummy.scale.set(w, w, d);
      dummy.updateMatrix();
      roofs.setMatrixAt(idx, dummy.matrix);
      roofs.setColorAt(idx, c.setHex(roofPalette[(gx + gz * 2) % roofPalette.length]));

      dummy.position.set(hx, hy + h * 0.58, hz);
      dummy.scale.set(w, h * 0.55, d);
      dummy.updateMatrix();
      windows.setMatrixAt(idx, dummy.matrix);

      const halfSpan = Math.max(w, d) * 0.52;
      colliders.addBox({
        id: `nhouse_${idx}`,
        minX: hx - halfSpan,
        maxX: hx + halfSpan,
        minY: hy - 2,
        maxY: hy + h + w * 0.45,
        minZ: hz - halfSpan,
        maxZ: hz + halfSpan,
        kind: 'building',
      });
      idx++;
    }
  }

  walls.count = idx;
  roofs.count = idx;
  windows.count = idx;
  plinths.count = idx;
  walls.instanceMatrix.needsUpdate = true;
  roofs.instanceMatrix.needsUpdate = true;
  windows.instanceMatrix.needsUpdate = true;
  plinths.instanceMatrix.needsUpdate = true;
  if (walls.instanceColor) walls.instanceColor.needsUpdate = true;
  if (roofs.instanceColor) roofs.instanceColor.needsUpdate = true;
  rawGroup.add(plinths, walls, roofs, windows);

  // Market shops framing north edge of Harbor Capture Plaza
  for (let m = 0; m < 4; m++) {
    const mx = townCx - 38 + m * 25;
    const mz = townCz - 64;
    const my = getVisualTerrainHeight(mx, mz);
    const shop = buildToyHouse(14, 11, 14, wallPalette[m % wallPalette.length], roofPalette[m % roofPalette.length], winMat, true, true);
    shop.position.set(mx, my, mz);
    rawGroup.add(shop);
  }

  const ctX = townCx;
  const ctZ = townCz + 65;
  const ctY = getVisualTerrainHeight(ctX, ctZ);
  const ctBody = new THREE.Mesh(new THREE.BoxGeometry(15, 46, 15), createToyMaterial({ color: 0xf7e7ce }));
  ctBody.position.set(ctX, ctY + 21, ctZ);
  ctBody.castShadow = true;
  rawGroup.add(ctBody);
  const ctSpire = new THREE.Mesh(new THREE.ConeGeometry(11.5, 19, 4), createToyMaterial({ color: 0x2d7bd6 }));
  ctSpire.rotation.y = Math.PI / 4;
  ctSpire.position.set(ctX, ctY + 53, ctZ);
  ctSpire.castShadow = true;
  rawGroup.add(ctSpire);
  colliders.addBox({
    id: 'clock_tower',
    minX: ctX - 8,
    maxX: ctX + 8,
    minY: ctY - 2,
    maxY: ctY + 62,
    minZ: ctZ - 8,
    maxZ: ctZ + 8,
    kind: 'building',
  });

  // 3. Western Harbor Quay (-1020, -710) + Northern Quay (-710, -1370) + Cranes + Containers
  const quayDeckY = 6.2;
  const quayWallMat = createToyMaterial({ color: 0xb2aba0, roughness: 0.86 });
  const quayW = new THREE.Mesh(new THREE.BoxGeometry(310, 12, 68), quayWallMat);
  quayW.position.set(-1020, 0.2, -715);
  quayW.castShadow = true;
  quayW.receiveShadow = true;
  rawGroup.add(quayW);

  const quayN = new THREE.Mesh(new THREE.BoxGeometry(250, 12, 62), quayWallMat);
  quayN.position.set(-710, 0.2, -1370);
  quayN.castShadow = true;
  quayN.receiveShadow = true;
  rawGroup.add(quayN);

  const pierMat = createToyMaterial({ color: 0x8f6b4a, roughness: 0.78 });
  const pilingMat = createToyMaterial({ color: 0x59422e, roughness: 0.85 });
  for (const px of [-1115, -1020, -925]) {
    const pier = new THREE.Mesh(new THREE.BoxGeometry(24, 2.2, 130), pierMat);
    pier.position.set(px, quayDeckY - 1.1, -805);
    pier.castShadow = true;
    pier.receiveShadow = true;
    rawGroup.add(pier);
    for (const pz of [-765, -815, -860]) {
      for (const sx of [-9, 9]) {
        const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.0, 13, 6), pilingMat);
        piling.position.set(px + sx, quayDeckY - 7.5, pz);
        rawGroup.add(piling);
      }
    }
  }

  const contColors = [0xd93829, 0x2b7de9, 0xf2a922, 0x1ca898];
  for (let k = 0; k < 10; k++) {
    const cx = -1120 + (k % 5) * 48;
    const cz = -700 - Math.floor(k / 5) * 28;
    const cont = new THREE.Mesh(
      new THREE.BoxGeometry(15, 7.0, 7.2),
      createToyMaterial({ color: contColors[k % contColors.length] }),
    );
    cont.position.set(cx, quayDeckY + 3.5, cz);
    cont.castShadow = true;
    rawGroup.add(cont);
    colliders.addBox({
      id: `harbor_container_${k}`,
      minX: cx - 7.5,
      maxX: cx + 7.5,
      minY: quayDeckY,
      maxY: quayDeckY + 7.2,
      minZ: cz - 3.6,
      maxZ: cz + 3.6,
      kind: 'building',
    });
  }

  const craneMat = createToyMaterial({ color: 0xf4b41a });
  for (const crX of [-1070, -965]) {
    const crZ = -730;
    const craneTower = new THREE.Mesh(new THREE.BoxGeometry(5.5, 38, 5.5), craneMat);
    craneTower.position.set(crX, quayDeckY + 19, crZ);
    craneTower.castShadow = true;
    rawGroup.add(craneTower);
    const craneArm = new THREE.Mesh(new THREE.BoxGeometry(36, 3.6, 4.2), craneMat);
    craneArm.position.set(crX + 12, quayDeckY + 37, crZ);
    craneArm.castShadow = true;
    rawGroup.add(craneArm);
    colliders.addBox({
      id: `harbor_crane_${crX}`,
      minX: crX - 4,
      maxX: crX + 4,
      minY: quayDeckY,
      maxY: quayDeckY + 39,
      minZ: crZ - 4,
      maxZ: crZ + 4,
      kind: 'building',
    });
  }

  // Moored Sailboats in Harbor Cove (animated bobbing)
  const sailboats: THREE.Group[] = [];
  for (let sb = 0; sb < 6; sb++) {
    const sg = new THREE.Group();
    sg.name = `sailboat_${sb}`;
    sg.userData.dynamic = true;
    sg.position.set(-1120 + sb * 76, 0.25, -900 - (sb % 2) * 32);
    const sbHull = new THREE.Mesh(new THREE.BoxGeometry(5.5, 2.5, 14), createToyMaterial({ color: 0xf8f6f0 }));
    sbHull.position.y = 0.8;
    sg.add(sbHull);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.3, 14, 6), createToyMaterial({ color: 0x7c4f2b }));
    mast.position.set(0, 7.5, 0);
    sg.add(mast);
    const sail = new THREE.Mesh(
      new THREE.BoxGeometry(0.3, 10, 7.5),
      createToyMaterial({ color: sb % 2 === 0 ? 0xff6b52 : 0x52b6ff }),
    );
    sail.position.set(0, 8.2, 2.2);
    sg.add(sail);
    rawGroup.add(sg);
    sailboats.push(sg);
  }

  // 4. Cliffside Striped Lighthouse + Coastal Sea-Stack Boulders at (1720, -1480, summit y = 28m!)
  const lhX = 1720;
  const lhZ = -1480;
  const lhY = getVisualTerrainHeight(lhX, lhZ);
  for (let s = 0; s < 5; s++) {
    const stripe = new THREE.Mesh(
      new THREE.CylinderGeometry(7.2 - s * 0.65, 7.85 - s * 0.65, 11, 12),
      createToyMaterial({ color: s % 2 === 0 ? 0xe6392e : 0xfbf8f1 }),
    );
    stripe.position.set(lhX, lhY + 5.5 + s * 11, lhZ);
    stripe.castShadow = true;
    rawGroup.add(stripe);
  }
  const lampBulb = new THREE.Mesh(
    new THREE.CylinderGeometry(4.2, 4.2, 6.5, 10),
    new THREE.MeshBasicMaterial({ color: 0xffe89e, toneMapped: false }),
  );
  lampBulb.position.set(lhX, lhY + 58, lhZ);
  rawGroup.add(lampBulb);
  const lhRoof = new THREE.Mesh(new THREE.ConeGeometry(5.8, 7.5, 10), createToyMaterial({ color: 0xd93829 }));
  lhRoof.position.set(lhX, lhY + 65, lhZ);
  rawGroup.add(lhRoof);

  // Granite sea-cliff boulders around lighthouse surf perimeter
  const cliffMat = createToyMaterial({ color: 0x736960, roughness: 0.9 });
  const rockGeo = new THREE.DodecahedronGeometry(8.5, 0);
  for (let b = 0; b < 10; b++) {
    const a = (b / 10) * Math.PI * 2;
    const rx = lhX + Math.cos(a) * (125 + (b % 3) * 28);
    const rz = lhZ + Math.sin(a) * (125 + ((b + 1) % 3) * 24);
    const rMesh = new THREE.Mesh(rockGeo, cliffMat);
    rMesh.position.set(rx, Math.max(-1, getVisualTerrainHeight(rx, rz)) + 2.5, rz);
    rMesh.rotation.set(b * 0.7, b * 1.1, 0);
    rMesh.scale.set(1.2 + (b % 3) * 0.4, 0.9 + (b % 2) * 0.6, 1.3);
    rawGroup.add(rMesh);
  }

  const beamPivot = new THREE.Group();
  beamPivot.userData.dynamic = true;
  beamPivot.position.set(lhX, lhY + 58, lhZ);
  const beamMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(0xffe9a6) },
      uOpacity: { value: 0.25 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float along = pow(clamp(vUv.y, 0.0, 1.0), 1.6);
        gl_FragColor = vec4(uColor, along * uOpacity);
      }
    `,
  });
  const beamCone = new THREE.Mesh(new THREE.ConeGeometry(46, 360, 14, 1, true), beamMat);
  beamCone.rotation.z = Math.PI / 2 + 0.06;
  beamCone.position.set(180, -10, 0);
  beamPivot.add(beamCone);
  rawGroup.add(beamPivot);

  colliders.addBox({
    id: 'lighthouse',
    minX: lhX - 8,
    maxX: lhX + 8,
    minY: lhY - 2,
    maxY: lhY + 68,
    minZ: lhZ - 8,
    maxZ: lhZ + 8,
    kind: 'building',
  });

  const keeperX = lhX - 24;
  const keeperZ = lhZ + 18;
  const keeperY = getVisualTerrainHeight(keeperX, keeperZ);
  const keeperHouse = buildToyHouse(12, 8.5, 15, 0xfaf4e8, 0xd9483b, winMat, false, true);
  keeperHouse.position.set(keeperX, keeperY, keeperZ);
  rawGroup.add(keeperHouse);
  colliders.addBox({
    id: 'lighthouse_cottage',
    minX: keeperX - 6.5,
    maxX: keeperX + 6.5,
    minY: keeperY - 2,
    maxY: keeperY + 14,
    minZ: keeperZ - 8,
    maxZ: keeperZ + 8,
    kind: 'building',
  });

  // 5. Three Properly Grounded Bridges:
  // (a) Western Harbor Arch Bridge (-240, -1080) linking South & North Islands across Strait
  rawGroup.add(
    buildGroundedArchBridge(
      'harbor_bridge',
      -240,
      -1080,
      360,
      24,
      Math.PI / 2,
      getVisualTerrainHeight,
      colliders,
      winMat,
    ),
  );
  // (b) Eastern Industrial Rail Arch Bridge (460, -1080) linking Industrial City to Enemy Northern Shore
  rawGroup.add(
    buildGroundedArchBridge(
      'rail_bridge',
      460,
      -1080,
      360,
      20,
      Math.PI / 2,
      getVisualTerrainHeight,
      colliders,
      winMat,
    ),
  );
  // (c) Eastern Canyon Multi-Arch Stone Viaduct (1320, -180)
  rawGroup.add(buildCanyonViaduct('canyon_viaduct', 1320, -180, 380, 66, colliders));

  // 5b. Smooth Sloped Stone Approach Ramps for Tank Bridges across Northern Strait
  const bridgeRampMat = createToyMaterial({ color: 0x6f7680, roughness: 0.86 });
  for (const br of BRIDGE_DECKS) {
    const rise = br.deckY - br.approachElevY;
    const hyp = Math.hypot(br.rampLen, rise);
    const tilt = Math.atan2(rise, br.rampLen);
    for (const side of [-1, 1] as const) {
      const rz = br.cz + side * (br.halfLen + br.rampLen * 0.5 - 2);
      const ramp = new THREE.Mesh(new THREE.BoxGeometry(br.halfW * 1.9, 1.4, hyp + 4), bridgeRampMat);
      ramp.position.set(br.cx, (br.deckY + br.approachElevY) * 0.5 - 0.55, rz);
      ramp.rotation.x = side * tilt;
      ramp.receiveShadow = true;
      rawGroup.add(ramp);
    }
  }

  // 5c. 3 Contested Combined-Arms Capture Zones (A Harbor Port, B Factory Square, C Eastern Crossroads)
  const sandbagMat = createToyMaterial({ color: 0xb59c72, roughness: 0.9 });
  const crateMat = createToyMaterial({ color: 0x8f6239, roughness: 0.78 });
  const poleMat = createToyMaterial({ color: 0xdfe6ee, roughness: 0.45 });
  const ringGeo = new THREE.RingGeometry(52, 57, 36);
  ringGeo.rotateX(-Math.PI / 2);

  for (const cz of GROUND_CAPTURE_ZONES) {
    const zy = getVisualTerrainHeight(cz.x, cz.z);
    const ringMat = createToyMaterial({ color: cz.accentHex, roughness: 0.45 });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(cz.x, zy + 0.22, cz.z);
    rawGroup.add(ring);

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 22, 6), poleMat);
    pole.position.set(cz.x + 28, zy + 11, cz.z - 28);
    pole.castShadow = true;
    rawGroup.add(pole);

    const banner = new THREE.Mesh(new THREE.BoxGeometry(7.5, 4.2, 0.3), ringMat);
    banner.position.set(cz.x + 31.8, zy + 19.5, cz.z - 28);
    rawGroup.add(banner);

    // Low hull-down sandbag walls & crates framing each zone perimeter (leaves center clear for maneuvering!)
    for (let k = 0; k < 4; k++) {
      const ang = (k / 4) * Math.PI * 2 + 0.45;
      const sx = cz.x + Math.cos(ang) * 44;
      const sz = cz.z + Math.sin(ang) * 44;
      const wall = new THREE.Mesh(new THREE.BoxGeometry(10, 1.8, 2.2), sandbagMat);
      wall.position.set(sx, zy + 0.9, sz);
      wall.rotation.y = -ang + Math.PI / 2;
      wall.castShadow = true;
      wall.receiveShadow = true;
      rawGroup.add(wall);

      const crate = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.8, 2.4), crateMat);
      crate.position.set(sx + Math.cos(ang) * 2.5, zy + 0.9, sz + Math.sin(ang) * 2.5);
      rawGroup.add(crate);
    }
  }

  // Crossroads toy village framing Zone C (780, 180)
  for (let vh = 0; vh < 5; vh++) {
    const ang = (vh / 5) * Math.PI * 2 + 0.2;
    const vx = 780 + Math.cos(ang) * 112;
    const vz = 180 + Math.sin(ang) * 112;
    const vy = getVisualTerrainHeight(vx, vz);
    const ch = buildToyHouse(14, 10, 15, wallPalette[vh % wallPalette.length], roofPalette[vh % roofPalette.length], winMat, false, true);
    ch.position.set(vx, vy, vz);
    ch.rotation.y = -ang;
    rawGroup.add(ch);
    colliders.addBox({
      id: `crossroads_house_${vh}`,
      minX: vx - 7.5,
      maxX: vx + 7.5,
      minY: vy - 2,
      maxY: vy + 16,
      minZ: vz - 8,
      maxZ: vz + 8,
      kind: 'building',
    });
  }

  // 5d. Allied South Motor Pool & Enemy North Armored Depot Staging Pads
  const spawnBases = [GROUND_SPAWN_BASES.blue, GROUND_SPAWN_BASES.red];
  for (const sb of spawnBases) {
    const sy = getVisualTerrainHeight(sb.x, sb.z);
    const pad = new THREE.Mesh(
      new THREE.BoxGeometry(118, 0.35, 96),
      createToyMaterial({ color: 0x6c737c, roughness: 0.88 }),
    );
    pad.position.set(sb.x, sy + 0.18, sb.z);
    pad.receiveShadow = true;
    rawGroup.add(pad);

    const accent = createToyMaterial({ color: sb.team === 'blue' ? 0x3b9eff : 0xe8483c });
    for (let b = -1; b <= 1; b += 2) {
      const shed = new THREE.Mesh(
        new THREE.BoxGeometry(26, 9, 18),
        createToyMaterial({ color: 0x5c6d63, roughness: 0.72 }),
      );
      shed.position.set(sb.x + b * 44, sy + 4.5, sb.z - 28);
      shed.castShadow = true;
      rawGroup.add(shed);

      const stripe = new THREE.Mesh(new THREE.BoxGeometry(26.4, 1.4, 18.4), accent);
      stripe.position.set(sb.x + b * 44, sy + 9.2, sb.z - 28);
      rawGroup.add(stripe);

      colliders.addBox({
        id: `${sb.id}_shed_${b}`,
        minX: sb.x + b * 44 - 13.5,
        maxX: sb.x + b * 44 + 13.5,
        minY: sy - 2,
        maxY: sy + 11,
        minZ: sb.z - 38,
        maxZ: sb.z - 18,
        kind: 'building',
      });
    }
  }

  // 6. Hydroelectric Dam & Mountain Reservoir (1320, 260)
  rawGroup.add(buildHydroDam(1320, 260, colliders));

  // 7. Southern Alpine Landmarks: Castle (960, 1780), Snowy Observatory (440, 2120), 6 Chalets (720, 1520)
  const castleY = getVisualTerrainHeight(960, 1780);
  rawGroup.add(buildCastleLandmark(960, castleY, 1780, colliders));

  const obsY = getVisualTerrainHeight(440, 2120);
  const observatory = buildObservatory(440, obsY, 2120, colliders);
  observatory.dome.userData.dynamic = true;
  rawGroup.add(observatory.group);

  for (let ch = 0; ch < 6; ch++) {
    const chX = 685 + (ch % 3) * 35;
    const chZ = 1495 + Math.floor(ch / 3) * 42;
    const chY = getVisualTerrainHeight(chX, chZ);
    const chalet = buildToyHouse(13, 9, 14, 0xf2dec0, 0x2f6b4b, winMat, false, true);
    chalet.position.set(chX, chY, chZ);
    chalet.rotation.y = ch % 2 === 0 ? 0.15 : -0.2;
    rawGroup.add(chalet);
    colliders.addBox({
      id: `alpine_chalet_${ch}`,
      minX: chX - 7,
      maxX: chX + 7,
      minY: chY - 2,
      maxY: chY + 15,
      minZ: chZ - 7.5,
      maxZ: chZ + 7.5,
      kind: 'building',
    });
  }

  // 8. Offshore Toy Aircraft Carrier & Escorts (-1820, -1120)
  const carrier = buildAircraftCarrier(-1820, -1120, colliders);
  carrier.radar.userData.dynamic = true;
  rawGroup.add(carrier.group);

  // 9. 7 Spinning Hilltop Windmills on Southwest Ridge (-1180, 1280)
  const windmillBlades: THREE.Group[] = [];
  const wmCoords: Array<[number, number]> = [
    [-1180, 1280],
    [-1050, 1170],
    [-1290, 1370],
    [-1120, 1420],
    [-980, 1290],
    [-1340, 1200],
    [-1200, 1120],
  ];
  const wmTowerMat = createToyMaterial({ color: 0xf9f6ee });
  const wmRoofMat = createToyMaterial({ color: 0xd9483b });
  const wmDoorMat = createToyMaterial({ color: 0x6f4326 });
  const bladeMat = createToyMaterial({ color: 0xf4e3c1 });

  wmCoords.forEach(([wx, wz], wmIdx) => {
    const wy = getVisualTerrainHeight(wx, wz);
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 5.6, 30, 10), wmTowerMat);
    tower.position.set(wx, wy + 12, wz);
    tower.castShadow = true;
    rawGroup.add(tower);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(4.6, 6.5, 10), wmRoofMat);
    roof.position.set(wx, wy + 29.5, wz);
    rawGroup.add(roof);

    const wmDoor = new THREE.Mesh(new THREE.BoxGeometry(2.0, 3.6, 1.0), wmDoorMat);
    wmDoor.position.set(wx, wy + 1.8, wz - 5.1);
    rawGroup.add(wmDoor);
    const wmWin = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.8, 0.8), winMat);
    wmWin.position.set(wx, wy + 12, wz - 4.4);
    rawGroup.add(wmWin);

    const blades = new THREE.Group();
    blades.name = `windmill_blades_${wmIdx}`;
    blades.userData.dynamic = true;
    blades.position.set(wx, wy + 25, wz - 4.2);
    for (let b = 0; b < 4; b++) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(2.3, 14, 0.45), bladeMat);
      const ang = (b * Math.PI) / 2;
      arm.position.set(Math.cos(ang) * 7.0, Math.sin(ang) * 7.0, 0);
      arm.rotation.z = ang + Math.PI / 2;
      blades.add(arm);
    }
    rawGroup.add(blades);
    windmillBlades.push(blades);

    colliders.addBox({
      id: `windmill_${wmIdx}`,
      minX: wx - 5.8,
      maxX: wx + 5.8,
      minY: wy - 2.0,
      maxY: wy + 33.0,
      minZ: wz - 5.8,
      maxZ: wz + 5.8,
      kind: 'building',
    });
  });

  // Merge ALL static town, factory, bridge, carrier, dam, castle & windmill meshes into ~20 draw calls!
  const batchedGroup = mergeStaticGroup(rawGroup, 'town_and_landmarks_batched');
  scene.add(batchedGroup);

  // Collect dynamic animated references AFTER mergeStaticGroup swaps compacted pivots
  const finalSailboats = sailboats.map((orig) => batchedGroup.getObjectByName(orig.name) ?? orig);
  const finalBlades = windmillBlades.map((orig) => batchedGroup.getObjectByName(orig.name) ?? orig);

  let elapsed = 0;
  return {
    update(dt: number, nightFactor: number) {
      elapsed += dt;
      beamPivot.rotation.y += dt * 0.85;
      observatory.dome.rotation.y += dt * 0.35;
      carrier.radar.rotation.y += dt * 1.4;
      beamMat.uniforms.uOpacity.value = 0.1 + nightFactor * 0.36;
      winMat.emissiveIntensity = 0.04 + nightFactor * 1.45;
      for (const bl of finalBlades) {
        bl.rotation.z += dt * 1.1;
      }
      for (let i = 0; i < plumeEntries.length; i++) {
        const pl = plumeEntries[i];
        const cyc = (elapsed * 0.32 + pl.phase) % 1;
        plumeDummy.position.set(pl.baseX + cyc * 14, pl.baseY + cyc * 34, pl.baseZ - cyc * 6);
        plumeDummy.scale.setScalar(0.7 + cyc * 1.9);
        plumeDummy.updateMatrix();
        plumeInst.setMatrixAt(i, plumeDummy.matrix);
      }
      plumeInst.instanceMatrix.needsUpdate = true;
      finalSailboats.forEach((sb, idx) => {
        sb.rotation.z = Math.sin(elapsed * 1.8 + idx) * 0.04;
        sb.rotation.x = Math.cos(elapsed * 1.4 + idx) * 0.03;
      });
    },
  };
}
