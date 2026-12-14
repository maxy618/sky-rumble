import * as THREE from 'three';
import { createToyMaterial } from '../render/toonPbrMaterial';
import { ColliderWorld } from './colliderWorld';
import { RUNWAY_BOUNDS } from './islandTerrain';

export interface AirfieldRuntime {
  update: (dt: number, nightFactor: number) => void;
}

export function buildAirfield(scene: THREE.Scene, colliders: ColliderWorld): AirfieldRuntime {
  const group = new THREE.Group();
  const y = RUNWAY_BOUNDS.elevation + 0.05;

  // Concrete Runway Strip (860m x 46m)
  const rwyMat = createToyMaterial({ color: 0x3b424d, roughness: 0.85, rimStrength: 0.05 });
  const rwyGeo = new THREE.BoxGeometry(46, 0.25, 860);
  const rwy = new THREE.Mesh(rwyGeo, rwyMat);
  rwy.position.set(0, y, -15);
  rwy.receiveShadow = true;
  group.add(rwy);

  // Apron & Taxiways on East side
  const apronMat = createToyMaterial({ color: 0x4c5460, roughness: 0.86, rimStrength: 0.05 });
  const apron = new THREE.Mesh(new THREE.BoxGeometry(115, 0.22, 340), apronMat);
  apron.position.set(95, y - 0.01, 40);
  apron.receiveShadow = true;
  group.add(apron);

  // Runway markings (centerline dashes + threshold piano keys)
  const paintMat = new THREE.MeshStandardMaterial({ color: 0xf4f5f7, roughness: 0.6 });
  const dashGeo = new THREE.BoxGeometry(1.6, 0.04, 18);
  for (let z = -390; z <= 370; z += 38) {
    const dash = new THREE.Mesh(dashGeo, paintMat);
    dash.position.set(0, y + 0.14, z);
    dash.receiveShadow = true;
    group.add(dash);
  }
  for (const tz of [-425, 395]) {
    for (let x = -18; x <= 18; x += 6) {
      const key = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.04, 24), paintMat);
      key.position.set(x, y + 0.14, tz);
      group.add(key);
    }
  }

  // Runway Edge Lights (glow brightly at Sunset / Dusk!)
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

  const edgeMesh = new THREE.InstancedMesh(lightGeo, edgeLightMat, 48);
  const dummy = new THREE.Object3D();
  let lIdx = 0;
  for (let z = -430; z <= 400; z += 36) {
    for (const side of [-24.5, 24.5]) {
      if (lIdx < 48) {
        dummy.position.set(side, y + 0.45, z);
        dummy.updateMatrix();
        edgeMesh.setMatrixAt(lIdx++, dummy.matrix);
      }
    }
  }
  edgeMesh.instanceMatrix.needsUpdate = true;
  group.add(edgeMesh);

  for (const tz of [-446, 416]) {
    for (let x = -20; x <= 20; x += 8) {
      const st = new THREE.Mesh(lightGeo, strobeMat);
      st.position.set(x, y + 0.45, tz);
      group.add(st);
    }
  }

  // Chunky Toy Quonset Hangars (3 along east apron)
  const hangarMat = createToyMaterial({ color: 0xcfd7e0, roughness: 0.5 });
  const hangarRoofMat = createToyMaterial({ color: 0xd9483b, roughness: 0.48 });
  const hangarDoorMat = createToyMaterial({ color: 0x2a313a, roughness: 0.7 });

  for (let i = 0; i < 3; i++) {
    const hz = -80 + i * 85;
    const hx = 165;
    const hGroup = new THREE.Group();
    hGroup.position.set(hx, y, hz);

    const arch = new THREE.Mesh(
      new THREE.CylinderGeometry(18, 18, 36, 16, 1, false, 0, Math.PI),
      i === 1 ? hangarRoofMat : hangarMat,
    );
    arch.rotation.z = Math.PI / 2;
    arch.rotation.y = Math.PI / 2;
    arch.scale.set(1, 1, 0.78);
    arch.castShadow = true;
    arch.receiveShadow = true;
    hGroup.add(arch);

    const door = new THREE.Mesh(new THREE.BoxGeometry(1.5, 11, 24), hangarDoorMat);
    door.position.set(-18, 5.5, 0);
    hGroup.add(door);

    group.add(hGroup);
    colliders.addBox({
      id: `hangar_${i}`,
      minX: hx - 19,
      maxX: hx + 19,
      minY: y,
      maxY: y + 14.5,
      minZ: hz - 18,
      maxZ: hz + 18,
      kind: 'building',
    });
  }

  // Cute Control Tower with Rotating Radar Dish
  const towerX = 128;
  const towerZ = -185;
  const towerMat = createToyMaterial({ color: 0xf4efe3, roughness: 0.55 });
  const towerGlassMat = createToyMaterial({ color: 0x72d8ff, emissive: 0xffd07a, emissiveIntensity: 0.1, roughness: 0.15 });
  const towerBase = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 8.0, 22, 12), towerMat);
  towerBase.position.set(towerX, y + 11, towerZ);
  towerBase.castShadow = true;
  towerBase.receiveShadow = true;
  group.add(towerBase);

  const towerCab = new THREE.Mesh(new THREE.CylinderGeometry(9.0, 7.2, 6.2, 10), towerGlassMat);
  towerCab.position.set(towerX, y + 24.5, towerZ);
  towerCab.castShadow = true;
  group.add(towerCab);

  const towerCap = new THREE.Mesh(new THREE.ConeGeometry(10.2, 3.8, 10), hangarRoofMat);
  towerCap.position.set(towerX, y + 29.2, towerZ);
  towerCap.castShadow = true;
  group.add(towerCap);

  const radarGroup = new THREE.Group();
  radarGroup.position.set(towerX, y + 32.5, towerZ);
  const dish = new THREE.Mesh(new THREE.BoxGeometry(5.5, 1.4, 0.5), createToyMaterial({ color: 0xe6edf5 }));
  radarGroup.add(dish);
  group.add(radarGroup);

  colliders.addBox({
    id: 'control_tower',
    minX: towerX - 9,
    maxX: towerX + 9,
    minY: y,
    maxY: y + 32,
    minZ: towerZ - 9,
    maxZ: towerZ + 9,
    kind: 'building',
  });

  // Animated Red-and-White Windsock Pole near runway
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 10, 8), createToyMaterial({ color: 0xe6edf5 }));
  pole.position.set(-34, y + 5, 220);
  pole.castShadow = true;
  group.add(pole);

  const sockGroup = new THREE.Group();
  sockGroup.position.set(-34, y + 9.6, 220);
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

  // Cute Fuel Trucks parked near apron
  const truckMat = createToyMaterial({ color: 0xf2a922 });
  for (let t = 0; t < 2; t++) {
    const tr = new THREE.Group();
    tr.position.set(68, y, -40 + t * 55);
    const body = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.2, 7.6), truckMat);
    body.position.y = 1.4;
    body.castShadow = true;
    tr.add(body);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.0, 2.6), createToyMaterial({ color: 0xd93829 }));
    cab.position.set(0, 1.3, -4.4);
    cab.castShadow = true;
    tr.add(cab);
    group.add(tr);

    const tz = -40 + t * 55;
    colliders.addBox({
      id: `fuel_truck_${t}`,
      minX: 68 - 2.3,
      maxX: 68 + 2.3,
      minY: y,
      maxY: y + 2.8,
      minZ: tz - 5.8,
      maxZ: tz + 4.0,
      kind: 'building',
    });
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
    },
  };
}
