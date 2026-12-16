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
  getStoneWallTex,
} from './architecture';
import { ColliderWorld } from './colliderWorld';
import { buildOrganicCities } from './cityBuilder';
import { buildRoadNetwork } from './roadNetwork';
import { mergeStaticGroup } from './geometryBatcher';
import {
  BRIDGE_DECKS,
  GROUND_CAPTURE_ZONES,
  GROUND_SPAWN_BASES,
  WORLD_LANDMARKS,
  getVisualTerrainHeight,
} from './legacyTerrain';

export interface TownAndHarborRuntime {
  update: (dt: number, nightFactor: number) => void;
  streetLampPositions: Array<{ x: number; y: number; z: number }>;
  cityGlowCenters: Array<{ x: number; y: number; z: number; radius: number }>;
  skylineEmissiveMats: THREE.MeshStandardMaterial[];
}

export function buildTownAndHarbor(scene: THREE.Object3D, colliders: ColliderWorld): TownAndHarborRuntime {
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

  // 1. Central Industrial Factory City + Refinery Depot
  const indY = getVisualTerrainHeight(WORLD_LANDMARKS.industrial.x, WORLD_LANDMARKS.industrial.z);
  rawGroup.add(buildIndustrialCity(WORLD_LANDMARKS.industrial.x, indY, WORLD_LANDMARKS.industrial.z, winMat, colliders));
  const refY = getVisualTerrainHeight(WORLD_LANDMARKS.refinery.x, WORLD_LANDMARKS.refinery.z);
  rawGroup.add(buildRefinery(WORLD_LANDMARKS.refinery.x, refY, WORLD_LANDMARKS.refinery.z, winMat, colliders));

  // Connected road network + organic metropolis (downtown skyline, suburbs, villages).
  // Built BEFORE smoke plumes so cooling-tower stacks join the animated plume system.
  const roadNet = buildRoadNetwork(rawGroup, winMat);
  const cityBuild = buildOrganicCities(rawGroup, winMat, colliders);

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
  for (const st of cityBuild.extraSmokeStacks) {
    plumeEntries.push({ baseX: st.x, baseY: st.y, baseZ: st.z, phase: plumeEntries.length * 1.7 });
  }
  const plumeInst = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(3.8, 0), plumeMat, plumeEntries.length);
  plumeInst.userData.dynamic = true;
  const plumeDummy = new THREE.Object3D();
  rawGroup.add(plumeInst);

  // 2. Western Coastal Harbor Town + Plaza + Clock Tower
  const townCx = WORLD_LANDMARKS.harbor.x;
  const townCz = WORLD_LANDMARKS.harbor.z;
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
  fountainPool.position.set(townCx + 52, townGroundY + 1.1, townCz - 44);
  fountainPool.receiveShadow = true;
  rawGroup.add(fountainPool);
  const fountainWater = new THREE.Mesh(
    new THREE.CylinderGeometry(9.6, 9.6, 1.8, 14),
    createToyMaterial({ color: 0x3ec8e8, roughness: 0.18 }),
  );
  fountainWater.position.set(townCx + 52, townGroundY + 1.35, townCz - 44);
  rawGroup.add(fountainWater);

  // Western Harbor + Northern neighborhoods are now built by the organic city builder
  // (buildOrganicCities above): ring streets, courtyards and varied blocks replace the
  // old instanced house grids that read as empty squares on grass.

  // Market shops framing north edge of Harbor Capture Plaza
  for (let m = 0; m < 4; m++) {
    const mx = townCx - 38 + m * 25;
    const mz = townCz - 64;
    const my = getVisualTerrainHeight(mx, mz);
    const shop = buildToyHouse(14, 11, 14, wallPalette[m % wallPalette.length], roofPalette[m % roofPalette.length], winMat, true, true);
    shop.position.set(mx, my, mz);
    rawGroup.add(shop);
  }

  const ctX = townCx + 42;
  const ctZ = townCz + 62; // SE of the plaza centre, clear of both avenues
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
    id: 'clock_tower_body',
    minX: ctX - 7.5,
    maxX: ctX + 7.5,
    minY: ctY - 2,
    maxY: ctY + 44,
    minZ: ctZ - 7.5,
    maxZ: ctZ + 7.5,
    kind: 'building',
  });
  colliders.addBox({
    id: 'clock_tower_spire',
    minX: ctX - 4.5,
    maxX: ctX + 4.5,
    minY: ctY + 44,
    maxY: ctY + 60,
    minZ: ctZ - 4.5,
    maxZ: ctZ + 4.5,
    kind: 'building',
  });

  // 3. Western Harbor Quay (shifted east to -890 so West Bay Bridge -1120 lands clear!) + Breakwater Moles + Northern Quay
  const quayDeckY = 6.2;
  const quayWallMat = createToyMaterial({ color: 0xb2aba0, roughness: 0.86 });
  const quayW = new THREE.Mesh(new THREE.BoxGeometry(340, 12, 76), quayWallMat);
  quayW.position.set(-890, 0.2, -715);
  quayW.castShadow = true;
  quayW.receiveShadow = true;
  rawGroup.add(quayW);
  for (const bx of [-1055, -725]) {
    const mole = new THREE.Mesh(new THREE.BoxGeometry(26, 11, 145), quayWallMat);
    mole.position.set(bx, -0.2, -790);
    mole.castShadow = true;
    mole.receiveShadow = true;
    rawGroup.add(mole);
  }

  const quayN = new THREE.Mesh(new THREE.BoxGeometry(250, 12, 62), quayWallMat);
  quayN.position.set(-710, 0.2, -1370);
  quayN.castShadow = true;
  quayN.receiveShadow = true;
  rawGroup.add(quayN);

  const pierMat = createToyMaterial({ color: 0x8f6b4a, roughness: 0.78 });
  const pilingMat = createToyMaterial({ color: 0x59422e, roughness: 0.85 });
  for (const px of [-985, -890, -795]) {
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
  // Container yard sits WEST of the railway corridor (rail passes ~(-835,-620) -> (-980,-790));
  // keep every stack clear of the tracks so the train never clips through cargo.
  const contSlots: Array<[number, number]> = [
    [-990, -700], [-1038, -700], [-1086, -700], [-990, -728], [-1038, -728],
    [-1086, -728], [-990, -756], [-1038, -756], [-1086, -756], [-1038, -784],
  ];
  for (let k = 0; k < contSlots.length; k++) {
    const [cx, cz] = contSlots[k];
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
  for (const crX of [-945, -835]) {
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

  // 4. Cliffside Striped Lighthouse + Coastal Sea-Stack Boulders
  const lhX = WORLD_LANDMARKS.lighthouse.x;
  const lhZ = WORLD_LANDMARKS.lighthouse.z;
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

  colliders.addCylinder('lighthouse', lhX, lhZ, 6.2, lhY - 2, lhY + 64, 'building');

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
  // (c) Eastern Canyon Multi-Arch Stone Viaduct spanning the carved canyon
  rawGroup.add(buildCanyonViaduct('canyon_viaduct', WORLD_LANDMARKS.canyonViaduct.x, WORLD_LANDMARKS.canyonViaduct.z, 380, 66, colliders));
  // (d) Western Bay Arch Bridge (-1120, -1080) linking West Valley to the Northern shore
  rawGroup.add(
    buildGroundedArchBridge(
      'west_bay_bridge',
      -1120,
      -1080,
      360,
      24,
      Math.PI / 2,
      getVisualTerrainHeight,
      colliders,
      winMat,
    ),
  );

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

  // Crossroads village at Zone C (1120, 260) is built by buildOrganicCities.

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
      shed.position.set(sb.x + b * 44, sy + 4.5, sb.z + 30);
      shed.castShadow = true;
      rawGroup.add(shed);

      const stripe = new THREE.Mesh(new THREE.BoxGeometry(26.4, 1.4, 18.4), accent);
      stripe.position.set(sb.x + b * 44, sy + 9.2, sb.z + 30);
      rawGroup.add(stripe);

      colliders.addBox({
        id: `${sb.id}_shed_${b}`,
        minX: sb.x + b * 44 - 13.5,
        maxX: sb.x + b * 44 + 13.5,
        minY: sy - 2,
        maxY: sy + 11,
        minZ: sb.z + 20,
        maxZ: sb.z + 40,
        kind: 'building',
      });
    }
  }

  // 6. Hydroelectric Dam & Mountain Reservoir
  rawGroup.add(buildHydroDam(WORLD_LANDMARKS.hydroDam.x, WORLD_LANDMARKS.hydroDam.z, colliders));

  // 7. Southern Alpine Landmarks: Castle & Snowy Observatory (Chalets built in buildOrganicCities)
  const castleY = getVisualTerrainHeight(WORLD_LANDMARKS.castle.x, WORLD_LANDMARKS.castle.z);
  rawGroup.add(buildCastleLandmark(WORLD_LANDMARKS.castle.x, castleY, WORLD_LANDMARKS.castle.z, colliders));

  const obsY = getVisualTerrainHeight(WORLD_LANDMARKS.observatory.x, WORLD_LANDMARKS.observatory.z);
  const observatory = buildObservatory(WORLD_LANDMARKS.observatory.x, obsY, WORLD_LANDMARKS.observatory.z, colliders);
  observatory.dome.userData.dynamic = true;
  rawGroup.add(observatory.group);

  // 8. Offshore Toy Aircraft Carrier & Escorts
  const carrier = buildAircraftCarrier(WORLD_LANDMARKS.carrier.x, WORLD_LANDMARKS.carrier.z, colliders);
  carrier.radar.userData.dynamic = true;
  rawGroup.add(carrier.group);

  // 9. 7 Spinning Hilltop Windmills on Southwest Ridge (-2300, 1500)
  const windmillBlades: THREE.Group[] = [];
  const wmCoords: Array<[number, number]> = [
    [-2300, 1500],
    [-2170, 1390],
    [-2410, 1590],
    [-2240, 1640],
    [-2100, 1510],
    [-2460, 1420],
    [-2320, 1340],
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

    colliders.addCylinder(`windmill_${wmIdx}`, wx, wz, 4.6, wy - 2, wy + 31, 'building');
  });

  // Merge ALL static town, factory, bridge, carrier, dam, castle & windmill meshes into ~20 draw calls!
  const batchedGroup = mergeStaticGroup(rawGroup, 'town_and_landmarks_batched');
  scene.add(batchedGroup);

  // Collect dynamic animated references AFTER mergeStaticGroup swaps compacted pivots
  const finalSailboats = sailboats.map((orig) => batchedGroup.getObjectByName(orig.name) ?? orig);
  const finalBlades = windmillBlades.map((orig) => batchedGroup.getObjectByName(orig.name) ?? orig);

  let elapsed = 0;
  return {
    streetLampPositions: [...cityBuild.streetLampPositions, ...roadNet.roadsideLampPositions],
    cityGlowCenters: cityBuild.cityGlowCenters,
    skylineEmissiveMats: cityBuild.skylineEmissiveMats,
    update(dt: number, nightFactor: number) {
      elapsed += dt;
      beamPivot.rotation.y += dt * 0.85;
      observatory.dome.rotation.y += dt * 0.35;
      carrier.radar.rotation.y += dt * 1.4;
      beamMat.uniforms.uOpacity.value = 0.1 + nightFactor * 0.36;
      winMat.emissiveIntensity = 0.04 + nightFactor * 1.45;
      for (const m of cityBuild.skylineEmissiveMats) {
        m.emissiveIntensity = 0.05 + nightFactor * 1.65;
      }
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
