import * as THREE from 'three';
import { GroundVehicleSpec, VehicleTeam } from '../data/vehicleTypes';
import { DamageEvent } from '../physics/damage';
import { DebrisSystem } from '../physics/debris';
import { Quat, Vec3, clamp, lerp, qNorm } from '../physics/math';
import { BaseVehicleEntity } from './baseVehicleEntity';
import { getProceduralGroundTemplate } from './proceduralGroundVehicles';

const TURRET_NODE_RE = /^turret(?:_\d+)?$/;
const BARREL_NODE_RE = /^barrel(?:_\d+)?$/;

export interface DrivableSurfaceSample {
  height: number;
  normal: Vec3;
  surface: 'runway' | 'bridge' | 'asphalt' | 'dirt' | 'grass' | 'water';
  drivable: boolean;
}

export interface GroundVehicleInput {
  throttle: number; // -1 (reverse) .. +1 (forward)
  steer: number; // -1 (left) .. +1 (right)
  turretAimYawRad: number; // world yaw target
  gunElevationRad: number; // pitch target
  brake: number; // 0..1
}

export interface GroundVehicleState {
  id: string;
  pos: Vec3;
  prevPos: Vec3;
  vel: Vec3;
  quat: Quat;
  prevQuat: Quat;
  headingRad: number;
  speedMs: number;
  turretYawRelRad: number;
  gunElevationRad: number;
  trackDistanceM: number;
  hp: number;
  maxHp: number;
  destroyed: boolean;
}

export function createGroundVehicleState(
  id: string,
  spec: GroundVehicleSpec,
  pos: Vec3,
  headingRad: number,
): GroundVehicleState {
  const halfYaw = headingRad * 0.5;
  const quat: Quat = { x: 0, y: Math.sin(halfYaw), z: 0, w: Math.cos(halfYaw) };
  return {
    id,
    pos: { ...pos },
    prevPos: { ...pos },
    vel: { x: 0, y: 0, z: 0 },
    quat,
    prevQuat: { ...quat },
    headingRad,
    speedMs: 0,
    turretYawRelRad: 0,
    gunElevationRad: 0,
    trackDistanceM: 0,
    hp: 300 + spec.armorFrontMm * 6,
    maxHp: 300 + spec.armorFrontMm * 6,
    destroyed: false,
  };
}

/**
 * Computes a quaternion that aligns +Y with terrain surface normal while preserving tank forward heading.
 */
function alignTankQuat(headingRad: number, surfaceNormal: Vec3): Quat {
  const fx = -Math.sin(headingRad);
  const fz = -Math.cos(headingRad);
  // Orthogonalize forward vector onto surface plane
  const dot = fx * surfaceNormal.x + fz * surfaceNormal.z;
  let ux = fx - surfaceNormal.x * dot;
  let uy = -surfaceNormal.y * dot;
  let uz = fz - surfaceNormal.z * dot;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen;
  uy /= uLen;
  uz /= uLen;

  // right = cross(forward, up)
  let rx = uy * surfaceNormal.z - uz * surfaceNormal.y;
  let ry = uz * surfaceNormal.x - ux * surfaceNormal.z;
  let rz = ux * surfaceNormal.y - uy * surfaceNormal.x;
  const rLen = Math.hypot(rx, ry, rz) || 1;
  rx /= rLen;
  ry /= rLen;
  rz /= rLen;

  const m = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(rx, ry, rz),
    new THREE.Vector3(surfaceNormal.x, surfaceNormal.y, surfaceNormal.z),
    new THREE.Vector3(-ux, -uy, -uz),
  );
  const q = new THREE.Quaternion().setFromRotationMatrix(m);
  return qNorm({ x: q.x, y: q.y, z: q.z, w: q.w });
}

export function stepGroundVehiclePhysics(
  state: GroundVehicleState,
  spec: GroundVehicleSpec,
  input: GroundVehicleInput,
  dt: number,
  surfaceQuery: (x: number, z: number) => DrivableSurfaceSample,
): void {
  if (dt <= 0) return;
  state.prevPos = { ...state.pos };
  state.prevQuat = { ...state.quat };

  if (state.destroyed) {
    state.speedMs = lerp(state.speedMs, 0, 1 - Math.exp(-4 * dt));
    state.vel = { x: 0, y: 0, z: 0 };
    return;
  }

  const maxFwdMs = spec.maxSpeedKmh / 3.6;
  const maxRevMs = -spec.reverseSpeedKmh / 3.6;
  const thr = clamp(input.throttle, -1, 1);
  const steer = clamp(input.steer, -1, 1);
  const turnRadSec = (spec.turnRateDegPerSec * Math.PI) / 180;

  // Turn rate scales cleanly (pivot turn slower than rolling turn)
  const turnFactor = Math.abs(state.speedMs) > 1.2 ? 1.0 : 0.72;
  state.headingRad -= steer * turnRadSec * turnFactor * dt;

  const curSample = surfaceQuery(state.pos.x, state.pos.z);
  const fwdX = -Math.sin(state.headingRad);
  const fwdZ = -Math.cos(state.headingRad);

  // Slope component along tank heading
  const slopeSin = clamp(-(fwdX * curSample.normal.x + fwdZ * curSample.normal.z), -0.8, 0.8);
  const maxClimbSin = Math.sin((spec.maxClimbSlopeDeg * Math.PI) / 180);

  const surfaceMul =
    curSample.surface === 'asphalt' || curSample.surface === 'bridge' || curSample.surface === 'runway'
      ? 1.0
      : curSample.surface === 'dirt'
        ? 0.92
        : 0.78;
  const desiredSpeed =
    input.brake > 0.2
      ? 0
      : (thr >= 0 ? thr * maxFwdMs : thr * Math.abs(maxRevMs)) * surfaceMul * (1 - Math.max(0, slopeSin) * 0.45);

  const accelRate = input.brake > 0.2 ? 14.0 : Math.abs(thr) > 0.05 ? 6.5 : 4.2;
  state.speedMs = lerp(state.speedMs, desiredSpeed, 1 - Math.exp(-accelRate * dt));

  if (slopeSin > maxClimbSin && state.speedMs > 0) {
    state.speedMs *= Math.exp(-6 * dt);
  }

  const nextX = state.pos.x + fwdX * state.speedMs * dt;
  const nextZ = state.pos.z + fwdZ * state.speedMs * dt;
  const nextSample = surfaceQuery(nextX, nextZ);

  // Prevent driving into open deep ocean (still crosses bridges smoothly!)
  if (nextSample.drivable || curSample.height <= 0.1) {
    state.pos.x = nextX;
    state.pos.z = nextZ;
  } else {
    state.speedMs = 0;
  }

  const settled = surfaceQuery(state.pos.x, state.pos.z);
  state.pos.y = settled.height;
  state.vel = {
    x: fwdX * state.speedMs,
    y: 0,
    z: fwdZ * state.speedMs,
  };
  state.trackDistanceM += Math.abs(state.speedMs) * dt;
  state.quat = alignTankQuat(state.headingRad, settled.normal);

  // Turret traverse toward target relative yaw + gun elevation clamp
  const turretMaxStep = ((spec.turretTraverseDegPerSec * Math.PI) / 180) * dt;
  let desiredRelYaw = input.turretAimYawRad - state.headingRad;
  while (desiredRelYaw > Math.PI) desiredRelYaw -= Math.PI * 2;
  while (desiredRelYaw < -Math.PI) desiredRelYaw += Math.PI * 2;
  let yawDiff = desiredRelYaw - state.turretYawRelRad;
  while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
  while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
  state.turretYawRelRad += clamp(yawDiff, -turretMaxStep, turretMaxStep);

  const minElev = (spec.gunElevationMinDeg * Math.PI) / 180;
  const maxElev = (spec.gunElevationMaxDeg * Math.PI) / 180;
  state.gunElevationRad = lerp(
    state.gunElevationRad,
    clamp(input.gunElevationRad, minElev, maxElev),
    1 - Math.exp(-8 * dt),
  );
}

/**
 * Extensible Ground Vehicle Entity (Tank / Armored Car / SPAA) inheriting BaseVehicleEntity.
 * Ready to bind any Blender .glb hierarchy (`hull`, `turret`, `barrel`) in upcoming combined-arms updates.
 */
export class GroundVehicleEntity extends BaseVehicleEntity<GroundVehicleSpec> {
  public state: GroundVehicleState;
  private readonly initialPos: Vec3;
  private readonly initialHeading: number;
  private readonly turretNodes: THREE.Object3D[] = [];
  private readonly barrelNodes: THREE.Object3D[] = [];

  constructor(
    id: string,
    spec: GroundVehicleSpec,
    pos: Vec3,
    headingRad: number,
    team: VehicleTeam = 'blue',
    visualTemplate?: THREE.Group,
  ) {
    super(id, spec, team);
    this.initialPos = { ...pos };
    this.initialHeading = headingRad;
    this.state = createGroundVehicleState(id, spec, pos, headingRad);

    // Explicit GLB template wins; otherwise use the procedural toy model
    // (BT-7, T-28, T-35, GAZ-AAA 4M) when the spec declares one.
    const template = visualTemplate ?? getProceduralGroundTemplate(spec) ?? undefined;
    if (template) {
      const clone = template.clone(true);
      this.root.add(clone);
    }
    // Multi-turret vehicles expose turret / turret_2..N + barrel / barrel_2..N
    this.root.traverse((o) => {
      if (TURRET_NODE_RE.test(o.name)) this.turretNodes.push(o);
      else if (BARREL_NODE_RE.test(o.name)) this.barrelNodes.push(o);
    });
    this.syncVisuals(1);
  }

  /** Number of traversing turret nodes bound to the model (1..5). */
  public get turretNodeCount(): number {
    return this.turretNodes.length;
  }

  /** Named turret nodes, main turret first. */
  public getTurretNodes(): readonly THREE.Object3D[] {
    return this.turretNodes;
  }

  /** Named gun cradle nodes, main gun first. */
  public getBarrelNodes(): readonly THREE.Object3D[] {
    return this.barrelNodes;
  }

  public getWorldPosition(): Vec3 {
    return this.state.pos;
  }

  public getWorldVelocity(): Vec3 {
    return this.state.vel;
  }

  public getWorldQuaternion(): Quat {
    return this.state.quat;
  }

  public isDestroyed(): boolean {
    return this.state.destroyed;
  }

  public step(
    input: GroundVehicleInput,
    dt: number,
    surfaceQuery: (x: number, z: number) => DrivableSurfaceSample,
  ): void {
    stepGroundVehiclePhysics(this.state, this.spec, input, dt, surfaceQuery);
  }

  public syncVisuals(alpha = 1): void {
    const a = clamp(alpha, 0, 1);
    this.root.position.set(
      lerp(this.state.prevPos.x, this.state.pos.x, a),
      lerp(this.state.prevPos.y, this.state.pos.y, a),
      lerp(this.state.prevPos.z, this.state.pos.z, a),
    );
    this.root.quaternion.set(this.state.quat.x, this.state.quat.y, this.state.quat.z, this.state.quat.w);
    for (const t of this.turretNodes) t.rotation.y = this.state.turretYawRelRad;
    for (const g of this.barrelNodes) g.rotation.x = this.state.gunElevationRad;
  }

  public updateLodAndCulling(distM: number, _showHighlight: boolean): void {
    this.root.visible = distM < 3200;
  }

  public handleDamageEvents(events: DamageEvent[], _debris: DebrisSystem): void {
    for (const ev of events) {
      const dmg = ev.severity === 'fatal' ? this.state.maxHp : ev.severity === 'critical' ? 75 : 18;
      this.state.hp = Math.max(0, this.state.hp - dmg);
      if (this.state.hp <= 0) {
        this.state.destroyed = true;
      }
    }
  }

  public repairAndReload(): void {
    this.state = createGroundVehicleState(this.id, this.spec, this.initialPos, this.initialHeading);
  }
}
