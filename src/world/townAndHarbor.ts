import * as THREE from 'three';
import { createToyMaterial } from '../render/toonPbrMaterial';
import { ColliderWorld } from './colliderWorld';
import { getVisualTerrainHeight } from './islandTerrain';

export interface TownAndHarborRuntime {
  update: (dt: number, nightFactor: number) => void;
}

export function buildTownAndHarbor(scene: THREE.Scene, colliders: ColliderWorld): TownAndHarborRuntime {
  const group = new THREE.Group();

  // 1. Coastal Toy Town (~84 chunky pastel houses with dusk-glowing windows!)
  const wallPalette = [0xf7e7ce, 0xffe4d6, 0xd8f0ff, 0xe4f5d4, 0xfff3b8];
  const roofPalette = [0xd9483b, 0x2d7bd6, 0xe59a24, 0x26a69a, 0xc75248];

  const houseCount = 84;
  const wallGeo = new THREE.BoxGeometry(1, 1, 1);
  const roofGeo = new THREE.ConeGeometry(0.82, 0.7, 4);
  roofGeo.rotateY(Math.PI / 4);
  const winGeo = new THREE.BoxGeometry(1.03, 0.26, 1.03);

  const wallMat = createToyMaterial({ roughness: 0.65 });
  const roofMat = createToyMaterial({ roughness: 0.48 });
  const winMat = new THREE.MeshStandardMaterial({
    color: 0x2d3b4e,
    emissive: 0xffc668,
    emissiveIntensity: 0.05,
    roughness: 0.3,
  });

  const walls = new THREE.InstancedMesh(wallGeo, wallMat, houseCount);
  const roofs = new THREE.InstancedMesh(roofGeo, roofMat, houseCount);
  const windows = new THREE.InstancedMesh(winGeo, winMat, houseCount);
  walls.castShadow = true;
  walls.receiveShadow = true;
  roofs.castShadow = true;

  const dummy = new THREE.Object3D();
  const c = new THREE.Color();
  let idx = 0;

  for (let gx = 0; gx < 12 && idx < houseCount; gx++) {
    for (let gz = 0; gz < 7 && idx < houseCount; gz++) {
      // Leave central plaza road clear
      if (gx === 5 && gz >= 2 && gz <= 4) continue;
      const hx = -720 + gx * 36 + Math.sin(gx * 3.1 + gz) * 5;
      const hz = -660 + gz * 44 + Math.cos(gz * 2.7 + gx) * 5;
      const hy = getVisualTerrainHeight(hx, hz);
      if (hy < 6) continue;

      const w = 13 + ((gx * 7 + gz * 13) % 7);
      const d = 12 + ((gx * 11 + gz * 5) % 6);
      const h = 10 + ((gx * 3 + gz * 9) % 14);
      const rotY = ((gx + gz) % 4) * (Math.PI / 2) * 0.2;

      dummy.position.set(hx, hy + (h - 2.5) * 0.5, hz);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(w, h + 2.5, d);
      dummy.updateMatrix();
      walls.setMatrixAt(idx, dummy.matrix);
      walls.setColorAt(idx, c.setHex(wallPalette[(gx + gz) % wallPalette.length]));

      dummy.position.set(hx, hy + h + 3.2, hz);
      dummy.scale.set(w * 1.12, 9.5, d * 1.12);
      dummy.updateMatrix();
      roofs.setMatrixAt(idx, dummy.matrix);
      roofs.setColorAt(idx, c.setHex(roofPalette[(gx * 2 + gz) % roofPalette.length]));

      dummy.position.set(hx, hy + h * 0.58, hz);
      dummy.scale.set(w, h * 0.7, d);
      dummy.updateMatrix();
      windows.setMatrixAt(idx, dummy.matrix);

      colliders.addBox({
        id: `house_${idx}`,
        minX: hx - w * 0.5,
        maxX: hx + w * 0.5,
        minY: hy,
        maxY: hy + h + 6,
        minZ: hz - d * 0.5,
        maxZ: hz + d * 0.5,
        kind: 'building',
      });
      idx++;
    }
  }
  walls.count = idx;
  roofs.count = idx;
  windows.count = idx;
  walls.instanceMatrix.needsUpdate = true;
  roofs.instanceMatrix.needsUpdate = true;
  windows.instanceMatrix.needsUpdate = true;
  if (walls.instanceColor) walls.instanceColor.needsUpdate = true;
  if (roofs.instanceColor) roofs.instanceColor.needsUpdate = true;
  group.add(walls, roofs, windows);

  // Town Clock Tower landmark
  const ctX = -525;
  const ctZ = -480;
  const ctY = getVisualTerrainHeight(ctX, ctZ);
  const ctBody = new THREE.Mesh(new THREE.BoxGeometry(14, 44, 14), createToyMaterial({ color: 0xf7e7ce }));
  ctBody.position.set(ctX, ctY + 20, ctZ);
  ctBody.castShadow = true;
  group.add(ctBody);
  const ctSpire = new THREE.Mesh(new THREE.ConeGeometry(11, 18, 4), createToyMaterial({ color: 0x2d7bd6 }));
  ctSpire.rotation.y = Math.PI / 4;
  ctSpire.position.set(ctX, ctY + 51, ctZ);
  ctSpire.castShadow = true;
  group.add(ctSpire);
  colliders.addBox({
    id: 'clock_tower',
    minX: ctX - 7.5,
    maxX: ctX + 7.5,
    minY: ctY,
    maxY: ctY + 58,
    minZ: ctZ - 7.5,
    maxZ: ctZ + 7.5,
    kind: 'building',
  });

  // 2. Harbor Piers, Colorful Shipping Containers & Harbor Cranes
  const pierMat = createToyMaterial({ color: 0x8f6b4a, roughness: 0.75 });
  for (let p = 0; p < 3; p++) {
    const px = -240 + p * 75;
    const pz = -685;
    const pier = new THREE.Mesh(new THREE.BoxGeometry(24, 3.2, 95), pierMat);
    pier.position.set(px, 1.8, pz);
    pier.castShadow = true;
    pier.receiveShadow = true;
    group.add(pier);
  }
  const contColors = [0xd93829, 0x2b7de9, 0xf2a922, 0x1ca898];
  for (let k = 0; k < 8; k++) {
    const cx = -250 + (k % 4) * 45;
    const cz = -640 - Math.floor(k / 4) * 28;
    const cont = new THREE.Mesh(
      new THREE.BoxGeometry(14, 7, 7),
      createToyMaterial({ color: contColors[k % contColors.length] }),
    );
    cont.position.set(cx, 6.8, cz);
    cont.castShadow = true;
    group.add(cont);
    colliders.addBox({
      id: `harbor_container_${k}`,
      minX: cx - 7.0,
      maxX: cx + 7.0,
      minY: 3.3,
      maxY: 10.3,
      minZ: cz - 3.5,
      maxZ: cz + 3.5,
      kind: 'building',
    });
  }

  // Harbor Crane
  const craneMat = createToyMaterial({ color: 0xf4b41a });
  const craneTower = new THREE.Mesh(new THREE.BoxGeometry(5, 36, 5), craneMat);
  craneTower.position.set(-165, 19, -690);
  craneTower.castShadow = true;
  group.add(craneTower);
  const craneArm = new THREE.Mesh(new THREE.BoxGeometry(36, 3.5, 4), craneMat);
  craneArm.position.set(-152, 36, -690);
  craneArm.castShadow = true;
  group.add(craneArm);
  colliders.addBox({
    id: 'harbor_crane_tower',
    minX: -168,
    maxX: -162,
    minY: 1,
    maxY: 37,
    minZ: -693,
    maxZ: -687,
    kind: 'building',
  });
  colliders.addBox({
    id: 'harbor_crane_arm',
    minX: -170,
    maxX: -134,
    minY: 34,
    maxY: 38.5,
    minZ: -692.5,
    maxZ: -687.5,
    kind: 'building',
  });

  // 3. Red-and-White Striped Lighthouse with Rotating Volumetric Beam!
  const lhX = 460;
  const lhZ = -1020;
  const lhY = getVisualTerrainHeight(lhX, lhZ);
  for (let s = 0; s < 5; s++) {
    const stripe = new THREE.Mesh(
      new THREE.CylinderGeometry(6.8 - s * 0.65, 7.45 - s * 0.65, 10, 14),
      createToyMaterial({ color: s % 2 === 0 ? 0xe6392e : 0xfbf8f1 }),
    );
    stripe.position.set(lhX, lhY + 5 + s * 10, lhZ);
    stripe.castShadow = true;
    group.add(stripe);
  }
  const lampBulb = new THREE.Mesh(
    new THREE.CylinderGeometry(4.0, 4.0, 6, 12),
    new THREE.MeshBasicMaterial({ color: 0xffe89e, toneMapped: false }),
  );
  lampBulb.position.set(lhX, lhY + 53, lhZ);
  group.add(lampBulb);
  const lhRoof = new THREE.Mesh(new THREE.ConeGeometry(5.5, 7, 12), createToyMaterial({ color: 0xd93829 }));
  lhRoof.position.set(lhX, lhY + 59.5, lhZ);
  group.add(lhRoof);

  const beamPivot = new THREE.Group();
  beamPivot.position.set(lhX, lhY + 53, lhZ);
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
        // vUv.y = 1.0 at cone tip (lighthouse lantern), 0.0 at far end
        float along = pow(clamp(vUv.y, 0.0, 1.0), 1.6);
        gl_FragColor = vec4(uColor, along * uOpacity);
      }
    `,
  });
  const beamCone = new THREE.Mesh(new THREE.ConeGeometry(42, 320, 18, 1, true), beamMat);
  beamCone.rotation.z = Math.PI / 2 + 0.06;
  beamCone.position.set(160, -9, 0);
  beamPivot.add(beamCone);
  group.add(beamPivot);

  colliders.addBox({
    id: 'lighthouse',
    minX: lhX - 7.5,
    maxX: lhX + 7.5,
    minY: lhY,
    maxY: lhY + 62,
    minZ: lhZ - 7.5,
    maxZ: lhZ + 7.5,
    kind: 'building',
  });

  // 4. Two Flyable Arch Bridges (with real deck & pillar colliders + wide air gap underneath!)
  const buildBridge = (id: string, cx: number, cz: number, length: number, deckY: number, rotY: number) => {
    const bGroup = new THREE.Group();
    bGroup.position.set(cx, 0, cz);
    bGroup.rotation.y = rotY;

    const stoneMat = createToyMaterial({ color: 0xd8cfc2, roughness: 0.65 });
    const steelMat = createToyMaterial({ color: 0xd9483b, roughness: 0.42 });

    const deck = new THREE.Mesh(new THREE.BoxGeometry(length, 4.5, 22), stoneMat);
    deck.position.y = deckY;
    deck.castShadow = true;
    deck.receiveShadow = true;
    bGroup.add(deck);

    // Tall arch towers so it's thrilling to fly under AND over!
    for (const px of [-length * 0.36, length * 0.36]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(16, deckY + 34, 24), stoneMat);
      pillar.position.set(px, (deckY + 34) * 0.5 - 4, 0);
      pillar.castShadow = true;
      bGroup.add(pillar);
    }

    const archSpan = new THREE.Mesh(new THREE.TorusGeometry(length * 0.36, 3.2, 8, 22, Math.PI), steelMat);
    archSpan.position.set(0, deckY + 2, 0);
    archSpan.castShadow = true;
    bGroup.add(archSpan);

    group.add(bGroup);

    // Register world-aligned colliders (bridge 1 has rotY=0 along X, bridge 2 has rotY=0 along X across Z-channel!)
    colliders.addBox({
      id: `${id}_deck`,
      minX: cx - length * 0.5,
      maxX: cx + length * 0.5,
      minY: deckY - 2.5,
      maxY: deckY + 3.0,
      minZ: cz - 11,
      maxZ: cz + 11,
      kind: 'bridge',
    });
    for (const px of [-length * 0.36, length * 0.36]) {
      colliders.addBox({
        id: `${id}_pillar_${px}`,
        minX: cx + px - 8,
        maxX: cx + px + 8,
        minY: 0,
        maxY: deckY + 32,
        minZ: cz - 12,
        maxZ: cz + 12,
        kind: 'bridge',
      });
    }
  };

  // Bridge 1: Across Harbor Channel (span along Z -> wait: harbor channel runs East-West at z = -780, so crossing North-South means bridge length runs along Z! Let's orient along X across Z-channel or rotate cleanly!)
  // Wait: simpler & exact collider match: place Bridge 1 across the Harbor narrows at x = 140, z = -780 rotated 0? No, harbor bay narrows at x ≈ 40..160; wait — our canyon channel at x=760 runs North-South (so crossing it along X has rotY = 0!).
  // For Harbor Channel (runs East-West at z=-780), let's place Bridge 1 across the western narrows (x = -190, z = -780) oriented along Z with matching Z-aligned colliders!
  const b1Group = new THREE.Group();
  const b1X = -190;
  const b1Z = -780;
  const b1Len = 320;
  const b1Y = 38;
  const stoneMat = createToyMaterial({ color: 0xd8cfc2, roughness: 0.65 });
  const blueSteelMat = createToyMaterial({ color: 0x2b7de9, roughness: 0.42 });
  const b1Deck = new THREE.Mesh(new THREE.BoxGeometry(22, 4.5, b1Len), stoneMat);
  b1Deck.position.set(b1X, b1Y, b1Z);
  b1Deck.castShadow = true;
  b1Group.add(b1Deck);
  for (const pz of [-b1Len * 0.36, b1Len * 0.36]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(24, b1Y + 32, 16), stoneMat);
    p.position.set(b1X, (b1Y + 32) * 0.5 - 4, b1Z + pz);
    p.castShadow = true;
    b1Group.add(p);
    colliders.addBox({
      id: `bridge1_pillar_${pz}`,
      minX: b1X - 12,
      maxX: b1X + 12,
      minY: 0,
      maxY: b1Y + 30,
      minZ: b1Z + pz - 8,
      maxZ: b1Z + pz + 8,
      kind: 'bridge',
    });
  }
  const b1Arch = new THREE.Mesh(new THREE.TorusGeometry(b1Len * 0.36, 3.2, 8, 22, Math.PI), blueSteelMat);
  b1Arch.rotation.y = Math.PI / 2;
  b1Arch.position.set(b1X, b1Y + 2, b1Z);
  b1Group.add(b1Arch);
  group.add(b1Group);
  colliders.addBox({
    id: 'bridge1_deck',
    minX: b1X - 11,
    maxX: b1X + 11,
    minY: b1Y - 2.5,
    maxY: b1Y + 3.0,
    minZ: b1Z - b1Len * 0.5,
    maxZ: b1Z + b1Len * 0.5,
    kind: 'bridge',
  });

  // Bridge 2: Across Scenic Canyon at x = 760, z = -120 (oriented along X, rotY = 0!)
  buildBridge('bridge2', 760, -120, 260, 44, 0);

  // 5. Spinning Hilltop Windmills on western hills
  const windmillBlades: THREE.Group[] = [];
  const wmCoords = [
    [-680, 420],
    [-790, 510],
    [-590, 560],
  ];
  wmCoords.forEach(([wx, wz], wmIdx) => {
    const wy = getVisualTerrainHeight(wx, wz);
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 5.4, 29, 10), createToyMaterial({ color: 0xf9f6ee }));
    tower.position.set(wx, wy + 11.5, wz);
    tower.castShadow = true;
    group.add(tower);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(4.4, 6, 10), createToyMaterial({ color: 0xd9483b }));
    roof.position.set(wx, wy + 28, wz);
    group.add(roof);

    const blades = new THREE.Group();
    blades.position.set(wx, wy + 24, wz - 4.0);
    for (let b = 0; b < 4; b++) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(2.2, 13, 0.45), createToyMaterial({ color: 0xf4e3c1 }));
      const ang = (b * Math.PI) / 2;
      arm.position.set(Math.cos(ang) * 6.5, Math.sin(ang) * 6.5, 0);
      arm.rotation.z = ang + Math.PI / 2;
      blades.add(arm);
    }
    group.add(blades);
    windmillBlades.push(blades);

    colliders.addBox({
      id: `windmill_${wmIdx}`,
      minX: wx - 5.5,
      maxX: wx + 5.5,
      minY: wy - 2.0,
      maxY: wy + 31.0,
      minZ: wz - 5.5,
      maxZ: wz + 5.5,
      kind: 'building',
    });
  });

  scene.add(group);

  return {
    update(dt: number, nightFactor: number) {
      beamPivot.rotation.y += dt * 0.85;
      beamMat.uniforms.uOpacity.value = 0.10 + nightFactor * 0.36;
      winMat.emissiveIntensity = 0.04 + nightFactor * 1.45;
      for (const bl of windmillBlades) {
        bl.rotation.z += dt * 1.1;
      }
    },
  };
}
