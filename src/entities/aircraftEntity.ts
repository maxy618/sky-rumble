import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AircraftSpec, PartId } from '../data/aircraft';
import { getBombSpec } from '../data/bombs';
import { QualityPreset } from '../input/settings';
import { BaseVehicleEntity } from './baseVehicleEntity';
import { CockpitInteriorRig, createCockpitInterior } from './cockpitInterior';
import { createBombMesh } from './bombMesh';
import { buildProceduralAircraft, buildProceduralLodGeometry } from './proceduralAircraft';
import { LiverySpec } from '../data/liveries';
import { FlightState, createFlightState } from '../physics/aerodynamics';
import { createGunRuntimes } from '../physics/ballistics';
import { DamageEvent, DamageModelState, createDamageState } from '../physics/damage';
import { DebrisSystem } from '../physics/debris';
import { Quat, Vec3, clamp, lerp, qRotateVec, qSlerp } from '../physics/math';
import {
  addSelectiveAircraftOutline,
  getCachedOutlineMaterial,
  getSharedToyMaterial,
} from '../render/toonPbrMaterial';

const modelSceneCache = new Map<string, Promise<THREE.Group>>();
let sharedFlashGeo: THREE.ConeGeometry | null = null;
let sharedFlashMat: THREE.MeshBasicMaterial | null = null;
let propBlurTex: THREE.Texture | null = null;
let propBlurGeo: THREE.CircleGeometry | null = null;
let propBlurMatBase: THREE.MeshBasicMaterial | null = null;

function getPropBlurTexture(): THREE.Texture {
  if (propBlurTex) return propBlurTex;
  if (typeof document === 'undefined') {
    // Headless/unit-test environment: plain untextured material is fine there
    propBlurTex = new THREE.Texture();
    return propBlurTex;
  }
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(30,34,40,0)');
  grad.addColorStop(0.18, 'rgba(42,48,54,0.08)');
  grad.addColorStop(0.55, 'rgba(55,60,68,0.12)');
  grad.addColorStop(0.84, 'rgba(72,76,82,0.14)');
  grad.addColorStop(0.93, 'rgba(225,196,112,0.28)');
  grad.addColorStop(1.0, 'rgba(225,196,112,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  let seed = 1234567;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let b = 0; b < 2; b++) {
    const baseA = b * Math.PI;
    for (let s = -4; s <= 4; s++) {
      const a0 = baseA + s * 0.08 - 0.14;
      const a1 = baseA + s * 0.08 + 0.14;
      const alpha = 0.09 * Math.exp(-(s * s) / 7.5);
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size * 0.44, a0, a1);
      ctx.arc(size / 2, size / 2, size * 0.12, a1, a0, true);
      ctx.closePath();
      ctx.fillStyle = `rgba(38,42,48,${alpha.toFixed(3)})`;
      ctx.fill();
    }
  }
  ctx.lineWidth = 1.3;
  for (let i = 0; i < 64; i++) {
    const r = size * (0.16 + rand() * 0.30);
    const a0 = rand() * Math.PI * 2;
    const a1 = a0 + 0.28 + rand() * 0.85;
    ctx.strokeStyle = `rgba(90,94,100,${(0.03 + rand() * 0.05).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, r, a0, a1);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  propBlurTex = tex;
  return tex;
}

function getPropBlurGeometry(): THREE.CircleGeometry {
  if (!propBlurGeo) propBlurGeo = new THREE.CircleGeometry(1.16, 48);
  return propBlurGeo;
}

function getPropBlurMaterial(): THREE.MeshBasicMaterial {
  if (!propBlurMatBase) {
    propBlurMatBase = new THREE.MeshBasicMaterial({
      map: getPropBlurTexture(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
  }
  return propBlurMatBase;
}

const PRESERVED_NODES = new Set([
  'fuselage',
  'propeller',
  // Blades must stay separate nodes: bindNodes() clones/rotates them to make
  // an exact 3-blade 120° propeller (if merged with the spinner they cannot be
  // re-posed, and the GLB's two raw blades sit at a 144° V instead of 180°).
  'prop_blade_1',
  'prop_blade_-1',
  'prop_blur',
  'wing_l',
  'wing_r',
  'aileron_l',
  'aileron_r',
  'flap_l',
  'flap_r',
  'tail_h_l',
  'tail_h_r',
  'elevator_l',
  'elevator_r',
  'tail_v',
  'rudder',
  'gear_l',
  'gear_r',
  'gear_tail',
  'pilot',
  'windscreen',
  'windscreen_frame',
]);

const SILHOUETTE_MERGED_NAMES = new Set([
  'fuselage_merged',
  'wing_l_merged',
  'wing_r_merged',
  'tail_h_l_merged',
  'tail_h_r_merged',
  'tail_v_merged',
]);

interface AircraftBlueprint {
  articulatedTemplate: THREE.Group;
  lodFlyingGeo: THREE.BufferGeometry;
  lodParkedGeo: THREE.BufferGeometry;
  sharedMat: THREE.Material;
}

const blueprintCache = new Map<string, AircraftBlueprint>();

function resolveLiveryColor(mat: THREE.Material, livery: LiverySpec): THREE.Color {
  if (mat.name === 'Mat_BodyTop') return new THREE.Color(livery.bodyTopHex);
  if (mat.name === 'Mat_BodyBottom') return new THREE.Color(livery.bodyBottomHex);
  if (mat.name === 'Mat_Accent') return new THREE.Color(livery.accentHex);
  if (mat.name === 'Mat_StarRed') return new THREE.Color(livery.starRedHex);
  if (mat.name === 'Mat_StarBorder') return new THREE.Color(livery.starBorderHex);
  const std = mat as THREE.MeshStandardMaterial;
  return std.color ? std.color.clone() : new THREE.Color(0xffffff);
}

function toVertexColoredGeometry(
  mesh: THREE.Mesh,
  transform: THREE.Matrix4,
  livery: LiverySpec,
): THREE.BufferGeometry {
  const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
  g.applyMatrix4(transform);
  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  const pos = g.attributes.position;
  const colArr = new Float32Array(pos.count * 3);
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];

  if (mats.length > 1 && g.groups.length > 0) {
    for (const grp of g.groups) {
      const m = mats[grp.materialIndex ?? 0] ?? mats[0];
      const c = resolveLiveryColor(m, livery);
      const end = Math.min(pos.count, grp.start + grp.count);
      for (let i = grp.start; i < end; i++) {
        colArr[i * 3] = c.r;
        colArr[i * 3 + 1] = c.g;
        colArr[i * 3 + 2] = c.b;
      }
    }
  } else {
    const c = resolveLiveryColor(mats[0], livery);
    for (let i = 0; i < pos.count; i++) {
      colArr[i * 3] = c.r;
      colArr[i * 3 + 1] = c.g;
      colArr[i * 3 + 2] = c.b;
    }
  }

  g.clearGroups();
  g.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  for (const attr of Object.keys(g.attributes)) {
    if (attr !== 'position' && attr !== 'normal' && attr !== 'color') {
      g.deleteAttribute(attr);
    }
  }
  return g;
}

function buildLowPolyI16LodGeo(livery: LiverySpec, includeGear: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const cTop = new THREE.Color(livery.bodyTopHex);
  const cAcc = new THREE.Color(livery.accentHex);
  const cStar = new THREE.Color(livery.starRedHex);
  const cDark = new THREE.Color(0x28303b);

  const pushBox = (w: number, h: number, d: number, x: number, y: number, z: number, col: THREE.Color) => {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    g.translate(x, y, z);
    const count = g.attributes.position.count;
    const cols = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      cols[i * 3] = col.r;
      cols[i * 3 + 1] = col.g;
      cols[i * 3 + 2] = col.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
    }
    parts.push(g);
  };

  // Stubby Polikarpov fuselage + cowling nose + cockpit fairing (~108 tris total vs 9,116!)
  pushBox(1.18, 1.15, 4.7, 0, 0.02, -0.05, cTop);
  pushBox(1.26, 1.22, 0.85, 0, 0.02, -2.05, cAcc);
  // Main mid-mounted wings + red wingtip star markings
  pushBox(8.8, 0.22, 1.85, 0, -0.08, -0.45, cTop);
  pushBox(0.95, 0.25, 0.95, -3.45, -0.06, -0.45, cStar);
  pushBox(0.95, 0.25, 0.95, 3.45, -0.06, -0.45, cStar);
  // Horizontal stabilizer & vertical fin
  pushBox(2.95, 0.14, 0.88, 0, 0.10, 2.35, cTop);
  pushBox(0.16, 1.25, 1.0, 0, 0.65, 2.42, cTop);
  // Prop spinner
  pushBox(0.45, 0.45, 0.55, 0, 0.02, -2.62, cDark);
  if (includeGear) {
    pushBox(0.28, 1.15, 0.35, -1.45, -0.78, -0.82, cDark);
    pushBox(0.28, 1.15, 0.35, 1.45, -0.78, -0.82, cDark);
  }

  const merged = mergeGeometries(parts, false) ?? new THREE.BoxGeometry(2, 1, 4);
  for (const p of parts) p.dispose();
  return merged;
}

function getOptimizedAircraftBlueprint(
  templateScene: THREE.Group,
  livery: LiverySpec,
  spec: AircraftSpec,
): AircraftBlueprint {
  // Keyed by model *and* livery: two aircraft types sharing a livery must never
  // hand back each other's articulated template or LOD proxies.
  const cacheKey = `${spec.id}:${livery.id}`;
  const existing = blueprintCache.get(cacheKey);
  if (existing) return existing;

  const sharedMat = getSharedToyMaterial({
    color: 0xffffff,
    roughness: 0.42,
    metalness: 0.08,
    rimColor: 0xffe4b8,
    rimStrength: 0.25,
    vertexColors: true,
  });

  const work = templateScene.clone(true);
  work.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(work.matrixWorld).invert();

  const articulatedTemplate = new THREE.Group();
  articulatedTemplate.name = 'I16_Articulated';

  // Map preserved node name -> built Group preserving its transform in articulatedTemplate
  const preservedOut = new Map<string, THREE.Object3D>();
  const flyingGeos: THREE.BufferGeometry[] = [];
  const parkedGeos: THREE.BufferGeometry[] = [];

  const buildSubtreeForPreserved = (srcNode: THREE.Object3D, parentTarget: THREE.Object3D): void => {
    // Find nearest owning preserved node
    const nodeOut = new THREE.Group();
    nodeOut.name = srcNode.name;
    nodeOut.position.copy(srcNode.position);
    nodeOut.quaternion.copy(srcNode.quaternion);
    nodeOut.scale.copy(srcNode.scale);
    parentTarget.add(nodeOut);
    preservedOut.set(srcNode.name, nodeOut);

    if (srcNode.name === 'prop_blur') {
      // Fix double-offset bug: nodeOut already holds srcNode.position (z = -2.60 at the spinner),
      // so when o === srcNode the mesh itself sits at local (0,0,0), not copied again!
      const collectBlur = (o: THREE.Object3D) => {
        if ((o as THREE.Mesh).isMesh) {
          const m = o as THREE.Mesh;
          const clone = new THREE.Mesh(getPropBlurGeometry(), getPropBlurMaterial());
          clone.name = m.name;
          if (o !== srcNode) {
            clone.position.copy(m.position);
            clone.quaternion.copy(m.quaternion);
            clone.scale.copy(m.scale);
          }
          clone.castShadow = false;
          clone.receiveShadow = false;
          clone.renderOrder = 6;
          nodeOut.add(clone);
        }
        for (const c of o.children) collectBlur(c);
      };
      collectBlur(srcNode);
      return;
    }

    const nodeWorldInv = new THREE.Matrix4().copy(srcNode.matrixWorld).invert();
    const localMat = new THREE.Matrix4();
    const rootMat = new THREE.Matrix4();
    const partOpaqueGeos: THREE.BufferGeometry[] = [];

    const walkOwned = (o: THREE.Object3D): void => {
      if (o !== srcNode && PRESERVED_NODES.has(o.name)) {
        buildSubtreeForPreserved(o, nodeOut);
        return;
      }
      if ((o as THREE.Mesh).isMesh) {
        const mesh = o as THREE.Mesh;
        const firstMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        if (firstMat && (firstMat as THREE.Material).transparent) {
          // Preserve transparent windscreen on fuselage
          const glass = new THREE.Mesh(mesh.geometry, (firstMat as THREE.Material).clone());
          glass.name = mesh.name;
          localMat.multiplyMatrices(nodeWorldInv, mesh.matrixWorld);
          glass.applyMatrix4(localMat);
          glass.castShadow = false;
          nodeOut.add(glass);
        } else {
          localMat.multiplyMatrices(nodeWorldInv, mesh.matrixWorld);
          const partG = toVertexColoredGeometry(mesh, localMat, livery);
          partOpaqueGeos.push(partG);

          // Also collect into LOD1 proxy geometries (excluding landing gear for clean flying proxy)
          rootMat.multiplyMatrices(rootInv, mesh.matrixWorld);
          const rootG = toVertexColoredGeometry(mesh, rootMat, livery);
          parkedGeos.push(rootG);
          if (srcNode.name !== 'gear_l' && srcNode.name !== 'gear_r') {
            flyingGeos.push(rootG);
          }
        }
      }
      for (const ch of o.children) walkOwned(ch);
    };

    walkOwned(srcNode);

    if (partOpaqueGeos.length > 0) {
      const merged = mergeGeometries(partOpaqueGeos, false);
      for (const g of partOpaqueGeos) g.dispose();
      if (merged) {
        const mergedMesh = new THREE.Mesh(merged, sharedMat);
        mergedMesh.name = `${srcNode.name}_merged`;
        mergedMesh.castShadow = true;
        mergedMesh.receiveShadow = true;
        nodeOut.add(mergedMesh);
      }
    }
  };

  for (const child of work.children) {
    if (PRESERVED_NODES.has(child.name)) {
      buildSubtreeForPreserved(child, articulatedTemplate);
    } else {
      for (const sub of child.children) {
        if (PRESERVED_NODES.has(sub.name)) {
          buildSubtreeForPreserved(sub, articulatedTemplate);
        }
      }
    }
  }

  // Flap hinge fairings: fixed elliptical shrouds coaxial with each flap hinge axis.
  // They cover the leading-edge gap through full deflection so flaps never look detached.
  const addFlapHingeShroud = (wingName: string, flapName: string) => {
    const wingOut = preservedOut.get(wingName);
    const flapOut = preservedOut.get(flapName);
    if (!wingOut || !flapOut) return;
    const hinge = flapOut.position; // flap pivot in wing space
    const geo = new THREE.CylinderGeometry(0.085, 0.085, 1.3, 12, 1);
    geo.rotateZ(Math.PI / 2); // axis Y -> X (spanwise)
    geo.scale(1, 0.55, 1);
    geo.translate(hinge.x, hinge.y, hinge.z);
    const posAttr = geo.attributes.position;
    const cols = new Float32Array(posAttr.count * 3);
    const c = new THREE.Color(livery.bodyTopHex);
    for (let i = 0; i < posAttr.count; i++) {
      cols[i * 3] = c.r;
      cols[i * 3 + 1] = c.g;
      cols[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    for (const k of Object.keys(geo.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'color') geo.deleteAttribute(k);
    }
    const shroud = new THREE.Mesh(geo, sharedMat);
    shroud.name = `flap_hinge_${wingName}`;
    shroud.castShadow = true;
    shroud.receiveShadow = true;
    wingOut.add(shroud);
  };
  addFlapHingeShroud('wing_l', 'flap_l');
  addFlapHingeShroud('wing_r', 'flap_r');

  const lodFlyingGeo = spec.proceduralModel
    ? buildProceduralLodGeometry(spec, livery, false)
    : buildLowPolyI16LodGeo(livery, false);
  const lodParkedGeo = spec.proceduralModel
    ? buildProceduralLodGeometry(spec, livery, true)
    : buildLowPolyI16LodGeo(livery, true);
  for (const g of parkedGeos) g.dispose();

  const bp: AircraftBlueprint = {
    articulatedTemplate,
    lodFlyingGeo,
    lodParkedGeo,
    sharedMat,
  };
  blueprintCache.set(cacheKey, bp);
  return bp;
}

/**
 * Loads and caches any aircraft GLB scene by asset path so new aircraft types
 * require zero custom loader code.
 */
export function preloadAircraftModel(modelPath: string): Promise<THREE.Group> {
  const existing = modelSceneCache.get(modelPath);
  if (existing) return existing;

  const loader = new GLTFLoader();
  const p = new Promise<THREE.Group>((resolve, reject) => {
    loader.load(modelPath, (gltf) => resolve(gltf.scene), undefined, reject);
  });
  modelSceneCache.set(modelPath, p);
  return p;
}

export function preloadI16Model(modelPath: string): Promise<THREE.Group> {
  return preloadAircraftModel(modelPath);
}

/**
 * Resolves the source scene for any aircraft: a cached GLB when the spec has a
 * model path, otherwise the procedural builder (I-153, LaGG-3).
 */
export async function loadAircraftTemplate(spec: AircraftSpec): Promise<THREE.Group> {
  if (spec.proceduralModel) return buildProceduralAircraft(spec);
  return preloadAircraftModel(spec.modelPath);
}

export class AircraftEntity extends BaseVehicleEntity<AircraftSpec> {
  public readonly livery: LiverySpec;

  public flight: FlightState;
  public damage: DamageModelState;
  public isPlayer: boolean;
  public isParked: boolean;

  private readonly articulatedRoot: THREE.Group;
  private lodMesh: THREE.Mesh | null = null;
  private lodOutlineMesh: THREE.Mesh | null = null;
  private nodes: Record<string, THREE.Object3D> = {};
  private propMesh: THREE.Object3D | null = null;
  private propBlurMesh: THREE.Mesh | null = null;
  private gearLBaseRotZ = 0;
  private gearRBaseRotZ = 0;
  private flapLBaseRotX = 0;
  private flapRBaseRotX = 0;
  private muzzleFlashes: THREE.Mesh[] = [];
  private muzzleTimers: number[] = [];
  private outlineMeshes: THREE.Mesh[] = [];
  private fuselageOutlineMesh: THREE.Mesh | null = null;
  private cockpitInterior: CockpitInteriorRig | null = null;
  private inCockpitView = false;
  private pilotEjected = false;
  private bodyMeshes: THREE.Mesh[] = [];
  private shadowsEnabled = true;
  /** Bomb meshes hung on the racks, in drop order (null once released). */
  private bombVisuals: THREE.Object3D[] = [];
  private bombRackOfVisual: number[] = [];
  private bombVisualAlive: boolean[] = [];

  constructor(
    id: string,
    spec: AircraftSpec,
    livery: LiverySpec,
    templateScene: THREE.Group,
    pos: Vec3,
    yawRad: number,
    initialSpeedMs: number,
    gearDown: boolean,
    isPlayer = false,
    isParked = false,
    team: 'blue' | 'red' = 'red',
  ) {
    super(id, spec, team);
    this.livery = livery;
    this.isPlayer = isPlayer;
    this.isParked = isParked;

    this.flight = createFlightState(id, pos, yawRad, initialSpeedMs, gearDown, spec);
    this.damage = createDamageState(spec);
    this.guns = createGunRuntimes(spec);

    const bp = getOptimizedAircraftBlueprint(templateScene, livery, spec);
    this.articulatedRoot = bp.articulatedTemplate.clone(true);
    this.root.add(this.articulatedRoot);

    this.setupMaterialsAndOutlines(bp);
    this.bindNodes();
    this.createMuzzleFlashes();
    this.attachBombVisuals();
    if (this.isPlayer) {
      this.cockpitInterior = createCockpitInterior(this.spec.cockpit);
      this.articulatedRoot.add(this.cockpitInterior.group);
    }
    this.syncVisuals();
  }

  /** Hangs one mesh per carried bomb under its rack's station. */
  private attachBombVisuals(): void {
    const racks = this.spec.bombs;
    if (!racks || racks.length === 0) return;
    racks.forEach((rack, rackIndex) => {
      const bombSpec = getBombSpec(rack.bombId);
      if (!bombSpec) return;
      for (let i = 0; i < rack.count; i++) {
        const { group, lengthM } = createBombMesh(bombSpec);
        const spread = rack.count > 1 ? (i - (rack.count - 1) / 2) * rack.spacingM : 0;
        group.position.set(
          rack.localPos[0] + spread,
          rack.localPos[1] - lengthM * 0.32,
          rack.localPos[2],
        );
        group.rotation.set(0, 0, 0);
        group.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) {
            (o as THREE.Mesh).castShadow = true;
            (o as THREE.Mesh).receiveShadow = true;
          }
        });
        this.articulatedRoot.add(group);
        this.bombVisuals.push(group);
        this.bombRackOfVisual.push(rackIndex);
        this.bombVisualAlive.push(true);
      }
    });
  }

  public get bombsRemaining(): number {
    return this.bombVisualAlive.reduce((n, alive) => n + (alive ? 1 : 0), 0);
  }

  public get bombCapacity(): number {
    return this.bombVisualAlive.length;
  }

  /** Peeks at the next bomb without releasing it (bombsight prediction). */
  public peekNextBomb(): { localPos: Vec3; bombId: string } | null {
    const racks = this.spec.bombs;
    if (!racks) return null;
    for (let i = 0; i < this.bombVisualAlive.length; i++) {
      if (!this.bombVisualAlive[i]) continue;
      const visual = this.bombVisuals[i];
      const rack = racks[this.bombRackOfVisual[i]];
      if (!visual || !rack) continue;
      return {
        localPos: { x: visual.position.x, y: visual.position.y, z: visual.position.z },
        bombId: rack.bombId,
      };
    }
    return null;
  }

  /**
   * Releases the next armed bomb. Returns its aircraft-space station and bomb
   * id, or null when the racks are empty.
   */
  public releaseNextBomb(): { localPos: Vec3; bombId: string } | null {
    const next = this.peekNextBomb();
    if (!next) return null;
    for (let i = 0; i < this.bombVisualAlive.length; i++) {
      if (!this.bombVisualAlive[i]) continue;
      this.bombVisualAlive[i] = false;
      this.bombVisuals[i].visible = false;
      break;
    }
    return next;
  }

  /** Restores every bomb (rearm on the runway, respawn, match reset). */
  public resetBombs(): void {
    for (let i = 0; i < this.bombVisuals.length; i++) {
      this.bombVisualAlive[i] = true;
      this.bombVisuals[i].visible = true;
    }
  }

  public getWorldPosition(): Vec3 {
    return this.flight.pos;
  }

  public getWorldVelocity(): Vec3 {
    return this.flight.vel;
  }

  public getWorldQuaternion(): Quat {
    return this.flight.quat;
  }

  public isDestroyed(): boolean {
    return this.damage.destroyed;
  }

  private createMuzzleFlashes(): void {
    if (!sharedFlashGeo) {
      sharedFlashGeo = new THREE.ConeGeometry(0.14, 0.55, 5);
      sharedFlashGeo.rotateX(-Math.PI / 2); // tip forward along -Z
    }
    if (!sharedFlashMat) {
      sharedFlashMat = new THREE.MeshBasicMaterial({
        color: 0xffe88c,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        depthWrite: false,
      });
    }

    for (const gun of this.spec.guns) {
      const parentNode = this.nodes[this.spec.parts[gun.attachedTo].visualNodeName] ?? this.articulatedRoot;
      const flash = new THREE.Mesh(sharedFlashGeo, sharedFlashMat);
      if (gun.attachedTo === 'wing_l' || gun.attachedTo === 'wing_r') {
        const sign = gun.attachedTo === 'wing_l' ? -1 : 1;
        flash.position.set(sign * 1.55, 0.09, -1.48);
      } else {
        flash.position.set(gun.localPos[0], gun.localPos[1], gun.localPos[2] - 0.28);
      }
      flash.visible = false;
      flash.castShadow = false;
      parentNode.add(flash);
      this.muzzleFlashes.push(flash);
      this.muzzleTimers.push(0);
    }
  }

  public triggerMuzzleFlash(gunIndex: number): void {
    const mesh = this.muzzleFlashes[gunIndex];
    if (!mesh) return;
    mesh.visible = true;
    mesh.rotation.z = Math.random() * Math.PI * 2;
    this.muzzleTimers[gunIndex] = 0.032;
  }

  public updateMuzzleFlashes(dt: number): void {
    for (let i = 0; i < this.muzzleFlashes.length; i++) {
      if (this.muzzleTimers[i] > 0) {
        this.muzzleTimers[i] -= dt;
        if (this.muzzleTimers[i] <= 0) {
          this.muzzleFlashes[i].visible = false;
        }
      }
    }
  }

  private setupMaterialsAndOutlines(bp: AircraftBlueprint): void {
    this.articulatedRoot.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = this.isPlayer;
      mesh.receiveShadow = true;
      this.bodyMeshes.push(mesh);
    });

    const outlineColor = this.isPlayer ? 0x151e29 : this.team === 'blue' ? 0x3b9eff : 0xe83b35;
    const thickness = this.isPlayer ? 0.018 : 0.04;
    this.outlineMeshes = addSelectiveAircraftOutline(
      this.articulatedRoot,
      thickness,
      outlineColor,
      (mesh) => SILHOUETTE_MERGED_NAMES.has(mesh.name),
    );
    this.fuselageOutlineMesh =
      this.outlineMeshes.find((m) => m.name === 'fuselage_merged_outline') ?? null;

    if (!this.isPlayer) {
      const lodGeo = this.isParked ? bp.lodParkedGeo : bp.lodFlyingGeo;
      this.lodMesh = new THREE.Mesh(lodGeo, bp.sharedMat);
      this.lodMesh.castShadow = false;
      this.lodMesh.receiveShadow = true;
      this.lodMesh.visible = false;
      this.root.add(this.lodMesh);

      const outMat = getCachedOutlineMaterial(thickness, outlineColor);
      this.lodOutlineMesh = new THREE.Mesh(lodGeo, outMat);
      this.lodOutlineMesh.castShadow = false;
      this.lodOutlineMesh.receiveShadow = false;
      this.lodOutlineMesh.visible = false;
      this.root.add(this.lodOutlineMesh);

      this.setOutlineHighlighted(false);
      this.shadowsEnabled = false;
    }
  }

  public updateLodAndCulling(camDist: number, highlighted: boolean, quality: QualityPreset = 'high'): void {
    if (this.isPlayer) {
      this.articulatedRoot.visible = true;
      this.setShadowCasting(quality !== 'low');
      this.setOutlineHighlighted(true);
      return;
    }

    let anyDetached = false;
    for (const k of Object.keys(this.damage.parts) as PartId[]) {
      if (this.damage.parts[k].detached) {
        anyDetached = true;
        break;
      }
    }

    const lodDist = quality === 'high' ? 140 : quality === 'medium' ? 95 : 55;
    const shadowDist = quality === 'high' ? 145 : quality === 'medium' ? 90 : 0;
    const showHighlight = quality !== 'low' && !this.damage.destroyed && highlighted;
    const useLod = !anyDetached && camDist > lodDist;
    const castShadows = shadowDist > 0 && camDist < shadowDist && !this.damage.destroyed;

    if (useLod && this.lodMesh) {
      this.articulatedRoot.visible = false;
      this.lodMesh.visible = true;
      this.lodMesh.castShadow = castShadows;
      if (this.lodOutlineMesh) {
        this.lodOutlineMesh.visible = showHighlight;
      }
    } else {
      this.articulatedRoot.visible = true;
      if (this.lodMesh) this.lodMesh.visible = false;
      if (this.lodOutlineMesh) this.lodOutlineMesh.visible = false;
      this.setOutlineHighlighted(showHighlight);
      this.setShadowCasting(castShadows);
    }
  }

  private applyCockpitVisibility(): void {
    if (!this.isPlayer) return;
    const hidePilot = this.inCockpitView || this.pilotEjected;
    if (this.nodes.pilot) {
      this.nodes.pilot.visible = !hidePilot;
    }
    if (this.nodes.windscreen) {
      this.nodes.windscreen.visible = !this.inCockpitView;
    }
    if (this.nodes.windscreen_frame) {
      this.nodes.windscreen_frame.visible = !this.inCockpitView;
    }
    if (this.cockpitInterior) {
      this.cockpitInterior.group.visible = this.inCockpitView && !this.pilotEjected;
    }
    if (this.fuselageOutlineMesh) {
      this.fuselageOutlineMesh.visible = !this.inCockpitView;
    }
  }

  public setCockpitView(enabled: boolean): void {
    if (!this.isPlayer || this.inCockpitView === enabled) return;
    this.inCockpitView = enabled;
    this.applyCockpitVisibility();
  }

  public setPilotEjected(ejected: boolean): void {
    if (!this.isPlayer) return;
    this.pilotEjected = ejected;
    this.applyCockpitVisibility();
  }

  public setOutlineHighlighted(highlighted: boolean): void {
    const show = this.isPlayer ? true : highlighted;
    for (const m of this.outlineMeshes) {
      if (this.inCockpitView && m === this.fuselageOutlineMesh) {
        m.visible = false;
      } else {
        m.visible = show;
      }
    }
    if (this.lodOutlineMesh && this.lodMesh?.visible) {
      this.lodOutlineMesh.visible = show;
    }
  }

  public setShadowCasting(enabled: boolean): void {
    if (this.shadowsEnabled === enabled) return;
    this.shadowsEnabled = enabled;
    for (const m of this.bodyMeshes) {
      if (m === this.propBlurMesh) continue;
      m.castShadow = enabled;
    }
  }

  private bindNodes(): void {
    for (const n of PRESERVED_NODES) {
      // Prop blades are internal to the propeller node (bindNodes hides the
      // raw -1 blade). Keep them out of this.nodes so reset()/repairAndReload()
      // do not force it visible again.
      if (n === 'prop_blade_1' || n === 'prop_blade_-1') continue;
      const found = this.articulatedRoot.getObjectByName(n);
      if (found) this.nodes[n] = found;
    }
    this.propMesh = this.nodes.propeller ?? null;
    // Templates ship two blades (one + mirrored). The I-153 really flew a
    // two-blade prop; the fighters use three, so clone the missing blades and
    // space the whole set evenly. Runs once per entity on its own clone.
    if (this.propMesh) {
      const bladeCount = this.spec.propBlades ?? 3;
      const blade1 = this.propMesh.getObjectByName('prop_blade_1');
      const bladeM1 = this.propMesh.getObjectByName('prop_blade_-1');
      if (blade1) {
        const baseAngle = blade1.rotation.z;
        const step = (Math.PI * 2) / bladeCount;
        if (bladeM1) bladeM1.visible = false;
        for (let i = 2; i < bladeCount; i++) {
          const name = `prop_blade_${i}`;
          let blade = this.propMesh.getObjectByName(name);
          if (!blade) {
            blade = blade1.clone(true);
            blade.name = name;
            this.propMesh.add(blade);
          }
          blade.visible = true;
          blade.rotation.z = baseAngle + step * i;
        }
        // A two-blade prop has no clone to make: reveal the mirrored blade and
        // put it exactly opposite blade 1.
        if (bladeCount === 2 && bladeM1) {
          bladeM1.visible = true;
          bladeM1.rotation.z = baseAngle + Math.PI;
        }
      }
    }
    const pb = this.nodes.prop_blur;
    if (pb) {
      pb.traverse((c) => {
        if ((c as THREE.Mesh).isMesh && !this.propBlurMesh) {
          this.propBlurMesh = c as THREE.Mesh;
        }
      });
    }
    if (this.propBlurMesh) {
      // Per-entity material clone so RPM-driven opacity stays independent
      this.propBlurMesh.material = (this.propBlurMesh.material as THREE.Material).clone();
      this.propBlurMesh.castShadow = false;
      this.propBlurMesh.receiveShadow = false;
      this.propBlurMesh.renderOrder = 6;
    }
    if (this.nodes.gear_l) this.gearLBaseRotZ = this.nodes.gear_l.rotation.z;
    if (this.nodes.gear_r) this.gearRBaseRotZ = this.nodes.gear_r.rotation.z;
    if (this.nodes.flap_l) {
      this.flapLBaseRotX = this.nodes.flap_l.rotation.x;
    }
    if (this.nodes.flap_r) {
      this.flapRBaseRotX = this.nodes.flap_r.rotation.x;
    }
  }

  public reset(pos: Vec3, yawRad: number, initialSpeedMs: number, gearDown: boolean): void {
    this.flight = createFlightState(this.id, pos, yawRad, initialSpeedMs, gearDown, this.spec);
    this.damage = createDamageState(this.spec);
    this.guns = createGunRuntimes(this.spec);
    this.pilotEjected = false;
    for (const key of Object.keys(this.nodes)) {
      this.nodes[key].visible = true;
    }
    this.resetBombs();
    this.root.visible = true;
    this.articulatedRoot.visible = true;
    if (this.lodMesh) this.lodMesh.visible = false;
    if (this.lodOutlineMesh) this.lodOutlineMesh.visible = false;
    this.applyCockpitVisibility();
    this.syncVisuals();
  }

  public repairAndReload(): void {
    this.damage = createDamageState(this.spec);
    this.guns = createGunRuntimes(this.spec);
    this.pilotEjected = false;
    this.flight.fuelSec = this.flight.maxFuelSec;
    this.flight.engineTempC = 74;
    this.flight.oilTempC = 62;
    this.flight.wepTemp = 0;
    this.flight.gStamina = 1;
    this.flight.gBlackout = 0;
    this.flight.gLocActive = false;
    this.flight.flapsDamaged = false;
    for (const key of Object.keys(this.nodes)) {
      this.nodes[key].visible = true;
    }
    this.resetBombs();
    this.applyCockpitVisibility();
  }

  public handleDamageEvents(events: DamageEvent[], debris: DebrisSystem): void {
    if (events.length === 0) return;
    // Ensure articulated hierarchy is active if a part just detached while in LOD1
    if (!this.articulatedRoot.visible) {
      this.articulatedRoot.visible = true;
      if (this.lodMesh) this.lodMesh.visible = false;
      if (this.lodOutlineMesh) this.lodOutlineMesh.visible = false;
    }
    this.root.position.set(this.flight.pos.x, this.flight.pos.y, this.flight.pos.z);
    this.root.quaternion.set(this.flight.quat.x, this.flight.quat.y, this.flight.quat.z, this.flight.quat.w);
    this.root.updateMatrixWorld(true);

    for (const ev of events) {
      if (!ev.wasDetached) continue;
      const nodeName = this.spec.parts[ev.partId]?.visualNodeName;
      const node = nodeName ? this.nodes[nodeName] : undefined;
      if (node && node.visible) {
        const localKick =
          ev.partId === 'wing_l'
            ? { x: -5.5, y: 2.5, z: 4.0 }
            : ev.partId === 'wing_r'
              ? { x: 5.5, y: 2.5, z: 4.0 }
              : ev.partId === 'propeller'
                ? { x: 0, y: 2.0, z: -3.0 }
                : { x: (Math.random() - 0.5) * 4, y: 3.2, z: 6.0 };
        const worldKick = qRotateVec(this.flight.quat, localKick);
        debris.spawnFromPart(node, this.flight.vel, worldKick);
      }
    }
  }

  public syncVisuals(alpha = 1, dt = 1 / 60): void {
    const a = clamp(alpha, 0, 1);
    const rx = lerp(this.flight.prevPos.x, this.flight.pos.x, a);
    const ry = lerp(this.flight.prevPos.y, this.flight.pos.y, a);
    const rz = lerp(this.flight.prevPos.z, this.flight.pos.z, a);
    const rq = qSlerp(this.flight.prevQuat, this.flight.quat, a);

    this.root.position.set(rx, ry, rz);
    this.root.quaternion.set(rq.x, rq.y, rq.z, rq.w);

    if (!this.articulatedRoot.visible) return;

    for (const partId of Object.keys(this.spec.parts) as PartId[]) {
      const pSpec = this.spec.parts[partId];
      if (partId === 'fuselage' || pSpec.internal) continue;
      const node = this.nodes[pSpec.visualNodeName];
      if (node) {
        node.visible = !this.damage.parts[partId].detached;
      }
    }

    // Bombs follow their rack's wing: a detached wing must not keep its bombs.
    const racks = this.spec.bombs;
    if (racks && this.bombVisuals.length > 0) {
      for (let i = 0; i < this.bombVisuals.length; i++) {
        if (!this.bombVisualAlive[i]) continue;
        const rack = racks[this.bombRackOfVisual[i]];
        const wingDetached =
          rack.attachedTo === 'wing_l'
            ? this.damage.parts.wing_l.detached
            : rack.attachedTo === 'wing_r'
              ? this.damage.parts.wing_r.detached
              : false;
        this.bombVisuals[i].visible = !wingDetached;
      }
    }

    const propDamaged = this.damage.parts.propeller.detached;
    if (this.propMesh) {
      this.propMesh.rotation.z = this.flight.propAngle;
      // Solid blades crossfade out as RPM rises; the blur disc takes over
      this.propMesh.visible = !propDamaged && this.flight.rpm < 0.85;
    }
    if (this.propBlurMesh) {
      const blurT = THREE.MathUtils.clamp((this.flight.rpm - 0.35) / 0.45, 0, 1);
      const mat = this.propBlurMesh.material as THREE.MeshBasicMaterial;
      if (mat) mat.opacity = 0.85 * blurT;
      this.propBlurMesh.rotation.z = this.flight.propAngle * 0.35;
      this.propBlurMesh.visible = !propDamaged && !this.isParked && blurT > 0.02;
    }

    const maxAil = 0.42;
    const maxElev = 0.45;
    const maxRud = 0.48;
    const maxFlap = 1.02;

    if (this.nodes.aileron_l) {
      this.nodes.aileron_l.rotation.x = this.flight.aileronDeflect * maxAil;
    }
    if (this.nodes.aileron_r) {
      this.nodes.aileron_r.rotation.x = -this.flight.aileronDeflect * maxAil;
    }
    if (this.nodes.flap_l) {
      this.nodes.flap_l.visible = !this.flight.flapsDamaged && !this.damage.parts.wing_l.detached;
      this.nodes.flap_l.rotation.x = this.flapLBaseRotX + this.flight.flapsPos * maxFlap;
    }
    if (this.nodes.flap_r) {
      this.nodes.flap_r.visible = !this.flight.flapsDamaged && !this.damage.parts.wing_r.detached;
      this.nodes.flap_r.rotation.x = this.flapRBaseRotX + this.flight.flapsPos * maxFlap;
    }
    if (this.nodes.elevator_l) {
      this.nodes.elevator_l.rotation.x = -this.flight.elevatorDeflect * maxElev;
    }
    if (this.nodes.elevator_r) {
      this.nodes.elevator_r.rotation.x = -this.flight.elevatorDeflect * maxElev;
    }
    if (this.nodes.rudder) {
      this.nodes.rudder.rotation.y = this.flight.rudderDeflect * maxRud;
    }

    const retractAngle = (1 - this.flight.gearPos) * 1.48;
    if (this.nodes.gear_l) {
      this.nodes.gear_l.rotation.z = this.gearLBaseRotZ + retractAngle;
    }
    if (this.nodes.gear_r) {
      this.nodes.gear_r.rotation.z = this.gearRBaseRotZ - retractAngle;
    }
    if (this.cockpitInterior?.group.visible) {
      this.cockpitInterior.update(this.flight, dt, this.damage.engineDead);
    }
  }
}
