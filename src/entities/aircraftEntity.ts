import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AircraftSpec, PartId } from '../data/aircraft';
import { QualityPreset } from '../input/settings';
import { BaseVehicleEntity } from './baseVehicleEntity';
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

let cachedI16Scene: THREE.Group | null = null;
let loadingPromise: Promise<THREE.Group> | null = null;
let sharedFlashGeo: THREE.ConeGeometry | null = null;
let sharedFlashMat: THREE.MeshBasicMaterial | null = null;

const PRESERVED_NODES = new Set([
  'fuselage',
  'propeller',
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

function getOptimizedAircraftBlueprint(templateScene: THREE.Group, livery: LiverySpec): AircraftBlueprint {
  const existing = blueprintCache.get(livery.id);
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
      // Keep prop blur mesh directly for dynamic RPM opacity
      const collectBlur = (o: THREE.Object3D) => {
        if ((o as THREE.Mesh).isMesh) {
          const m = o as THREE.Mesh;
          const clone = new THREE.Mesh(m.geometry, (m.material as THREE.MeshStandardMaterial).clone());
          clone.name = m.name;
          clone.position.copy(m.position);
          clone.quaternion.copy(m.quaternion);
          clone.scale.copy(m.scale);
          clone.castShadow = false;
          clone.receiveShadow = false;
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

  const lodFlyingGeo = buildLowPolyI16LodGeo(livery, false);
  const lodParkedGeo = buildLowPolyI16LodGeo(livery, true);
  for (const g of parkedGeos) g.dispose();

  const bp: AircraftBlueprint = {
    articulatedTemplate,
    lodFlyingGeo,
    lodParkedGeo,
    sharedMat,
  };
  blueprintCache.set(livery.id, bp);
  return bp;
}

export async function preloadI16Model(modelPath: string): Promise<THREE.Group> {
  if (cachedI16Scene) return cachedI16Scene;
  if (!loadingPromise) {
    const loader = new GLTFLoader();
    loadingPromise = new Promise((resolve, reject) => {
      loader.load(
        modelPath,
        (gltf) => {
          cachedI16Scene = gltf.scene;
          resolve(gltf.scene);
        },
        undefined,
        reject,
      );
    });
  }
  return loadingPromise;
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
  private flapLBaseY = -0.75;
  private flapRBaseY = -0.75;
  private flapLBaseRotX = 0;
  private flapRBaseRotX = 0;
  private muzzleFlashes: THREE.Mesh[] = [];
  private muzzleTimers: number[] = [];
  private outlineMeshes: THREE.Mesh[] = [];
  private bodyMeshes: THREE.Mesh[] = [];
  private shadowsEnabled = true;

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

    this.flight = createFlightState(id, pos, yawRad, initialSpeedMs, gearDown);
    this.damage = createDamageState(spec);
    this.guns = createGunRuntimes(spec);

    const bp = getOptimizedAircraftBlueprint(templateScene, livery);
    this.articulatedRoot = bp.articulatedTemplate.clone(true);
    this.root.add(this.articulatedRoot);

    this.setupMaterialsAndOutlines(bp);
    this.bindNodes();
    this.createMuzzleFlashes();
    this.syncVisuals();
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
        color: 0xffe074,
        transparent: true,
        opacity: 0.9,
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

  public setOutlineHighlighted(highlighted: boolean): void {
    const show = this.isPlayer ? true : highlighted;
    for (const m of this.outlineMeshes) {
      m.visible = show;
    }
    if (this.lodOutlineMesh && this.lodMesh?.visible) {
      this.lodOutlineMesh.visible = show;
    }
  }

  public setShadowCasting(enabled: boolean): void {
    if (this.shadowsEnabled === enabled) return;
    this.shadowsEnabled = enabled;
    for (const m of this.bodyMeshes) {
      m.castShadow = enabled;
    }
  }

  private bindNodes(): void {
    for (const n of PRESERVED_NODES) {
      const found = this.articulatedRoot.getObjectByName(n);
      if (found) this.nodes[n] = found;
    }
    this.propMesh = this.nodes.propeller ?? null;
    const pb = this.nodes.prop_blur;
    if (pb) {
      pb.traverse((c) => {
        if ((c as THREE.Mesh).isMesh && !this.propBlurMesh) {
          this.propBlurMesh = c as THREE.Mesh;
        }
      });
    }
    if (this.nodes.gear_l) this.gearLBaseRotZ = this.nodes.gear_l.rotation.z;
    if (this.nodes.gear_r) this.gearRBaseRotZ = this.nodes.gear_r.rotation.z;
    if (this.nodes.flap_l) {
      this.flapLBaseY = this.nodes.flap_l.position.y;
      this.flapLBaseRotX = this.nodes.flap_l.rotation.x;
    }
    if (this.nodes.flap_r) {
      this.flapRBaseY = this.nodes.flap_r.position.y;
      this.flapRBaseRotX = this.nodes.flap_r.rotation.x;
    }
  }

  public reset(pos: Vec3, yawRad: number, initialSpeedMs: number, gearDown: boolean): void {
    this.flight = createFlightState(this.id, pos, yawRad, initialSpeedMs, gearDown);
    this.damage = createDamageState(this.spec);
    this.guns = createGunRuntimes(this.spec);
    for (const key of Object.keys(this.nodes)) {
      this.nodes[key].visible = true;
    }
    this.root.visible = true;
    this.articulatedRoot.visible = true;
    if (this.lodMesh) this.lodMesh.visible = false;
    if (this.lodOutlineMesh) this.lodOutlineMesh.visible = false;
    this.syncVisuals();
  }

  public repairAndReload(): void {
    this.damage = createDamageState(this.spec);
    this.guns = createGunRuntimes(this.spec);
    this.flight.fuelSec = this.flight.maxFuelSec;
    this.flight.engineTempC = 74;
    this.flight.oilTempC = 62;
    this.flight.wepTemp = 0;
    this.flight.flapsDamaged = false;
    for (const key of Object.keys(this.nodes)) {
      this.nodes[key].visible = true;
    }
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

  public syncVisuals(alpha = 1): void {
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

    if (this.propMesh) {
      this.propMesh.rotation.z = this.flight.propAngle;
      this.propMesh.visible = !this.damage.parts.propeller.detached;
    }
    if (this.propBlurMesh) {
      const showBlur = !this.damage.parts.propeller.detached && !this.isParked && this.flight.rpm > 0.35;
      this.propBlurMesh.visible = showBlur;
      const mat = this.propBlurMesh.material as THREE.MeshStandardMaterial;
      if (mat && 'opacity' in mat) {
        mat.opacity = Math.max(0, (this.flight.rpm - 0.3) * 0.32);
      }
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
      this.nodes.flap_l.position.y = this.flapLBaseY - this.flight.flapsPos * 0.085;
    }
    if (this.nodes.flap_r) {
      this.nodes.flap_r.visible = !this.flight.flapsDamaged && !this.damage.parts.wing_r.detached;
      this.nodes.flap_r.rotation.x = this.flapRBaseRotX + this.flight.flapsPos * maxFlap;
      this.nodes.flap_r.position.y = this.flapRBaseY - this.flight.flapsPos * 0.085;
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
  }
}
