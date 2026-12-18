import * as THREE from 'three';
import { createToyMaterial } from '../render/toonPbrMaterial';
import { buildToyHouse, getApronConcreteTex, getRunwayAsphaltTex } from './architecture';
import { ColliderWorld } from './colliderWorld';
import { mergeStaticGroup } from './geometryBatcher';
import { MAIN_AIRFIELDS, type AirfieldSpec } from './legacyTerrain';

export interface AirfieldRuntime {
  update: (dt: number, nightFactor: number) => void;
}

export function buildAirfield(scene: THREE.Object3D, colliders: ColliderWorld): AirfieldRuntime {
  const rawGroup = new THREE.Group();
  // Per-base ground height (set inside buildBase); marks/lights use the active base's y
  let y = MAIN_AIRFIELDS[0].elevation + 0.05;

  const rwyMat = createToyMaterial({
    color: 0xffffff,
    roughness: 0.92,
    rimStrength: 0.03,
    map: getRunwayAsphaltTex(),
  });
  rwyMat.polygonOffset = true;
  rwyMat.polygonOffsetFactor = -1;
  rwyMat.polygonOffsetUnits = -2;
  const apronTex = getApronConcreteTex();
  apronTex.repeat.set(9, 30);
  const apronMat = createToyMaterial({ color: 0xffffff, roughness: 0.92, rimStrength: 0.03, map: apronTex });
  apronMat.polygonOffset = true;
  apronMat.polygonOffsetFactor = -1;
  apronMat.polygonOffsetUnits = -2;
  const paintMat = createToyMaterial({ color: 0xe6e8eb, roughness: 0.92, metalness: 0.0, rimStrength: 0.04 });
  // (yellow taxi paint reuses paintMat via a second InstancedMesh tint below)
  paintMat.polygonOffset = true;
  paintMat.polygonOffsetFactor = -3;
  paintMat.polygonOffsetUnits = -5;
  const edgeLightMat = createToyMaterial({
    color: 0xffd27a,
    emissive: 0xffb833,
    emissiveIntensity: 0.15,
    unique: true,
  });
  const strobeMat = createToyMaterial({
    color: 0x80ffaa,
    emissive: 0x33ff88,
    emissiveIntensity: 0.2,
    unique: true,
  });
  const towerGlassMat = createToyMaterial({
    color: 0x72d8ff,
    emissive: 0xffd07a,
    emissiveIntensity: 0.1,
    roughness: 0.15,
    unique: true,
  });
  const barracksWinMat = createToyMaterial({
    color: 0xffe49e,
    emissive: 0xffb347,
    emissiveIntensity: 0.05,
    roughness: 0.25,
    unique: true,
  });

  const hangarMat = createToyMaterial({ color: 0xcfd7e0, roughness: 0.48 });
  const roofBlueMat = createToyMaterial({ color: 0x2b7de9, roughness: 0.46 });
  const roofRedMat = createToyMaterial({ color: 0xd9483b, roughness: 0.46 });
  const hangarRibMat = createToyMaterial({ color: 0x62707f, roughness: 0.52 });
  const hangarDoorMat = createToyMaterial({ color: 0x262c34, roughness: 0.72 });
  const towerMat = createToyMaterial({ color: 0xf4efe3, roughness: 0.55 });
  const tankMat = createToyMaterial({ color: 0xf4f2ec, roughness: 0.44 });
  const cradleMat = createToyMaterial({ color: 0x626b75, roughness: 0.8 });
  const poleMat = paintMat; // windsock pole shares the white paint material (budget)
  const crateMat = createToyMaterial({ color: 0x5f7444, roughness: 0.78 });
  const truckMat = createToyMaterial({ color: 0xf2a922 });
  const bunkerMat = createToyMaterial({ color: 0x7a8086, roughness: 0.86 });

  const radars: THREE.Group[] = [];
  const windsocks: THREE.Group[] = [];

  const lightGeo = new THREE.SphereGeometry(0.55, 7, 5);
  const markDummy = new THREE.Object3D();
  const markMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.04, 1), paintMat, 360);
  markMesh.receiveShadow = true;
  let mIdx = 0;
  // Surface top heights relative to base `y` (runway box top = y+0.125,
  // taxiway/connector top = y+0.25, apron top = y+0.06). Paint sits 6 mm above
  // the surface it belongs to instead of hovering above the whole airfield.
  const RUNWAY_SURFACE_DY = 0.125;
  const TAXIWAY_SURFACE_DY = 0.25;
  const APRON_SURFACE_DY = 0.06;
  const PAINT_HALF_THICKNESS = 0.02;
  const PAINT_GAP = 0.006;
  const addMark = (mx: number, mz: number, mw: number, md: number, surfaceDy = RUNWAY_SURFACE_DY) => {
    if (mIdx >= 360) return;
    markDummy.position.set(mx, y + surfaceDy + PAINT_HALF_THICKNESS + PAINT_GAP, mz);
    markDummy.scale.set(mw, 1, md);
    markDummy.updateMatrix();
    markMesh.setMatrixAt(mIdx++, markDummy.matrix);
  };

  const taxiMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.04, 1), paintMat, 220);
  { const yc = new THREE.Color(0xf7c948); for (let i = 0; i < 220; i++) taxiMesh.setColorAt(i, yc); }
  taxiMesh.receiveShadow = true;
  let tIdx = 0;
  const addTaxiMark = (mx: number, mz: number, mw: number, md: number, surfaceDy = APRON_SURFACE_DY) => {
    if (tIdx >= 220) return;
    markDummy.position.set(mx, y + surfaceDy + PAINT_HALF_THICKNESS + PAINT_GAP, mz);
    markDummy.scale.set(mw, 1, md);
    markDummy.updateMatrix();
    taxiMesh.setMatrixAt(tIdx++, markDummy.matrix);
  };

  const edgeMesh = new THREE.InstancedMesh(lightGeo, edgeLightMat, 280);
  let lIdx = 0;

  const buildBase = (af: AirfieldSpec): void => {
    const prefix = af.id;
    const isEnemy = af.team === 'red';
    const minZ = af.minZ;
    const maxZ = af.maxZ;
    const centerZ = (minZ + maxZ) * 0.5;
    const len = maxZ - minZ;
    const cx = af.cx;
    // Apron side: +1 = apron east of runway, -1 = west (mirrors all local X)
    const side = af.apronMinX > cx ? 1 : -1;
    const L = (lx: number) => cx + side * lx; // local -> world X
    y = af.elevation + 0.05;
    const accentMat = isEnemy ? roofRedMat : roofBlueMat;

    // Concrete Runway + Apron + Parallel Taxiway
    const rwy = new THREE.Mesh(new THREE.BoxGeometry(56, 0.25, len), rwyMat);
    rwy.position.set(cx, y, centerZ);
    rwy.receiveShadow = true;
    rawGroup.add(rwy);

    const apron = new THREE.Mesh(new THREE.BoxGeometry(176, 0.22, 560), apronMat);
    apron.position.set(L(116), y - 0.05, centerZ);
    apron.receiveShadow = true;
    rawGroup.add(apron);

    const taxiway = new THREE.Mesh(new THREE.BoxGeometry(16, 0.22, len - 110), apronMat);
    taxiway.position.set(L(54), y + 0.14, centerZ);
    taxiway.receiveShadow = true;
    rawGroup.add(taxiway);

    for (const cz of [minZ + 90, centerZ, maxZ - 90]) {
      // Connector spans only the gap between runway edge (local 28) and
      // taxiway edge (local 46): overlapping the runway/taxiway boxes put
      // near-coplanar top faces over them (z-fighting flicker).
      const conn = new THREE.Mesh(new THREE.BoxGeometry(18, 0.22, 18), apronMat);
      conn.position.set(L(37), y + 0.14, cz);
      conn.receiveShadow = true;
      rawGroup.add(conn);
    }

    // Markings
    for (let z = minZ + 70; z <= maxZ - 70; z += 44) addMark(cx, z, 1.8, 22);
    for (const s of [-25.5, 25.5]) addMark(cx + s, centerZ, 0.9, len - 40);
    for (const tz of [minZ + 120, maxZ - 120]) {
      for (const sx of [-13, 13]) addMark(cx + sx, tz, 4.5, 34);
    }
    for (const tz of [minZ + 22, maxZ - 22]) {
      for (let x = -22; x <= 22; x += 6.2) addMark(cx + x, tz, 3.0, 26);
    }

    // Apron/taxi paint: yellow centerline + parking stand boxes (the bare
    // concrete slab read as an empty grey void from the cockpit)
    for (let z = minZ + 60; z <= maxZ - 60; z += 26) addTaxiMark(L(54), z, 0.7, 13, TAXIWAY_SURFACE_DY);
    for (let z = centerZ - 270; z <= centerZ + 270; z += 26) addTaxiMark(L(112), z, 0.7, 13, APRON_SURFACE_DY);
    for (let i = 0; i < 4; i++) {
      const hz = centerZ - 165 + i * 108;
      const sx = L(150);
      addTaxiMark(sx, hz - 15, 26, 0.8, APRON_SURFACE_DY); // stand box edges
      addTaxiMark(sx, hz + 15, 26, 0.8, APRON_SURFACE_DY);
      addTaxiMark(L(137), hz, 0.8, 30, APRON_SURFACE_DY);
      addTaxiMark(L(163), hz, 0.8, 30, APRON_SURFACE_DY);
      addTaxiMark(sx, hz, 0.7, 12, APRON_SURFACE_DY); // nose-in lead line stub
    }

    // Edge Lights & Threshold Strobes
    for (let z = minZ + 20; z <= maxZ - 20 && lIdx < 280; z += 56) {
      for (const s of [-29.5, 29.5]) {
        if (lIdx < 280) {
          markDummy.position.set(cx + s, y + 0.45, z);
          markDummy.scale.set(1, 1, 1);
          markDummy.updateMatrix();
          edgeMesh.setMatrixAt(lIdx++, markDummy.matrix);
        }
      }
    }
    for (const tz of [minZ - 2, maxZ + 2]) {
      for (let x = -24; x <= 24; x += 8) {
        const st = new THREE.Mesh(lightGeo, strobeMat);
        st.position.set(cx + x, y + 0.45, tz);
        rawGroup.add(st);
      }
    }

    // 4 Quonset Hangars
    for (let i = 0; i < 4; i++) {
      const hz = centerZ - 165 + i * 108;
      const hx = L(216);
      const arch = new THREE.Mesh(
        new THREE.CylinderGeometry(18, 18, 38, 14, 1, false, 0, Math.PI),
        i % 2 === 1 ? accentMat : hangarMat,
      );
      arch.rotation.z = Math.PI / 2;
      arch.rotation.y = Math.PI / 2;
      arch.scale.set(1, 1, 0.8);
      arch.position.set(hx, y, hz);
      arch.castShadow = true;
      arch.receiveShadow = true;
      rawGroup.add(arch);

      for (const rx of [-14, -4, 4, 14]) {
        const rib = new THREE.Mesh(new THREE.TorusGeometry(18.1, 0.45, 5, 14, Math.PI), hangarRibMat);
        rib.position.set(hx + side * rx, y, hz);
        rib.rotation.y = Math.PI / 2;
        rib.scale.set(1, 0.8, 1);
        rawGroup.add(rib);
      }

      const door = new THREE.Mesh(new THREE.BoxGeometry(1.8, 11.2, 26), hangarDoorMat);
      door.position.set(hx - side * 18.8, y + 5.6, hz);
      rawGroup.add(door);

      colliders.addBox({
        id: `${prefix}_hangar_${i}`,
        minX: hx - 20,
        maxX: hx + 20,
        minY: y,
        maxY: y + 15.0,
        minZ: hz - 19,
        maxZ: hz + 19,
        kind: 'building',
      });
    }

    // Control Tower + Dynamic Rotating Radar Dish
    const towerX = L(160);
    const towerZ = centerZ - 265;
    const towerBase = new THREE.Mesh(new THREE.CylinderGeometry(6.4, 8.2, 23, 12), towerMat);
    towerBase.position.set(towerX, y + 11.5, towerZ);
    towerBase.castShadow = true;
    towerBase.receiveShadow = true;
    rawGroup.add(towerBase);

    const towerCab = new THREE.Mesh(new THREE.CylinderGeometry(9.2, 7.4, 6.4, 10), towerGlassMat);
    towerCab.position.set(towerX, y + 25.5, towerZ);
    towerCab.castShadow = true;
    rawGroup.add(towerCab);

    const towerCap = new THREE.Mesh(new THREE.ConeGeometry(10.4, 3.8, 10), accentMat);
    towerCap.position.set(towerX, y + 30.2, towerZ);
    towerCap.castShadow = true;
    rawGroup.add(towerCap);

    const radarGroup = new THREE.Group();
    radarGroup.userData.dynamic = true;
    radarGroup.position.set(towerX, y + 33.5, towerZ);
    const dish = new THREE.Mesh(new THREE.BoxGeometry(7.2, 1.8, 0.8), accentMat);
    radarGroup.add(dish);
    rawGroup.add(radarGroup);
    radars.push(radarGroup);

    colliders.addBox({
      id: `${prefix}_tower`,
      minX: towerX - 9.5,
      maxX: towerX + 9.5,
      minY: y,
      maxY: y + 34,
      minZ: towerZ - 9.5,
      maxZ: towerZ + 9.5,
      kind: 'building',
    });

    // Fuel Depot & Barracks (plus fortified bunkers at Enemy Base)
    for (let f = 0; f < 3; f++) {
      const fz = centerZ + 220 + f * 12;
      const fx = L(178);
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.4, 15, 12), f === 1 ? accentMat : tankMat);
      cyl.rotation.z = Math.PI / 2;
      cyl.position.set(fx, y + 4.2, fz);
      cyl.castShadow = true;
      rawGroup.add(cyl);
      const cr = new THREE.Mesh(new THREE.BoxGeometry(11, 2.2, 5.2), cradleMat);
      cr.position.set(fx, y + 1.1, fz);
      rawGroup.add(cr);
      colliders.addBox({
        id: `${prefix}_fuel_tank_${f}`,
        minX: fx - 7.6,
        maxX: fx + 7.6,
        minY: y,
        maxY: y + 7.6,
        minZ: fz - 3.5,
        maxZ: fz + 3.5,
        kind: 'building',
      });
    }

    const barracks = buildToyHouse(
      14,
      7.5,
      22,
      0xe8dfc8,
      isEnemy ? 0x5c3636 : 0x3b6e52,
      barracksWinMat,
      false,
      true,
    );
    barracks.position.set(L(162), y, centerZ + 285);
    rawGroup.add(barracks);
    colliders.addBox({
      id: `${prefix}_barracks`,
      minX: Math.min(L(154.5), L(169.5)),
      maxX: Math.max(L(154.5), L(169.5)),
      minY: y,
      maxY: y + 13.5,
      minZ: centerZ + 273.5,
      maxZ: centerZ + 296.5,
      kind: 'building',
    });

    // Concrete AA Revetments flanking opposite edge of runway
    for (let b = 0; b < 3; b++) {
      const bz = centerZ - 320 + b * 320;
      const bx = L(-58);
      const wall = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 11, 4.2, 8, 1, true), bunkerMat);
      wall.position.set(bx, y + 2.0, bz);
      rawGroup.add(wall);
      // Solid collider for the revetment ring (was missing — aircraft flew
      // straight through the round concrete pads left of the runway).
      colliders.addBox({
        id: `${prefix}_revetment_${b}`,
        minX: bx - 11.5,
        maxX: bx + 11.5,
        minY: y,
        maxY: y + 4.4,
        minZ: bz - 11.5,
        maxZ: bz + 11.5,
        kind: 'building',
      });
    }

    // Animated Windsock (Blue/White for Allied South, Red/White for Enemy North)
    const sockZ = isEnemy ? maxZ - 260 : minZ + 260;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 10, 7), poleMat);
    pole.position.set(L(-40), y + 5, sockZ);
    rawGroup.add(pole);

    const sockGroup = new THREE.Group();
    sockGroup.name = `${prefix}_windsock`;
    sockGroup.userData.dynamic = true;
    sockGroup.position.set(L(-40), y + 9.6, sockZ);
    for (let s = 0; s < 4; s++) {
      const seg = new THREE.Mesh(
        new THREE.CylinderGeometry(0.55 - s * 0.08, 0.63 - s * 0.08, 0.95, 8),
        s % 2 === 0 ? accentMat : tankMat,
      );
      seg.rotation.z = Math.PI / 2;
      seg.position.x = 0.6 + s * 0.92;
      sockGroup.add(seg);
    }
    rawGroup.add(sockGroup);
    windsocks.push(sockGroup);

    // Fuel Trucks & Crates
    for (let t = 0; t < 3; t++) {
      const tz = centerZ - 110 + t * 88;
      const body = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.2, 7.6), truckMat);
      body.position.set(L(86), y + 1.4, tz);
      body.castShadow = true;
      rawGroup.add(body);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.0, 2.6), accentMat);
      cab.position.set(L(86), y + 1.3, tz - 4.4);
      cab.castShadow = true;
      rawGroup.add(cab);

      colliders.addBox({
        id: `${prefix}_truck_${t}`,
        minX: Math.min(L(83.7), L(88.3)),
        maxX: Math.max(L(83.7), L(88.3)),
        minY: y,
        maxY: y + 2.8,
        minZ: tz - 5.8,
        maxZ: tz + 4.0,
        kind: 'building',
      });

      const crate = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.6, 2.4), crateMat);
      crate.position.set(L(95), y + 0.8, tz + 6);
      crate.castShadow = true;
      rawGroup.add(crate);
      colliders.addBox({
        id: `${prefix}_crate_${t}`,
        minX: Math.min(L(93.6), L(96.4)),
        maxX: Math.max(L(93.6), L(96.4)),
        minY: y,
        maxY: y + 1.8,
        minZ: tz + 4.6,
        maxZ: tz + 7.4,
        kind: 'building',
      });
    }
  };

  for (const af of MAIN_AIRFIELDS) buildBase(af);

  markMesh.count = mIdx;
  markMesh.instanceMatrix.needsUpdate = true;
  edgeMesh.count = lIdx;
  edgeMesh.instanceMatrix.needsUpdate = true;
  taxiMesh.count = tIdx;
  taxiMesh.instanceMatrix.needsUpdate = true;
  rawGroup.add(markMesh, edgeMesh, taxiMesh);

  // Merge all static airfield meshes into <15 draw calls for 144+ FPS!
  const batchedGroup = mergeStaticGroup(rawGroup, 'airfields_batched');
  scene.add(batchedGroup);

  const finalWindsocks = windsocks.map((ws) => batchedGroup.getObjectByName(ws.name) ?? ws);

  let elapsed = 0;
  return {
    update(dt: number, nightFactor: number) {
      elapsed += dt;
      for (const r of radars) r.rotation.y += dt * 1.6;
      finalWindsocks.forEach((ws, idx) => {
        ws.rotation.y = Math.sin(elapsed * 2.4 + idx) * 0.16 + 0.35;
        ws.rotation.z = Math.sin(elapsed * 4.2 + idx) * 0.06;
      });

      edgeLightMat.emissiveIntensity = 0.25 + nightFactor * 2.6;
      strobeMat.emissiveIntensity =
        0.35 + (Math.sin(elapsed * 6.0) > 0.2 ? 1.8 : 0.2) * (0.4 + nightFactor);
      towerGlassMat.emissiveIntensity = 0.08 + nightFactor * 1.4;
      barracksWinMat.emissiveIntensity = 0.04 + nightFactor * 1.45;
    },
  };
}
