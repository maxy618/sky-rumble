import * as THREE from 'three';
import { createToyMaterial } from '../render/toonPbrMaterial';
import {
  buildAircraftCarrier,
  buildCanyonViaduct,
  buildCastleLandmark,
  buildGroundedArchBridge,
  buildHydroDam,
  buildObservatory,
  buildRefinery,
  buildToyHouse,
  createGableRoofGeometry,
  getRoofShingleTex,
  getStoneWallTex,
} from './architecture';
import { ColliderWorld } from './colliderWorld';
import { getVisualTerrainHeight } from './islandTerrain';

export interface TownAndHarborRuntime {
  update: (dt: number, nightFactor: number) => void;
}

export function buildTownAndHarbor(scene: THREE.Scene, colliders: ColliderWorld): TownAndHarborRuntime {
  const group = new THREE.Group();

  const winMat = createToyMaterial({
    color: 0xffe49e,
    emissive: 0xffb347,
    emissiveIntensity: 0.04,
    roughness: 0.25,
  });

  // 1. Coastal Toy Town (~120 zero-skew gable townhouses, cobblestone plaza, cathedral & clock tower)
  const townCx = -800;
  const townCz = -720;
  const townGroundY = getVisualTerrainHeight(townCx, townCz);

  const plazaMat = createToyMaterial({ color: 0xc2b9a7, roughness: 0.88 });
  plazaMat.map = getStoneWallTex();
  const plaza = new THREE.Mesh(new THREE.BoxGeometry(116, 0.4, 136), plazaMat);
  plaza.position.set(townCx, townGroundY + 0.15, townCz);
  plaza.receiveShadow = true;
  group.add(plaza);

  const fountainPool = new THREE.Mesh(
    new THREE.CylinderGeometry(11, 12, 2.2, 16),
    createToyMaterial({ color: 0xd6cfc4, roughness: 0.78 }),
  );
  fountainPool.position.set(townCx, townGroundY + 1.1, townCz);
  fountainPool.receiveShadow = true;
  group.add(fountainPool);
  const fountainWater = new THREE.Mesh(
    new THREE.CylinderGeometry(9.6, 9.6, 1.8, 16),
    createToyMaterial({ color: 0x3ec8e8, roughness: 0.18 }),
  );
  fountainWater.position.set(townCx, townGroundY + 1.35, townCz);
  group.add(fountainWater);

  const wallPalette = [0xf7ede0, 0xf6c9b8, 0xc9e4f2, 0xd8f0c8, 0xf7df9c, 0xe8d5f2];
  const roofPalette = [0xd9483b, 0x2b7de9, 0xe08d28, 0x35966a, 0x455a6e];

  // Instanced zero-skew neighborhood houses (castShadow on main bodies only for fast 144+ Hz shadows)
  const houseCount = 120;
  const wallGeo = new THREE.BoxGeometry(1, 1, 1);
  const roofGeo = createGableRoofGeometry(1, 1, 0.44, 0.08);
  const plinthGeo = new THREE.BoxGeometry(1.04, 1, 1.04);

  const wallMat = createToyMaterial({ color: 0xffffff, roughness: 0.65 });
  const roofMat = createToyMaterial({ color: 0xffffff, roughness: 0.52 });
  roofMat.map = getRoofShingleTex();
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

  for (let gx = 0; gx < 14 && idx < houseCount; gx++) {
    for (let gz = 0; gz < 9 && idx < houseCount; gz++) {
      if (gx >= 5 && gx <= 7 && gz >= 3 && gz <= 5) continue;
      const hx = -1080 + gx * 43 + Math.sin(gx * 3.1 + gz) * 4;
      const hz = -950 + gz * 50 + Math.cos(gz * 2.7 + gx) * 4;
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
        id: `house_${idx}`,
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
  group.add(plinths, walls, roofs, windows);

  // Market shops with awnings framing plaza north/south
  for (let m = 0; m < 4; m++) {
    const mx = townCx - 32 + m * 22;
    const mz = townCz - 44;
    const my = getVisualTerrainHeight(mx, mz);
    const shop = buildToyHouse(14, 11, 14, wallPalette[m % wallPalette.length], roofPalette[m % roofPalette.length], winMat, true, true);
    shop.position.set(mx, my, mz);
    group.add(shop);
    colliders.addBox({
      id: `town_shop_${m}`,
      minX: mx - 7.5,
      maxX: mx + 7.5,
      minY: my - 2,
      maxY: my + 17,
      minZ: mz - 7.5,
      maxZ: mz + 7.5,
      kind: 'building',
    });
  }

  // Town Clock Tower Landmark
  const ctX = -800;
  const ctZ = -655;
  const ctY = getVisualTerrainHeight(ctX, ctZ);
  const ctBody = new THREE.Mesh(new THREE.BoxGeometry(15, 46, 15), createToyMaterial({ color: 0xf7e7ce }));
  ctBody.position.set(ctX, ctY + 21, ctZ);
  ctBody.castShadow = true;
  group.add(ctBody);
  const ctSpire = new THREE.Mesh(new THREE.ConeGeometry(11.5, 19, 4), createToyMaterial({ color: 0x2d7bd6 }));
  ctSpire.rotation.y = Math.PI / 4;
  ctSpire.position.set(ctX, ctY + 53, ctZ);
  ctSpire.castShadow = true;
  group.add(ctSpire);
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

  // 2. Grounded Concrete Harbor Quay (-620, -1055) + 3 Piers + Quay Cranes + Containers + Sailboats
  const quayDeckY = 6.2;
  const quayWallMat = createToyMaterial({ color: 0xb2aba0, roughness: 0.86 });
  const quay = new THREE.Mesh(new THREE.BoxGeometry(310, 12, 68), quayWallMat);
  quay.position.set(-620, 0.2, -1060);
  quay.castShadow = true;
  quay.receiveShadow = true;
  group.add(quay);

  const pierMat = createToyMaterial({ color: 0x8f6b4a, roughness: 0.78 });
  const pilingMat = createToyMaterial({ color: 0x59422e, roughness: 0.85 });
  const pierXs = [-715, -620, -525];
  for (const px of pierXs) {
    const pier = new THREE.Mesh(new THREE.BoxGeometry(24, 2.2, 130), pierMat);
    pier.position.set(px, quayDeckY - 1.1, -1150);
    pier.castShadow = true;
    pier.receiveShadow = true;
    group.add(pier);

    for (const pz of [-1110, -1160, -1205]) {
      for (const sx of [-9, 9]) {
        const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.0, 13, 7), pilingMat);
        piling.position.set(px + sx, quayDeckY - 7.5, pz);
        group.add(piling);
      }
    }
  }

  // Shipping containers seated strictly ON TOP of solid quay deck (y = 6.2 -> center = 9.7)
  const contColors = [0xd93829, 0x2b7de9, 0xf2a922, 0x1ca898];
  for (let k = 0; k < 10; k++) {
    const cx = -720 + (k % 5) * 48;
    const cz = -1046 - Math.floor(k / 5) * 28;
    const cont = new THREE.Mesh(
      new THREE.BoxGeometry(15, 7.0, 7.2),
      createToyMaterial({ color: contColors[k % contColors.length] }),
    );
    cont.position.set(cx, quayDeckY + 3.5, cz);
    cont.castShadow = true;
    group.add(cont);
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

  // Harbor Warehouses grounded cleanly behind quay on town edge
  for (let wIdx = 0; wIdx < 2; wIdx++) {
    const wx = -710 + wIdx * 120;
    const wz = -990;
    const wy = getVisualTerrainHeight(wx, wz);
    const wh = buildToyHouse(24, 12, 32, 0xd8dce2, 0x3b5875, winMat, false, false);
    wh.position.set(wx, wy, wz);
    group.add(wh);
    colliders.addBox({
      id: `harbor_warehouse_${wIdx}`,
      minX: wx - 12.5,
      maxX: wx + 12.5,
      minY: wy - 2,
      maxY: wy + 22,
      minZ: wz - 16.5,
      maxZ: wz + 16.5,
      kind: 'building',
    });
  }

  // Twin Harbor Cranes anchored solidly ON the Concrete Quay (not floating in open sea!)
  const craneMat = createToyMaterial({ color: 0xf4b41a });
  for (const crX of [-670, -565]) {
    const crZ = -1080;
    const craneTower = new THREE.Mesh(new THREE.BoxGeometry(5.5, 38, 5.5), craneMat);
    craneTower.position.set(crX, quayDeckY + 19, crZ);
    craneTower.castShadow = true;
    group.add(craneTower);
    const craneArm = new THREE.Mesh(new THREE.BoxGeometry(36, 3.6, 4.2), craneMat);
    craneArm.position.set(crX + 12, quayDeckY + 37, crZ);
    craneArm.castShadow = true;
    group.add(craneArm);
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

  // Moored Sailboats in Harbor Bay water (y = 0)
  const sailboats: THREE.Group[] = [];
  for (let sb = 0; sb < 6; sb++) {
    const sg = new THREE.Group();
    sg.position.set(-720 + sb * 76, 0.25, -1245 - (sb % 2) * 32);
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
    group.add(sg);
    sailboats.push(sg);
  }

  // 3. Striped Lighthouse + Keeper's Cottage on Northern Promontory (840, -1840) + Coastal Sea-Stack Arch
  const lhX = 840;
  const lhZ = -1840;
  const lhY = getVisualTerrainHeight(lhX, lhZ);
  for (let s = 0; s < 5; s++) {
    const stripe = new THREE.Mesh(
      new THREE.CylinderGeometry(7.2 - s * 0.65, 7.85 - s * 0.65, 11, 14),
      createToyMaterial({ color: s % 2 === 0 ? 0xe6392e : 0xfbf8f1 }),
    );
    stripe.position.set(lhX, lhY + 5.5 + s * 11, lhZ);
    stripe.castShadow = true;
    group.add(stripe);
  }
  const lampBulb = new THREE.Mesh(
    new THREE.CylinderGeometry(4.2, 4.2, 6.5, 12),
    new THREE.MeshBasicMaterial({ color: 0xffe89e, toneMapped: false }),
  );
  lampBulb.position.set(lhX, lhY + 58, lhZ);
  group.add(lampBulb);
  const lhRoof = new THREE.Mesh(new THREE.ConeGeometry(5.8, 7.5, 12), createToyMaterial({ color: 0xd93829 }));
  lhRoof.position.set(lhX, lhY + 65, lhZ);
  group.add(lhRoof);

  const beamPivot = new THREE.Group();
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
  const beamCone = new THREE.Mesh(new THREE.ConeGeometry(46, 360, 18, 1, true), beamMat);
  beamCone.rotation.z = Math.PI / 2 + 0.06;
  beamCone.position.set(180, -10, 0);
  beamPivot.add(beamCone);
  group.add(beamPivot);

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
  group.add(keeperHouse);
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

  // 4. Two Properly Grounded Bridges:
  // (a) Harbor Arch Bridge (-240, -1240) anchored directly into North & South shores with sloped ramps!
  group.add(
    buildGroundedArchBridge(
      'harbor_bridge',
      -240,
      -1240,
      360,
      24,
      Math.PI / 2,
      getVisualTerrainHeight,
      colliders,
      winMat,
    ),
  );
  // (b) Eastern Canyon Multi-Arch Stone Viaduct (1320, -180) spanning cliff-to-cliff at exact rim y = 66m!
  group.add(buildCanyonViaduct('canyon_viaduct', 1320, -180, 380, 66, colliders));

  // 5. Hydroelectric Dam & Mountain Reservoir Lake (1320, 260)
  group.add(buildHydroDam(1320, 260, colliders));

  // 6. Southern Alpine Peak Stone Castle (380, 1480) + Snowy Peak Observatory (-360, 1620) + 6 Alpine Chalets (20, 1480)
  const castleY = getVisualTerrainHeight(380, 1480);
  group.add(buildCastleLandmark(380, castleY, 1480, colliders));

  const obsY = getVisualTerrainHeight(-360, 1620);
  const observatory = buildObservatory(-360, obsY, 1620, colliders);
  group.add(observatory.group);

  for (let ch = 0; ch < 6; ch++) {
    const chX = -35 + (ch % 3) * 35;
    const chZ = 1455 + Math.floor(ch / 3) * 42;
    const chY = getVisualTerrainHeight(chX, chZ);
    const chalet = buildToyHouse(13, 9, 14, 0xf2dec0, 0x2f6b4b, winMat, false, true);
    chalet.position.set(chX, chY, chZ);
    chalet.rotation.y = (ch % 2 === 0 ? 0.15 : -0.2);
    group.add(chalet);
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

  // 7. Southeastern Oil Refinery (960, 860)
  const refY = getVisualTerrainHeight(960, 860);
  group.add(buildRefinery(960, refY, 860, winMat, colliders));

  // 8. Offshore Toy Aircraft Carrier & 2 Escort Destroyers (-1480, -1820)
  const carrier = buildAircraftCarrier(-1480, -1820, colliders);
  group.add(carrier.group);

  // 9. Northern Headland Seaside Village (280, -1620) — gives life across the Harbor Bridge!
  for (let nv = 0; nv < 10; nv++) {
    const nx = 160 + (nv % 5) * 46;
    const nz = -1620 + Math.floor(nv / 5) * 42;
    const ny = getVisualTerrainHeight(nx, nz);
    if (ny < 5) continue;
    const h = buildToyHouse(14, 10, 14, wallPalette[nv % wallPalette.length], roofPalette[nv % roofPalette.length], winMat, nv % 3 === 0, true);
    h.position.set(nx, ny, nz);
    group.add(h);
    colliders.addBox({
      id: `north_village_${nv}`,
      minX: nx - 7.5,
      maxX: nx + 7.5,
      minY: ny - 2,
      maxY: ny + 16,
      minZ: nz - 7.5,
      maxZ: nz + 7.5,
      kind: 'building',
    });
  }

  // 10. 7 Spinning Hilltop Windmills on Western Highlands
  const windmillBlades: THREE.Group[] = [];
  const wmCoords: Array<[number, number]> = [
    [-1150, 820],
    [-1020, 710],
    [-1260, 910],
    [-1090, 960],
    [-950, 830],
    [-1310, 740],
    [-1170, 660],
  ];
  wmCoords.forEach(([wx, wz], wmIdx) => {
    const wy = getVisualTerrainHeight(wx, wz);
    const tower = new THREE.Mesh(
      new THREE.CylinderGeometry(3.4, 5.6, 30, 10),
      createToyMaterial({ color: 0xf9f6ee }),
    );
    tower.position.set(wx, wy + 12, wz);
    tower.castShadow = true;
    group.add(tower);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(4.6, 6.5, 10), createToyMaterial({ color: 0xd9483b }));
    roof.position.set(wx, wy + 29.5, wz);
    group.add(roof);

    const wmDoor = new THREE.Mesh(new THREE.BoxGeometry(2.0, 3.6, 1.0), createToyMaterial({ color: 0x6f4326 }));
    wmDoor.position.set(wx, wy + 1.8, wz - 5.1);
    group.add(wmDoor);
    const wmWin = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.8, 0.8), winMat);
    wmWin.position.set(wx, wy + 12, wz - 4.4);
    group.add(wmWin);

    const blades = new THREE.Group();
    blades.position.set(wx, wy + 25, wz - 4.2);
    for (let b = 0; b < 4; b++) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(2.3, 14, 0.45), createToyMaterial({ color: 0xf4e3c1 }));
      const ang = (b * Math.PI) / 2;
      arm.position.set(Math.cos(ang) * 7.0, Math.sin(ang) * 7.0, 0);
      arm.rotation.z = ang + Math.PI / 2;
      blades.add(arm);
    }
    group.add(blades);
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

  scene.add(group);

  let elapsed = 0;
  return {
    update(dt: number, nightFactor: number) {
      elapsed += dt;
      beamPivot.rotation.y += dt * 0.85;
      observatory.dome.rotation.y += dt * 0.35;
      carrier.radar.rotation.y += dt * 1.4;
      beamMat.uniforms.uOpacity.value = 0.10 + nightFactor * 0.36;
      winMat.emissiveIntensity = 0.04 + nightFactor * 1.45;
      for (const bl of windmillBlades) {
        bl.rotation.z += dt * 1.1;
      }
      sailboats.forEach((sb, idx) => {
        sb.rotation.z = Math.sin(elapsed * 1.8 + idx) * 0.04;
        sb.rotation.x = Math.cos(elapsed * 1.4 + idx) * 0.03;
      });
    },
  };
}
