import * as THREE from 'three';
import { createToyMaterial } from '../render/toonPbrMaterial';
import { ColliderWorld } from './colliderWorld';
import { getTerrainHeight } from './islandTerrain';

export interface LivingPropsRuntime {
  update: (dt: number) => void;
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

  // 1. ~440 Instanced Chunky Toy Trees clustered naturally on hills & parks
  const maxTrees = 440;
  const trunkGeo = new THREE.CylinderGeometry(0.9, 1.3, 4.5, 6);
  const crownGeo = new THREE.IcosahedronGeometry(3.4, 1);
  const trunkMat = createToyMaterial({ color: 0x734a2d, roughness: 0.8 });
  const crownMat = createToyMaterial({ color: 0xffffff, roughness: 0.68 });

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, maxTrees);
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, maxTrees);
  trunks.castShadow = true;
  crowns.castShadow = true;
  crowns.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const c = new THREE.Color();
  const leafPalette = [0x389e47, 0x4db848, 0x2f8543, 0x67bf45];
  let treeIdx = 0;

  for (let i = 0; i < 1400 && treeIdx < maxTrees; i++) {
    // Deterministic pseudo-random scatter
    const rx = Math.sin(i * 19.31 + 1.2) * 1350;
    const rz = Math.cos(i * 31.73 + 4.7) * 1350;
    // Keep strictly clear of runway/apron and town plaza
    if (Math.abs(rx - 65) < 210 && Math.abs(rz + 20) < 560) continue;
    if (Math.abs(rx + 520) < 250 && Math.abs(rz + 470) < 240) continue;

    const ty = getTerrainHeight(rx, rz);
    if (ty < 4.5 || ty > 88) continue;

    const sc = 0.85 + ((i * 7) % 10) * 0.08;
    dummy.position.set(rx, ty + 2.1 * sc, rz);
    dummy.rotation.set(0, i * 0.7, 0);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    trunks.setMatrixAt(treeIdx, dummy.matrix);

    dummy.position.set(rx, ty + 5.8 * sc, rz);
    dummy.scale.set(sc * 1.05, sc * 1.25, sc * 1.05);
    dummy.updateMatrix();
    crowns.setMatrixAt(treeIdx, dummy.matrix);
    crowns.setColorAt(treeIdx, c.setHex(leafPalette[treeIdx % leafPalette.length]));
    treeIdx++;
  }
  trunks.count = treeIdx;
  crowns.count = treeIdx;
  trunks.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
  group.add(trunks, crowns);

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
    update(dt: number) {
      t += dt;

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
