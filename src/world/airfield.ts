import * as THREE from 'three';
import { createToyMaterial } from '../render/toonPbrMaterial';
import { buildToyHouse, getRunwayAsphaltTex } from './architecture';
import { ColliderWorld } from './colliderWorld';
import { RUNWAY_BOUNDS } from './islandTerrain';

export interface AirfieldRuntime {
  update: (dt: number, nightFactor: number) => void;
}

export function buildAirfield(scene: THREE.Scene, colliders: ColliderWorld): AirfieldRuntime {
  const group = new THREE.Group();
  const y = RUNWAY_BOUNDS.elevation + 0.05;

  // 1. Expanded Concrete Runway Strip (1450m x 56m) — matte anti-glare tarmac
  const rwyMat = createToyMaterial({ color: 0xffffff, roughness: 0.92, rimStrength: 0.03 });
  rwyMat.map = getRunwayAsphaltTex();
  const rwy = new THREE.Mesh(new THREE.BoxGeometry(56, 0.25, 1450), rwyMat);
  rwy.position.set(0, y, -15);
  rwy.receiveShadow = true;
  group.add(rwy);

  // Expanded Apron + Full Parallel Taxiway + 3 Connecting Turnoffs
  const apronMat = createToyMaterial({ color: 0x4a525d, roughness: 0.92, rimStrength: 0.03 });
  const apron = new THREE.Mesh(new THREE.BoxGeometry(162, 0.22, 560), apronMat);
  apron.position.set(119, y - 0.01, 40);
  apron.receiveShadow = true;
  group.add(apron);

  const taxiway = new THREE.Mesh(new THREE.BoxGeometry(16, 0.22, 1340), apronMat);
  taxiway.position.set(54, y - 0.01, -15);
  taxiway.receiveShadow = true;
  group.add(taxiway);

  for (const cz of [-640, 20, 620]) {
    const conn = new THREE.Mesh(new THREE.BoxGeometry(44, 0.22, 18), apronMat);
    conn.position.set(34, y - 0.01, cz);
    conn.receiveShadow = true;
    group.add(conn);
  }

  // Batched Runway Markings (centerline dashes, aiming bars, threshold piano keys, side lines -> 1 InstancedMesh!)
  const paintMat = new THREE.MeshStandardMaterial({ color: 0xe6e8eb, roughness: 0.92, metalness: 0.0 });
  const markDummy = new THREE.Object3D();
  const markMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.04, 1), paintMat, 80);
  markMesh.receiveShadow = true;
  let mIdx = 0;
  const addMark = (mx: number, mz: number, mw: number, md: number) => {
    if (mIdx >= 80) return;
    markDummy.position.set(mx, y + 0.14, mz);
    markDummy.scale.set(mw, 1, md);
    markDummy.updateMatrix();
    markMesh.setMatrixAt(mIdx++, markDummy.matrix);
  };
  for (let z = -660; z <= 630; z += 44) addMark(0, z, 1.8, 22);
  for (const side of [-25.5, 25.5]) addMark(side, -15, 0.9, 1410);
  for (const tz of [-610, 580]) {
    for (const sx of [-13, 13]) addMark(sx, tz, 4.5, 34);
  }
  for (const tz of [-715, 685]) {
    for (let x = -22; x <= 22; x += 6.2) addMark(x, tz, 3.0, 26);
  }
  markMesh.count = mIdx;
  markMesh.instanceMatrix.needsUpdate = true;
  group.add(markMesh);

  // Runway Edge Lights & Approach Strobes
  const lightGeo = new THREE.SphereGeometry(0.55, 8, 6);
  const edgeLightMat = new THREE.MeshStandardMaterial({
    color: 0xffd27a,
    emissive: 0xffb833,
    emissiveIntensity: 0.15,
    toneMapped: false,
  });
  const strobeMat = new THREE.MeshStandardMaterial({
    color: 0x80ffaa,
    emissive: 0x33ff88,
    emissiveIntensity: 0.2,
    toneMapped: false,
  });

  const edgeMesh = new THREE.InstancedMesh(lightGeo, edgeLightMat, 64);
  const dummy = new THREE.Object3D();
  let lIdx = 0;
  for (let z = -720; z <= 690 && lIdx < 64; z += 46) {
    for (const side of [-29.5, 29.5]) {
      if (lIdx < 64) {
        dummy.position.set(side, y + 0.45, z);
        dummy.updateMatrix();
        edgeMesh.setMatrixAt(lIdx++, dummy.matrix);
      }
    }
  }
  edgeMesh.count = lIdx;
  edgeMesh.instanceMatrix.needsUpdate = true;
  group.add(edgeMesh);

  for (const tz of [-742, 712]) {
    for (let x = -24; x <= 24; x += 8) {
      const st = new THREE.Mesh(lightGeo, strobeMat);
      st.position.set(x, y + 0.45, tz);
      group.add(st);
    }
  }

  // 2. 4 Detailed Quonset Hangars with Ribs & Checkerboard Roof Bands
  const hangarMat = createToyMaterial({ color: 0xcfd7e0, roughness: 0.48 });
  const hangarRoofMat = createToyMaterial({ color: 0xd9483b, roughness: 0.46 });
  const hangarRibMat = createToyMaterial({ color: 0x62707f, roughness: 0.52 });
  const hangarDoorMat = createToyMaterial({ color: 0x262c34, roughness: 0.72 });

  for (let i = 0; i < 4; i++) {
    const hz = -165 + i * 108;
    const hx = 216;
    const hGroup = new THREE.Group();
    hGroup.position.set(hx, y, hz);

    const arch = new THREE.Mesh(
      new THREE.CylinderGeometry(18, 18, 38, 18, 1, false, 0, Math.PI),
      i % 2 === 1 ? hangarRoofMat : hangarMat,
    );
    arch.rotation.z = Math.PI / 2;
    arch.rotation.y = Math.PI / 2;
    arch.scale.set(1, 1, 0.80);
    arch.castShadow = true;
    arch.receiveShadow = true;
    hGroup.add(arch);

    // Structural external arch ribs
    for (const rx of [-14, -5, 5, 14]) {
      const rib = new THREE.Mesh(
        new THREE.TorusGeometry(18.1, 0.45, 6, 16, Math.PI),
        hangarRibMat,
      );
      rib.position.set(rx, 0, 0);
      rib.rotation.y = Math.PI / 2;
      rib.scale.set(1, 0.80, 1);
      hGroup.add(rib);
    }

    const door = new THREE.Mesh(new THREE.BoxGeometry(1.8, 11.2, 26), hangarDoorMat);
    door.position.set(-18.8, 5.6, 0);
    hGroup.add(door);

    group.add(hGroup);
    colliders.addBox({
      id: `hangar_${i}`,
      minX: hx - 20,
      maxX: hx + 20,
      minY: y,
      maxY: y + 15.0,
      minZ: hz - 19,
      maxZ: hz + 19,
      kind: 'building',
    });
  }

  // 3. Cute Control Tower with Rotating Radar Dish
  const towerX = 160;
  const towerZ = -275;
  const towerMat = createToyMaterial({ color: 0xf4efe3, roughness: 0.55 });
  const towerGlassMat = createToyMaterial({
    color: 0x72d8ff,
    emissive: 0xffd07a,
    emissiveIntensity: 0.1,
    roughness: 0.15,
  });
  const towerBase = new THREE.Mesh(new THREE.CylinderGeometry(6.4, 8.2, 23, 12), towerMat);
  towerBase.position.set(towerX, y + 11.5, towerZ);
  towerBase.castShadow = true;
  towerBase.receiveShadow = true;
  group.add(towerBase);

  const towerCab = new THREE.Mesh(new THREE.CylinderGeometry(9.2, 7.4, 6.4, 10), towerGlassMat);
  towerCab.position.set(towerX, y + 25.5, towerZ);
  towerCab.castShadow = true;
  group.add(towerCab);

  const towerCap = new THREE.Mesh(new THREE.ConeGeometry(10.4, 3.8, 10), hangarRoofMat);
  towerCap.position.set(towerX, y + 30.2, towerZ);
  towerCap.castShadow = true;
  group.add(towerCap);

  const radarGroup = new THREE.Group();
  radarGroup.position.set(towerX, y + 33.5, towerZ);
  const dish = new THREE.Mesh(new THREE.BoxGeometry(7.2, 1.8, 0.8), createToyMaterial({ color: 0xe6392e }));
  radarGroup.add(dish);
  group.add(radarGroup);

  colliders.addBox({
    id: 'control_tower',
    minX: towerX - 9.5,
    maxX: towerX + 9.5,
    minY: y,
    maxY: y + 34,
    minZ: towerZ - 9.5,
    maxZ: towerZ + 9.5,
    kind: 'building',
  });

  // 4. Airfield Fuel Depot Tanks & Wooden Briefing Barracks (Zero-Skew Gable Roof!)
  const tankMat = createToyMaterial({ color: 0xf4f2ec, roughness: 0.44 });
  const tankStripeMat = createToyMaterial({ color: 0xd93829, roughness: 0.48 });
  const cradleMat = createToyMaterial({ color: 0x626b75, roughness: 0.8 });
  for (let f = 0; f < 3; f++) {
    const fz = 245 + f * 12;
    const fx = 178;
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.4, 15, 14), f === 1 ? tankStripeMat : tankMat);
    cyl.rotation.z = Math.PI / 2;
    cyl.position.set(fx, y + 4.2, fz);
    cyl.castShadow = true;
    group.add(cyl);

    const cr = new THREE.Mesh(new THREE.BoxGeometry(11, 2.2, 5.2), cradleMat);
    cr.position.set(fx, y + 1.1, fz);
    group.add(cr);
  }
  colliders.addBox({
    id: 'fuel_depot',
    minX: 169,
    maxX: 187,
    minY: y,
    maxY: y + 8.0,
    minZ: 240,
    maxZ: 274,
    kind: 'building',
  });

  const barracksWinMat = createToyMaterial({
    color: 0xffe49e,
    emissive: 0xffb347,
    emissiveIntensity: 0.05,
    roughness: 0.25,
  });
  const barracks = buildToyHouse(14, 7.5, 22, 0xe8dfc8, 0x3b6e52, barracksWinMat, false, true);
  barracks.position.set(162, y, 305);
  group.add(barracks);
  colliders.addBox({
    id: 'airfield_barracks',
    minX: 162 - 7.5,
    maxX: 162 + 7.5,
    minY: y,
    maxY: y + 13.5,
    minZ: 305 - 11.5,
    maxZ: 305 + 11.5,
    kind: 'building',
  });

  // 5. Animated Red-and-White Windsock Pole near runway
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 10, 8), createToyMaterial({ color: 0xe6eaef }));
  pole.position.set(-40, y + 5, 480);
  group.add(pole);

  const sockGroup = new THREE.Group();
  sockGroup.position.set(-40, y + 9.6, 480);
  for (let s = 0; s < 4; s++) {
    const seg = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55 - s * 0.08, 0.63 - s * 0.08, 0.95, 10),
      createToyMaterial({ color: s % 2 === 0 ? 0xe6392e : 0xfafafa }),
    );
    seg.rotation.z = Math.PI / 2;
    seg.position.x = 0.6 + s * 0.92;
    sockGroup.add(seg);
  }
  group.add(sockGroup);

  // 6. Cute Fuel Trucks & Ammo Crates parked near apron
  const truckMat = createToyMaterial({ color: 0xf2a922 });
  const crateMat = createToyMaterial({ color: 0x5f7444, roughness: 0.78 });
  for (let t = 0; t < 3; t++) {
    const tz = -110 + t * 88;
    const tr = new THREE.Group();
    tr.position.set(86, y, tz);
    const body = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.2, 7.6), truckMat);
    body.position.y = 1.4;
    body.castShadow = true;
    tr.add(body);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.0, 2.6), createToyMaterial({ color: 0xd93829 }));
    cab.position.set(0, 1.3, -4.4);
    cab.castShadow = true;
    tr.add(cab);
    group.add(tr);

    colliders.addBox({
      id: `fuel_truck_${t}`,
      minX: 86 - 2.3,
      maxX: 86 + 2.3,
      minY: y,
      maxY: y + 2.8,
      minZ: tz - 5.8,
      maxZ: tz + 4.0,
      kind: 'building',
    });

    // Ammo & equipment crates beside each parking bay
    const crate = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.6, 2.4), crateMat);
    crate.position.set(95, y + 0.8, tz + 6);
    crate.castShadow = true;
    group.add(crate);
  }

  scene.add(group);

  let elapsed = 0;
  return {
    update(dt: number, nightFactor: number) {
      elapsed += dt;
      radarGroup.rotation.y += dt * 1.6;
      sockGroup.rotation.y = Math.sin(elapsed * 2.4) * 0.16 + 0.35;
      sockGroup.rotation.z = Math.sin(elapsed * 4.2) * 0.06;

      edgeLightMat.emissiveIntensity = 0.25 + nightFactor * 2.6;
      strobeMat.emissiveIntensity = 0.35 + (Math.sin(elapsed * 6.0) > 0.2 ? 1.8 : 0.2) * (0.4 + nightFactor);
      towerGlassMat.emissiveIntensity = 0.08 + nightFactor * 1.4;
      barracksWinMat.emissiveIntensity = 0.04 + nightFactor * 1.45;
    },
  };
}
