import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AircraftSpec, PartId } from '../data/aircraft';
import { LiverySpec } from '../data/liveries';
import { FlightState, createFlightState } from '../physics/aerodynamics';
import { GunRuntime, createGunRuntimes } from '../physics/ballistics';
import { DamageEvent, DamageModelState, createDamageState } from '../physics/damage';
import { DebrisSystem } from '../physics/debris';
import { Vec3, clamp, lerp, qRotateVec, qSlerp } from '../physics/math';
import { addSelectiveAircraftOutline, applyToyToonShader } from '../render/toonPbrMaterial';

let cachedI16Scene: THREE.Group | null = null;
let loadingPromise: Promise<THREE.Group> | null = null;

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

export class AircraftEntity {
  public readonly id: string;
  public readonly spec: AircraftSpec;
  public readonly livery: LiverySpec;
  public readonly root: THREE.Group;

  public flight: FlightState;
  public damage: DamageModelState;
  public guns: GunRuntime[];
  public isPlayer: boolean;
  public isParked: boolean;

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
  ) {
    this.id = id;
    this.spec = spec;
    this.livery = livery;
    this.isPlayer = isPlayer;
    this.isParked = isParked;

    this.flight = createFlightState(id, pos, yawRad, initialSpeedMs, gearDown);
    this.damage = createDamageState(spec);
    this.guns = createGunRuntimes(spec);

    this.root = templateScene.clone(true);
    this.applyLiveryAndShader();
    this.bindNodes();
    this.createMuzzleFlashes();
    this.syncVisuals();
  }

  private createMuzzleFlashes(): void {
    const flashGeo = new THREE.ConeGeometry(0.14, 0.55, 6);
    flashGeo.rotateX(-Math.PI / 2); // tip forward along -Z
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xffe074,
      transparent: true,
      opacity: 0.9,
      toneMapped: false,
      depthWrite: false,
    });

    for (const gun of this.spec.guns) {
      const parentNode = this.nodes[this.spec.parts[gun.attachedTo].visualNodeName] ?? this.root;
      const flash = new THREE.Mesh(flashGeo, flashMat);
      // Position at barrel muzzle in parent's local coordinates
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

  private applyLiveryAndShader(): void {
    const matMap = new Map<string, THREE.Material>();

    this.root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      const swapOne = (m: THREE.Material): THREE.Material => {
        if (matMap.has(m.name)) return matMap.get(m.name)!;
        const std = (m as THREE.MeshStandardMaterial).clone();
        if (m.name === 'Mat_BodyTop') std.color.setHex(this.livery.bodyTopHex);
        else if (m.name === 'Mat_BodyBottom') std.color.setHex(this.livery.bodyBottomHex);
        else if (m.name === 'Mat_Accent') std.color.setHex(this.livery.accentHex);
        else if (m.name === 'Mat_StarRed') std.color.setHex(this.livery.starRedHex);
        else if (m.name === 'Mat_StarBorder') std.color.setHex(this.livery.starBorderHex);

        if (!std.transparent) {
          applyToyToonShader(std, 0xffe4b8, 0.25);
        }
        matMap.set(m.name, std);
        return std;
      };

      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map(swapOne);
      } else if (mesh.material) {
        mesh.material = swapOne(mesh.material);
      }
    });

    this.outlineMeshes = addSelectiveAircraftOutline(
      this.root,
      this.isPlayer ? 0.018 : 0.042,
      this.isPlayer ? 0x151e29 : 0xe83b35,
    );
    if (!this.isPlayer) {
      this.setOutlineHighlighted(false);
    }
  }

  public setOutlineHighlighted(highlighted: boolean): void {
    const show = this.isPlayer ? true : highlighted;
    for (const m of this.outlineMeshes) {
      m.visible = show;
    }
  }

  private bindNodes(): void {
    const names = [
      'fuselage',
      'pilot',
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
    ];
    for (const n of names) {
      const found = this.root.getObjectByName(n);
      if (found) this.nodes[n] = found;
    }
    this.propMesh = this.nodes.propeller ?? null;
    const pb = this.nodes.prop_blur;
    if (pb) {
      // Find underlying mesh inside prop_blur node or itself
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
    // Sync world matrix BEFORE cloning detached parts so debris spawns at exact current 3D position!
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

    // Sync detached part visibility
    for (const partId of Object.keys(this.spec.parts) as PartId[]) {
      if (partId === 'fuselage') continue;
      const nodeName = this.spec.parts[partId].visualNodeName;
      const node = this.nodes[nodeName];
      if (node) {
        node.visible = !this.damage.parts[partId].detached;
      }
    }

    // Propeller spin & RPM-driven blur disc
    if (this.propMesh) {
      this.propMesh.rotation.z = this.flight.propAngle;
      // Hide solid blades slightly at high RPM or blend with blur disc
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

    // Control surface animations (flaps deploy deeply and clearly in Combat & Landing stages!)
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

    // Retractable landing gear rotation inward into belly
    const retractAngle = (1 - this.flight.gearPos) * 1.48;
    if (this.nodes.gear_l) {
      this.nodes.gear_l.rotation.z = this.gearLBaseRotZ + retractAngle;
    }
    if (this.nodes.gear_r) {
      this.nodes.gear_r.rotation.z = this.gearRBaseRotZ - retractAngle;
    }
  }
}
