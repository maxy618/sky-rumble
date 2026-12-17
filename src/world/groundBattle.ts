import * as THREE from 'three';
import {
  BASE_DURABILITY_TNT,
  BombSpec,
  SCORE_AA_KILL,
  SCORE_BASE_KILL,
  SCORE_INFANTRY_KILL,
} from '../data/bombs';
import { Vec3 } from '../physics/math';
import { BombImpact } from '../physics/bombs';
import { getVisualTerrainHeight, MILITARY_BASE_SITES } from './islandTerrain';

export type GroundKind = 'infantry' | 'aa' | 'base';

export interface GroundTarget {
  id: string;
  kind: GroundKind;
  team: 'blue' | 'red';
  pos: Vec3;
  hp: number;
  maxHp: number;
  destroyed: boolean;
  baseIndex: number;
  /** AA only: current burst cooldown. */
  fireTimer: number;
  muzzle: THREE.Object3D | null;
  muzzleTimer: number;
}

export interface GroundBase {
  id: string;
  name: string;
  team: 'blue' | 'red';
  pos: Vec3;
  radiusM: number;
  durabilityTnt: number;
  maxDurabilityTnt: number;
  awardedScore: number;
  destroyed: boolean;
  structures: THREE.Object3D[];
  group: THREE.Group;
}

export interface BombResult {
  team: 'blue' | 'red';
  score: number;
  infantryKills: number;
  aaKills: number;
  baseDamageTnt: number;
  baseName: string | null;
  baseDestroyed: boolean;
  killedIds: string[];
}

export interface FlakBurst {
  pos: Vec3;
  team: 'blue' | 'red';
}

export interface GroundShotHit {
  targetId: string;
  pos: Vec3;
  damage: number;
}

export interface GroundMarker {
  id: string;
  kind: GroundKind;
  team: 'blue' | 'red';
  label: string;
  pos: Vec3;
  hpFrac: number;
  dist: number;
}

interface AircraftSample {
  id: string;
  team: 'blue' | 'red';
  pos: Vec3;
  vel: Vec3;
  speedKmh: number;
}

const FRONT_SPAN = 2900;
const TRENCH_SEGMENTS = 30;

/** Wavy four-kilometre front line through the middle of the theatre. */
export function frontLineZ(x: number): number {
  return -160 + 210 * Math.sin(x / 1350) + 80 * Math.sin(x / 470 + 1.7);
}

function groundY(x: number, z: number): number {
  return Math.max(0.4, getVisualTerrainHeight(x, z));
}

function makeMat(color: number, roughness = 0.82, vertexColors = false): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.03, vertexColors });
}

function mergeInto(
  parts: THREE.BufferGeometry[],
  mat: THREE.Material,
  name: string,
  castShadow = true,
): THREE.Mesh | null {
  if (parts.length === 0) return null;
  const nonIndexed = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  let total = 0;
  for (const g of nonIndexed) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const nrm = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  let offset = 0;
  for (const g of nonIndexed) {
    if (!g.attributes.normal) g.computeVertexNormals();
    pos.set(g.attributes.position.array as Float32Array, offset * 3);
    nrm.set(g.attributes.normal.array as Float32Array, offset * 3);
    const c = g.attributes.color as THREE.BufferAttribute | undefined;
    if (c) col.set(c.array as Float32Array, offset * 3);
    else col.fill(1, offset * 3, (offset + g.attributes.position.count) * 3);
    offset += g.attributes.position.count;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  for (const g of parts) g.dispose();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  return mesh;
}

function paintGeo(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color(hex);
  for (let i = 0; i < pos.count; i++) {
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

function boxGeo(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  color: number,
  rotY = 0,
  rotZ = 0,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rotZ) g.rotateZ(rotZ);
  if (rotY) g.rotateY(rotY);
  g.translate(x, y, z);
  return paintGeo(g, color);
}

function cylGeo(
  rTop: number,
  rBottom: number,
  h: number,
  x: number,
  y: number,
  z: number,
  color: number,
  rotX = 0,
  rotZ = 0,
  segs = 8,
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBottom, h, segs);
  if (rotX) g.rotateX(rotX);
  if (rotZ) g.rotateZ(rotZ);
  g.translate(x, y, z);
  return paintGeo(g, color);
}

function sphereGeo(r: number, x: number, y: number, z: number, color: number, sy = 1): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(r, 10, 6);
  if (sy !== 1) g.scale(1, sy, 1);
  g.translate(x, y, z);
  return paintGeo(g, color);
}

/** One generic Rank I infantryman: helmet, greatcoat, rifle. */
function buildSoldierGeometry(coatHex: number, helmetHex: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    boxGeo(0.46, 0.62, 0.3, 0, 0.62, 0, coatHex),
    boxGeo(0.2, 0.5, 0.24, -0.12, 0.26, 0, 0x4a4438),
    boxGeo(0.2, 0.5, 0.24, 0.12, 0.26, 0, 0x4a4438),
    sphereGeo(0.13, 0, 1.0, 0, 0x8a6b4c),
    sphereGeo(0.155, 0, 1.05, 0, helmetHex, 0.78),
    boxGeo(0.06, 0.06, 0.72, 0.22, 0.72, -0.22, 0x4a3a2a),
    boxGeo(0.05, 0.08, 0.3, 0.22, 0.7, -0.5, 0x2f3238),
  ];
  let total = 0;
  for (const p of parts) total += p.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const nrm = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  let offset = 0;
  for (const p of parts) {
    if (!p.attributes.normal) p.computeVertexNormals();
    pos.set(p.attributes.position.array as Float32Array, offset * 3);
    nrm.set(p.attributes.normal.array as Float32Array, offset * 3);
    col.set(p.attributes.color.array as Float32Array, offset * 3);
    offset += p.attributes.position.count;
    p.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

const EARTH = 0x6b5843;
const SANDBAG = 0xa8946c;
const SANDBAG_DARK = 0x8f7d59;

export class GroundBattle {
  public readonly targets: GroundTarget[] = [];
  public readonly bases: GroundBase[] = [];
  public readonly root = new THREE.Group();

  private readonly scene: THREE.Scene;
  private readonly teamMat: THREE.MeshStandardMaterial;
  private readonly trenchMat: THREE.MeshStandardMaterial;
  private readonly metalMat: THREE.MeshStandardMaterial;
  private readonly flashGeo = new THREE.SphereGeometry(0.7, 6, 5);
  private readonly flashMat = new THREE.MeshBasicMaterial({
    color: 0xffe08a,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  private timeSec = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.root.name = 'ground_battle';
    this.teamMat = makeMat(0xffffff, 0.8, true);
    this.trenchMat = makeMat(0xffffff, 0.92, true);
    this.metalMat = makeMat(0x555f52, 0.62);
    scene.add(this.root);

    this.buildTrenchSystem();
    this.buildBases();
    this.buildInfantryAndAA();
  }

  // -------------------------------------------------------------------------
  // Static ground works
  // -------------------------------------------------------------------------
  private buildTrenchSystem(): void {
    const blueParts: THREE.BufferGeometry[] = [];
    const redParts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < TRENCH_SEGMENTS; i++) {
      const t = i / (TRENCH_SEGMENTS - 1);
      const x = -FRONT_SPAN + t * FRONT_SPAN * 2;
      const fz = frontLineZ(x);
      const segLen = (FRONT_SPAN * 2) / TRENCH_SEGMENTS + 10;
      for (const side of [-1, 1] as const) {
        const parts = side < 0 ? redParts : blueParts;
        const z = fz + side * 130;
        const y = groundY(x, z);
        // Parapet: two earth berms with a walking trench between them.
        parts.push(boxGeo(segLen, 1.5, 5.0, x, y + 0.35, z, EARTH, 0.02 * side, 0.006 * side));
        parts.push(boxGeo(segLen, 0.9, 1.5, x, y + 0.85, z + 2.6, EARTH));
        parts.push(boxGeo(segLen, 0.9, 1.5, x, y + 0.85, z - 2.6, EARTH));
        // Sandbag crenellations along the forward lip.
        const bags = Math.max(8, Math.round(segLen / 4));
        for (let s = 0; s < bags; s++) {
          const sx = x - segLen * 0.5 + (s + 0.5) * (segLen / bags);
          const sy = y + 1.15 + ((s * 7) % 3) * 0.06;
          parts.push(
            boxGeo(
              1.9,
              0.62,
              1.15,
              sx,
              sy,
              z - side * 2.9,
              s % 2 === 0 ? SANDBAG : SANDBAG_DARK,
              0.05 * ((s % 5) - 2),
              0.04 * ((s % 3) - 1),
            ),
          );
        }
        // Duckboards and support posts.
        const boards = Math.max(6, Math.round(segLen / 6));
        for (let s = 0; s < boards; s++) {
          const sx = x - segLen * 0.45 + s * (segLen * 0.9 / boards);
          parts.push(boxGeo(1.4, 0.12, 3.0, sx, y + 0.62, z, 0x4d4436));
          parts.push(boxGeo(0.18, 1.1, 0.18, sx - 1.2, y + 0.7, z + 1.4, 0x5a4a36));
        }
      }
    }
    const blue = mergeInto(blueParts, this.trenchMat, 'trenches_blue');
    const red = mergeInto(redParts, this.trenchMat, 'trenches_red');
    if (blue) this.root.add(blue);
    if (red) this.root.add(red);
  }

  private buildBases(): void {
    for (const site of MILITARY_BASE_SITES) {
      const group = new THREE.Group();
      group.name = `base_${site.id}`;
      group.position.set(site.x, 0, site.z);
      this.root.add(group);
      const y = groundY(site.x, site.z);
      const parts: THREE.BufferGeometry[] = [];
      const teamHex = site.team === 'red' ? 0x8a5f4a : 0x4f6a55;

      // Perimeter berm + revetments.
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const rx = Math.cos(a) * site.radius * 0.82;
        const rz = Math.sin(a) * site.radius * 0.82;
        parts.push(boxGeo(150, 2.2, 8, rx, y + 0.8, rz, EARTH, -a, 0));
      }
      // HQ blockhouse.
      parts.push(boxGeo(34, 9, 22, 0, y + 4.5, 0, 0x6d6b5c));
      parts.push(boxGeo(38, 1.2, 26, 0, y + 9.4, 0, 0x4f5148));
      parts.push(boxGeo(8, 2.4, 0.6, 0, y + 5.6, -11.2, 0x2f3436));
      // Three hangars / workshops.
      for (let h = 0; h < 3; h++) {
        const hx = -site.radius * 0.42 + h * site.radius * 0.42;
        const hz = site.radius * 0.36;
        parts.push(boxGeo(42, 7.5, 26, hx, y + 3.7, hz, teamHex));
        parts.push(cylGeo(13.2, 13.2, 42, hx, y + 7.4, hz, 0x5b6159, 0, Math.PI / 2, 10));
      }
      // Fuel tanks and a flak tower.
      parts.push(cylGeo(5.2, 5.2, 8.5, -site.radius * 0.5, y + 4.2, -site.radius * 0.32, 0x707a63));
      parts.push(cylGeo(5.2, 5.2, 8.5, -site.radius * 0.34, y + 4.2, -site.radius * 0.44, 0x707a63));
      parts.push(boxGeo(11, 15, 11, site.radius * 0.4, y + 7.5, -site.radius * 0.4, 0x5f6157));
      parts.push(boxGeo(13, 1.0, 13, site.radius * 0.4, y + 15.2, -site.radius * 0.4, 0x4a4c44));
      // Flag pole + team banner.
      parts.push(cylGeo(0.22, 0.22, 14, 0, y + 7, -site.radius * 0.55, 0x8a8f95));
      parts.push(
        boxGeo(
          3.2,
          1.7,
          0.16,
          1.7,
          y + 12.9,
          -site.radius * 0.55,
          site.team === 'red' ? 0xb03a30 : 0x3568b8,
        ),
      );

      const mesh = mergeInto(parts, this.trenchMat, `base_structures_${site.id}`);
      if (mesh) {
        group.add(mesh);
      }

      // Progressive damage: structures blink out of service as TNT lands.
      const structureNodes: THREE.Object3D[] = [];
      const hangars: THREE.Object3D[] = [];
      for (let h = 0; h < 3; h++) {
        const hx = -site.radius * 0.42 + h * site.radius * 0.42;
        const hz = site.radius * 0.36;
        const wreck = new THREE.Mesh(
          new THREE.BoxGeometry(40, 6.5, 24),
          makeMat(0x3a3730, 0.95),
        );
        wreck.name = `hangar_wreck_${h}`;
        wreck.position.set(hx, y + 3.4, hz);
        wreck.castShadow = true;
        wreck.visible = false;
        group.add(wreck);
        hangars.push(wreck);
      }
      structureNodes.push(...hangars);
      for (let s = 0; s < 2; s++) {
        const smoke = new THREE.Mesh(
          new THREE.SphereGeometry(9 + s * 3, 8, 6),
          new THREE.MeshBasicMaterial({
            color: 0x2b2b2b,
            transparent: true,
            opacity: 0.32,
            depthWrite: false,
          }),
        );
        smoke.position.set((s - 0.5) * 40, y + 14 + s * 6, -20 + s * 26);
        smoke.visible = false;
        group.add(smoke);
        structureNodes.push(smoke);
      }

      const target: GroundTarget = {
        id: `base_${site.id}`,
        kind: 'base',
        team: site.team,
        pos: { x: site.x, y: y + 6, z: site.z },
        hp: BASE_DURABILITY_TNT,
        maxHp: BASE_DURABILITY_TNT,
        destroyed: false,
        baseIndex: this.bases.length,
        fireTimer: 0,
        muzzle: null,
        muzzleTimer: 0,
      };
      this.targets.push(target);

      this.bases.push({
        id: site.id,
        name: site.name,
        team: site.team,
        pos: { x: site.x, y, z: site.z },
        radiusM: site.radius,
        durabilityTnt: BASE_DURABILITY_TNT,
        maxDurabilityTnt: BASE_DURABILITY_TNT,
        awardedScore: 0,
        destroyed: false,
        structures: structureNodes,
        group,
      });
    }
  }

  // -------------------------------------------------------------------------
  // Infantry and anti-aircraft
  // -------------------------------------------------------------------------
  private buildInfantryAndAA(): void {
    const blueSoldierGeo = buildSoldierGeometry(0x59664a, 0x5c6357);
    const redSoldierGeo = buildSoldierGeometry(0x5e5347, 0x4f5450);

    const blueTransforms: THREE.Matrix4[] = [];
    const redTransforms: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();

    // Squads spread along each trench line; the player strafes these.
    for (let i = 0; i < 11; i++) {
      const t = i / 10;
      const x = -FRONT_SPAN * 0.86 + t * FRONT_SPAN * 1.72;
      const fz = frontLineZ(x);
      for (const side of [-1, 1] as const) {
        const squadTeam: 'blue' | 'red' = side < 0 ? 'red' : 'blue';
        const squadId = `inf_${squadTeam}_${i}`;
        const z = fz + side * 130;
        const count = 7;
        let cx = 0;
        let cz = 0;
        let cy = 0;
        for (let s = 0; s < count; s++) {
          const spreadX = (s - (count - 1) / 2) * 3.4 + (i % 3) * 0.7;
          const spreadZ = ((s % 3) - 1) * 1.1;
          const sx = x + spreadX;
          const sz = z + spreadZ;
          const sy = groundY(sx, sz);
          dummy.position.set(sx, sy, sz);
          dummy.rotation.set(0, Math.PI + (side < 0 ? 0 : Math.PI) + (s % 2) * 0.25, 0);
          dummy.updateMatrix();
          (squadTeam === 'blue' ? blueTransforms : redTransforms).push(dummy.matrix.clone());
          cx += sx;
          cz += sz;
          cy += sy;
        }
        const target: GroundTarget = {
          id: squadId,
          kind: 'infantry',
          team: squadTeam,
          pos: { x: cx / count, y: cy / count + 0.6, z: cz / count },
          hp: 3,
          maxHp: 3,
          destroyed: false,
          baseIndex: -1,
          fireTimer: 0,
          muzzle: null,
          muzzleTimer: 0,
        };
        this.targets.push(target);
      }
    }

    const soldiersBlue = new THREE.InstancedMesh(blueSoldierGeo, this.teamMat, blueTransforms.length);
    soldiersBlue.name = 'infantry_blue';
    soldiersBlue.castShadow = true;
    soldiersBlue.receiveShadow = true;
    blueTransforms.forEach((m, i) => soldiersBlue.setMatrixAt(i, m));
    soldiersBlue.instanceMatrix.needsUpdate = true;
    soldiersBlue.frustumCulled = false;
    this.root.add(soldiersBlue);

    const soldiersRed = new THREE.InstancedMesh(redSoldierGeo, this.teamMat, redTransforms.length);
    soldiersRed.name = 'infantry_red';
    soldiersRed.castShadow = true;
    soldiersRed.receiveShadow = true;
    redTransforms.forEach((m, i) => soldiersRed.setMatrixAt(i, m));
    soldiersRed.instanceMatrix.needsUpdate = true;
    soldiersRed.frustumCulled = false;
    this.root.add(soldiersRed);

    // AA density rises toward the enemy airfield: 5 front / 5 mid / 7 rear.
    const aaSites: Array<{ team: 'blue' | 'red'; x: number; z: number }> = [];
    for (let i = 0; i < 5; i++) {
      const x = -2200 + i * 1100 + 180;
      aaSites.push({ team: 'red', x, z: frontLineZ(x) - 330 });
      aaSites.push({ team: 'blue', x: x - 240, z: frontLineZ(x) + 340 });
    }
    for (let i = 0; i < 5; i++) {
      const x = -1800 + i * 900 + 120;
      aaSites.push({ team: 'red', x, z: -2200 - (i % 2) * 220 });
    }
    for (let i = 0; i < 7; i++) {
      const x = -900 + (i % 4) * 620;
      const z = -4100 - Math.floor(i / 4) * 360;
      aaSites.push({ team: 'red', x, z });
    }
    for (let i = 0; i < 2; i++) {
      aaSites.push({ team: 'blue', x: -260 + i * 520, z: 3950 });
    }

    aaSites.forEach((site, idx) => {
      const y = groundY(site.x, site.z);
      const group = new THREE.Group();
      group.position.set(site.x, y, site.z);
      const parts: THREE.BufferGeometry[] = [];
      // Sandbag ring.
      for (let b = 0; b < 18; b++) {
        const a = (b / 18) * Math.PI * 2;
        parts.push(
          boxGeo(
            1.5,
            0.55,
            0.8,
            Math.cos(a) * 3.4,
            0.24,
            Math.sin(a) * 3.4,
            b % 2 === 0 ? SANDBAG : SANDBAG_DARK,
            -a,
          ),
        );
      }
      parts.push(cylGeo(1.1, 1.4, 0.6, 0, 0.4, 0, 0x4d5148, 0, 0, 10));
      parts.push(cylGeo(0.22, 0.22, 1.1, 0, 1.0, 0, 0x3b4038));
      parts.push(boxGeo(0.9, 0.7, 1.2, 0, 1.4, 0, 0x5c6249));
      const base = mergeInto(parts, this.trenchMat, `aa_base_${idx}`);
      if (base) group.add(base);

      // Twin-barrel mount, elevated toward the sky.
      const barrels = new THREE.Group();
      barrels.position.set(0, 1.7, 0);
      barrels.rotation.x = -0.62;
      for (const off of [-0.23, 0.23]) {
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 3.4, 8), this.metalMat);
        barrel.rotation.x = Math.PI / 2;
        barrel.position.set(off, 0, -1.5);
        barrel.castShadow = true;
        barrels.add(barrel);
      }
      const shield = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.1, 0.12), this.metalMat);
      shield.position.set(0, 0.05, 0.55);
      shield.rotation.x = 0.12;
      barrels.add(shield);
      const flash = new THREE.Mesh(this.flashGeo, this.flashMat);
      flash.position.set(0, 0, -3.3);
      flash.visible = false;
      barrels.add(flash);
      group.add(barrels);
      this.root.add(group);

      this.targets.push({
        id: `aa_${site.team}_${idx}`,
        kind: 'aa',
        team: site.team,
        pos: { x: site.x, y: y + 1.6, z: site.z },
        hp: 24,
        maxHp: 24,
        destroyed: false,
        baseIndex: -1,
        fireTimer: 1.4 + (idx % 5) * 0.45,
        muzzle: flash,
        muzzleTimer: 0,
      });
    });
  }

  // -------------------------------------------------------------------------
  // Simulation
  // -------------------------------------------------------------------------
  public step(
    dt: number,
    aircraft: AircraftSample[],
    cameraPos?: Vec3,
  ): { bursts: FlakBurst[]; hits: GroundShotHit[] } {
    this.timeSec += dt;
    const bursts: FlakBurst[] = [];
    const hits: GroundShotHit[] = [];

    for (const t of this.targets) {
      if (t.kind !== 'aa' || t.destroyed) continue;
      if (t.muzzleTimer > 0) {
        t.muzzleTimer -= dt;
        if (t.muzzle && t.muzzleTimer <= 0) t.muzzle.visible = false;
      }
      t.fireTimer -= dt;
      if (t.fireTimer > 0) continue;

      // Pick the closest enemy aircraft inside the battery's engagement box.
      let best: AircraftSample | null = null;
      let bestD = Infinity;
      for (const a of aircraft) {
        if (a.team === t.team) continue;
        const dx = a.pos.x - t.pos.x;
        const dz = a.pos.z - t.pos.z;
        const horiz = Math.hypot(dx, dz);
        const dy = a.pos.y - t.pos.y;
        if (horiz > 2100 || dy > 2400 || dy < -80) continue;
        if (horiz < bestD) {
          bestD = horiz;
          best = a;
        }
      }
      t.fireTimer = 1.15 + Math.random() * 1.25;
      if (!best) continue;

      // Lead the target a little and throw a burst around it.
      const lead = Math.min(1.9, bestD / 620);
      const aim = {
        x: best.pos.x + best.vel.x * lead,
        y: best.pos.y + best.vel.y * lead,
        z: best.pos.z + best.vel.z * lead,
      };
      const miss = bestD < 900 ? 24 : bestD < 1500 ? 46 : 74;
      const burstPos = {
        x: aim.x + (Math.random() - 0.5) * miss,
        y: aim.y + (Math.random() - 0.5) * miss,
        z: aim.z + (Math.random() - 0.5) * miss,
      };
      bursts.push({ pos: burstPos, team: t.team });
      if (t.muzzle) {
        t.muzzle.visible = true;
        t.muzzleTimer = 0.09;
      }

      const near = Math.hypot(
        burstPos.x - best.pos.x,
        burstPos.y - best.pos.y,
        burstPos.z - best.pos.z,
      );
      const lowAndSlow = best.speedKmh < 420 ? 1.35 : 1;
      const chance = (1 - Math.min(1, near / (miss * 1.1))) * 0.55 * lowAndSlow;
      if (Math.random() < chance) {
        hits.push({
          targetId: best.id,
          pos: burstPos,
          damage: 7 + Math.random() * 9,
        });
      }
    }

    if (cameraPos) {
      // Cheap culling is unnecessary here: only a handful of batteries fire.
      void cameraPos;
    }
    return { bursts, hits };
  }

  /** Distance falloff for blast damage: full at the epicentre, zero at the rim. */
  private static falloff(dist: number, radius: number): number {
    if (dist >= radius) return 0;
    return 1 - (dist / radius) * 0.75;
  }

  public applyBombImpact(impact: BombImpact): BombResult {
    const spec: BombSpec = impact.spec;
    const result: BombResult = {
      team: impact.team,
      score: 0,
      infantryKills: 0,
      aaKills: 0,
      baseDamageTnt: 0,
      baseName: null,
      baseDestroyed: false,
      killedIds: [],
    };

    for (const t of this.targets) {
      if (t.destroyed || t.team === impact.team) continue;
      const dist = Math.hypot(
        impact.pos.x - t.pos.x,
        impact.pos.z - t.pos.z,
        (impact.pos.y - t.pos.y) * 0.6,
      );
      if (t.kind === 'base') {
        const base = this.bases[t.baseIndex];
        if (!base || base.destroyed) continue;
        if (dist > base.radiusM) continue;
        const dmg = spec.baseDamage * GroundBattle.falloff(dist, base.radiusM);
        if (dmg <= 0) continue;
        result.baseDamageTnt += dmg;
        result.baseName = base.name;
        this.damageBase(base, t, dmg, result);
      } else {
        if (dist > spec.blastRadiusM) continue;
        const dmg = spec.unitDamage * GroundBattle.falloff(dist, spec.blastRadiusM);
        if (dmg <= 0) continue;
        t.hp -= dmg;
        if (t.hp <= 0) {
          this.killTarget(t, result);
        }
      }
    }
    return result;
  }

  private damageBase(base: GroundBase, target: GroundTarget, tnt: number, result: BombResult): void {
    const before = base.durabilityTnt;
    base.durabilityTnt = Math.max(0, base.durabilityTnt - tnt);
    target.hp = base.durabilityTnt;
    const damageFrac = (before - base.durabilityTnt) / base.maxDurabilityTnt;
    result.score += Math.round(SCORE_BASE_KILL * damageFrac);

    const lostFrac = 1 - base.durabilityTnt / base.maxDurabilityTnt;
    base.structures.forEach((s, i) => {
      const threshold = (i + 1) / (base.structures.length + 1);
      if (s.name.startsWith('hangar_wreck_')) {
        const hangarIdx = Number(s.name.slice(-1));
        s.visible = lostFrac > (hangarIdx + 1) / 4;
      } else {
        s.visible = lostFrac > threshold;
      }
    });

    if (base.durabilityTnt <= 0 && !base.destroyed) {
      base.destroyed = true;
      target.destroyed = true;
      result.baseDestroyed = true;
      base.awardedScore = SCORE_BASE_KILL;
    }
  }

  private killTarget(t: GroundTarget, result: BombResult): void {
    t.destroyed = true;
    t.hp = 0;
    result.killedIds.push(t.id);
    if (t.kind === 'infantry') {
      result.infantryKills++;
      result.score += SCORE_INFANTRY_KILL;
    } else if (t.kind === 'aa') {
      result.aaKills++;
      result.score += SCORE_AA_KILL;
      if (t.muzzle) t.muzzle.visible = false;
    }
  }

  /**
   * Strafing pass: a bullet landing within `radiusM` of a soft target damages
   * it. Infantry take three hits, AA guns a long burst.
   */
  public applyGunHit(point: Vec3, radiusM = 2.6): { score: number; infantry: number; aa: number } {
    let score = 0;
    let infantry = 0;
    let aa = 0;
    for (const t of this.targets) {
      if (t.destroyed || t.kind === 'base' || t.team === 'blue') continue;
      const d = Math.hypot(point.x - t.pos.x, point.z - t.pos.z);
      if (d > (t.kind === 'infantry' ? radiusM : radiusM * 2.4)) continue;
      if (t.kind === 'infantry') {
        t.hp -= 1.1;
        if (t.hp <= 0) {
          t.destroyed = true;
          score += SCORE_INFANTRY_KILL;
          infantry++;
        }
      } else {
        t.hp -= 1.0;
        if (t.hp <= 0) {
          t.destroyed = true;
          t.muzzle && (t.muzzle.visible = false);
          score += SCORE_AA_KILL;
          aa++;
        }
      }
      break;
    }
    return { score, infantry, aa };
  }

  public getMarkers(from: Vec3, playerTeam: 'blue' | 'red', maxDist = 2600): GroundMarker[] {
    const out: GroundMarker[] = [];
    for (const t of this.targets) {
      if (t.destroyed || t.team === playerTeam) continue;
      const dx = t.pos.x - from.x;
      const dy = t.pos.y - from.y;
      const dz = t.pos.z - from.z;
      const dist = Math.hypot(dx, dy, dz);
      const limit = t.kind === 'infantry' ? Math.min(maxDist, 1100) : t.kind === 'base' ? 6000 : maxDist;
      if (dist > limit) continue;
      out.push({
        id: t.id,
        kind: t.kind,
        team: t.team,
        label: t.kind === 'infantry' ? 'ЦЕЛЬ' : t.kind === 'aa' ? 'AA' : this.bases[t.baseIndex]?.name ?? 'BASE',
        pos: t.pos,
        hpFrac: t.kind === 'base' ? this.bases[t.baseIndex].durabilityTnt / t.maxHp : t.hp / t.maxHp,
        dist,
      });
    }
    out.sort((a, b) => a.dist - b.dist);
    return out.slice(0, 10);
  }

  public reset(): void {
    for (const t of this.targets) {
      t.destroyed = false;
      t.hp = t.kind === 'base' ? BASE_DURABILITY_TNT : t.kind === 'aa' ? 24 : 3;
      t.fireTimer = 1.2 + Math.random();
      t.muzzleTimer = 0;
      if (t.muzzle) t.muzzle.visible = false;
    }
    for (const b of this.bases) {
      b.durabilityTnt = b.maxDurabilityTnt;
      b.destroyed = false;
      b.awardedScore = 0;
      for (const s of b.structures) s.visible = false;
    }
  }

  /** Global scorebook entry for the match result screen. */
  public get baseStatus(): Array<{ name: string; team: 'blue' | 'red'; frac: number; destroyed: boolean }> {
    return this.bases.map((b) => ({
      name: b.name,
      team: b.team,
      frac: b.durabilityTnt / b.maxDurabilityTnt,
      destroyed: b.destroyed,
    }));
  }

  public dispose(): void {
    this.scene.remove(this.root);
  }
}
