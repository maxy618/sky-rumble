import * as THREE from 'three';
import { Quat, Vec3, clamp, lerp, qRotateVec } from '../physics/math';
import { getSharedToyMaterial } from '../render/toonPbrMaterial';

export type EjectionPhase = 'idle' | 'leap' | 'chute' | 'landed';

/**
 * War Thunder-style pilot ejection & animated parachute descent system.
 * Always uses a 3rd-person trailing camera on the pilot (whatever camera mode
 * was active before bailing out), before smoothly returning to Allied runway.
 */
export class PilotEjectionSystem {
  public readonly group = new THREE.Group();
  private readonly pilotGroup = new THREE.Group();
  private readonly chuteGroup = new THREE.Group();

  public active = false;
  public phase: EjectionPhase = 'idle';
  public phaseTimer = 0;
  public totalTimer = 0;
  public chuteOpen = 0;

  private readonly pos = new THREE.Vector3();
  private readonly vel = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();
  private readonly tmpTargetPos = new THREE.Vector3();
  private readonly tmpTargetLook = new THREE.Vector3();
  private finished = false;
  private swayTime = 0;
  // Free-orbit camera offsets driven by the mouse while ejecting (user
  // request): orbitYaw swings the trailing camera around the pilot,
  // orbitPitch raises/lowers it. Reset on every trigger.
  private orbitYaw = 0;
  private orbitPitch = 0;

  constructor(scene: THREE.Scene) {
    this.group.visible = false;

    const leatherMat = getSharedToyMaterial({ color: 0x5c3a24, roughness: 0.72 });
    const skinMat = getSharedToyMaterial({ color: 0xe8b994, roughness: 0.65 });
    const goggleMat = getSharedToyMaterial({ color: 0x3b4958, roughness: 0.25, metalness: 0.4 });
    const scarfMat = getSharedToyMaterial({ color: 0xf4f1e6, roughness: 0.6 });
    const suitMat = getSharedToyMaterial({ color: 0x3d4d3a, roughness: 0.75 });

    // Compact stylized pilot figure
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.64, 0.28), leatherMat);
    torso.position.y = 0.0;
    const legL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.56, 0.20), suitMat);
    legL.position.set(-0.13, -0.58, 0);
    const legR = legL.clone();
    legR.position.x = 0.13;
    const armL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.52, 0.16), leatherMat);
    armL.position.set(-0.32, 0.08, 0);
    armL.rotation.z = 0.28;
    const armR = armL.clone();
    armR.position.x = 0.32;
    armR.rotation.z = -0.28;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), skinMat);
    head.position.y = 0.49;
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.195, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), leatherMat);
    helmet.position.y = 0.50;
    const goggles = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.075, 0.08), goggleMat);
    goggles.position.set(0, 0.52, -0.17);
    const scarf = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.16, 0.08, 10), scarfMat);
    scarf.position.y = 0.32;

    // Parachute pack worn on the back (visible from the first frame, not
    // just after canopy deploy): canvas rucksack + straps over shoulders.
    const packMat = getSharedToyMaterial({ color: 0x8a7f5c, roughness: 0.85 });
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.5, 0.16), packMat);
    pack.position.set(0, 0.02, 0.22); // behind torso (+Z is the pilot's back)
    pack.castShadow = true;
    const packFlap = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.14, 0.18), packMat);
    packFlap.position.set(0, 0.3, 0.22);
    const strapMat = getSharedToyMaterial({ color: 0x5c5340, roughness: 0.85 });
    const strapL = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.42, 0.03), strapMat);
    strapL.position.set(-0.14, 0.08, -0.155);
    strapL.rotation.x = 0.12;
    const strapR = strapL.clone();
    strapR.position.x = 0.14;
    this.pilotGroup.add(torso, legL, legR, armL, armR, head, helmet, goggles, scarf, pack, packFlap, strapL, strapR);
    this.group.add(this.pilotGroup);

    // Parachute canopy + shroud risers anchored cleanly at shoulders
    this.chuteGroup.position.set(0, 0.3, 0.1); // risers converge at the shoulders/backpack top
    this.chuteGroup.scale.setScalar(0.01);
    this.chuteGroup.visible = false;

    const canopyGeo = new THREE.SphereGeometry(3.4, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.46);
    const canopyMat = getSharedToyMaterial({
      color: 0xf6f3ea,
      roughness: 0.72,
      side: THREE.DoubleSide,
    });
    const canopy = new THREE.Mesh(canopyGeo, canopyMat);
    canopy.position.y = 3.2;
    canopy.castShadow = true;
    this.chuteGroup.add(canopy);

    const stripeMat = getSharedToyMaterial({
      color: 0xd9483b,
      roughness: 0.68,
      side: THREE.DoubleSide,
    });
    const ventCap = new THREE.Mesh(new THREE.SphereGeometry(3.43, 16, 4, 0, Math.PI * 2, 0, 0.34), stripeMat);
    ventCap.position.y = 3.2;
    this.chuteGroup.add(ventCap);

    const cordMat = new THREE.LineBasicMaterial({ color: 0xd8dce0 });
    const cordPts: number[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      cordPts.push(0, 0, 0, Math.cos(a) * 3.1, 4.15, Math.sin(a) * 3.1);
    }
    const cordGeo = new THREE.BufferGeometry();
    cordGeo.setAttribute('position', new THREE.Float32BufferAttribute(cordPts, 3));
    this.chuteGroup.add(new THREE.LineSegments(cordGeo, cordMat));

    this.group.add(this.chuteGroup);
    scene.add(this.group);
  }

  public trigger(planePos: Vec3, planeVel: Vec3, planeQuat: Quat, currentCamPos?: THREE.Vector3): void {
    this.active = true;
    this.finished = false;
    this.phase = 'leap';
    this.phaseTimer = 0;
    this.totalTimer = 0;
    this.chuteOpen = 0;
    this.swayTime = 0;
    this.orbitYaw = 0;
    this.orbitPitch = 0;

    // Launch pilot clear upward/aft out of the open cockpit
    const localStart = qRotateVec(planeQuat, { x: 0, y: 1.35, z: 0.15 });
    const kick = qRotateVec(planeQuat, { x: 0, y: 14.5, z: 2.2 });
    this.pos.set(planePos.x + localStart.x, planePos.y + localStart.y, planePos.z + localStart.z);
    this.vel.set(planeVel.x * 0.55 + kick.x, planeVel.y * 0.55 + kick.y, planeVel.z * 0.55 + kick.z);

    this.group.position.copy(this.pos);
    this.group.rotation.set(0, Math.atan2(-planeVel.x, -planeVel.z), 0);
    this.pilotGroup.rotation.set(0, 0, 0);
    this.chuteGroup.visible = false;
    this.chuteGroup.scale.setScalar(0.01);
    this.group.visible = true;

    if (currentCamPos) {
      this.camPos.copy(currentCamPos);
    } else {
      this.camPos.copy(this.pos).add(new THREE.Vector3(0, 3, 10));
    }
    this.camLook.copy(this.pos);
  }

  public skipToRespawn(): void {
    if (this.active && this.phase !== 'leap') {
      this.finished = true;
    }
  }

  public isFinished(): boolean {
    return this.finished;
  }

  public reset(): void {
    this.active = false;
    this.finished = false;
    this.phase = 'idle';
    this.phaseTimer = 0;
    this.totalTimer = 0;
    this.chuteOpen = 0;
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    this.group.visible = false;
    this.chuteGroup.visible = false;
  }

  public update(dt: number, getGroundHeight: (x: number, z: number) => number): void {
    if (!this.active || this.finished) return;
    this.phaseTimer += dt;
    this.totalTimer += dt;
    this.swayTime += dt;

    const groundY = Math.max(0.2, getGroundHeight(this.pos.x, this.pos.z));
    const agl = this.pos.y - groundY;

    if (this.phase === 'leap') {
      // Fast free-fall: heavy gravity, light drag (terminal ~150 m/s).
      this.vel.y -= 70 * dt;
      this.vel.multiplyScalar(Math.max(0, 1 - 0.25 * dt));
      if (this.vel.y < -220) this.vel.y = -220;
      this.pos.addScaledVector(this.vel, dt);
      this.pilotGroup.rotation.x += 1.6 * dt;

      // Canopy opens low (near the ground) — but never waits forever:
      // after 3.4 s of falling it opens wherever the pilot is.
      if ((agl < 70 && this.phaseTimer >= 0.7) || this.phaseTimer >= 1.8) {
        this.phase = 'chute';
        this.phaseTimer = 0;
        this.chuteGroup.visible = true;
      }
    } else if (this.phase === 'chute') {
      this.chuteOpen = clamp(this.phaseTimer / 0.5, 0.02, 1);
      const canopyRadius = lerp(0.15, 1.0, this.chuteOpen);
      const canopyHeight = lerp(0.4, 1.0, this.chuteOpen);
      this.chuteGroup.scale.set(canopyRadius, canopyHeight, canopyRadius);

      // Parachute descent: sink speed scales with height so the canopy
      // ride is always ~3 s (fast from altitude, gentle near the ground).
      const horizDecay = Math.max(0, 1 - 2.4 * dt);
      this.vel.x *= horizDecay;
      this.vel.z *= horizDecay;
      const targetSink = -clamp(agl / 2.4, 12, 55);
      this.vel.y = lerp(this.vel.y, targetSink, clamp(dt * 4.5, 0, 1));
      this.pos.addScaledVector(this.vel, dt);

      const swayRoll = Math.sin(this.swayTime * 1.9) * 0.14 * this.chuteOpen;
      const swayPitch = Math.cos(this.swayTime * 1.45) * 0.09 * this.chuteOpen;
      this.group.rotation.z = swayRoll;
      this.group.rotation.x = swayPitch;
      this.pilotGroup.rotation.x = lerp(this.pilotGroup.rotation.x, 0, clamp(dt * 6, 0, 1));
    } else if (this.phase === 'landed') {
      this.group.rotation.x = lerp(this.group.rotation.x, 0, clamp(dt * 6, 0, 1));
      this.group.rotation.z = lerp(this.group.rotation.z, 0, clamp(dt * 6, 0, 1));
      this.chuteGroup.scale.y = lerp(this.chuteGroup.scale.y, 0.15, clamp(dt * 4, 0, 1));
      this.chuteGroup.scale.x = lerp(this.chuteGroup.scale.x, 1.15, clamp(dt * 3, 0, 1));
      this.chuteGroup.scale.z = this.chuteGroup.scale.x;
      if (this.phaseTimer >= 0.6) {
        this.finished = true;
      }
    }

    if (this.phase !== 'landed' && this.pos.y <= groundY + 0.85) {
      this.pos.y = groundY + 0.85;
      this.vel.set(0, 0, 0);
      this.phase = 'landed';
      this.phaseTimer = 0;
    }

    if (this.totalTimer >= 10) {
      this.finished = true;
    }

    this.group.position.copy(this.pos);
  }

  /** Mouse look while ejecting: yawDelta > 0 = mouse right (view turns
   *  right, camera orbits to the pilot's left), pitchDelta > 0 = mouse
   *  down in default (non-inverted) mapping (camera rises, view tilts down). */
  public applyLookDelta(yawDelta: number, pitchDelta: number): void {
    if (!this.active) return;
    this.orbitYaw -= yawDelta;
    this.orbitPitch = clamp(this.orbitPitch + pitchDelta, -0.3, 1.2);
  }

  public updateCamera(camera: THREE.PerspectiveCamera, dt: number): void {
    if (!this.active) return;

    // Ejection always shows the pilot from outside, whatever camera mode was active.
    this.pilotGroup.visible = true;

    const yaw = this.group.rotation.y + this.orbitYaw;
    const dist = 13;
    // Free-orbit offset: pitch 0 reproduces the classic trailing shot;
    // positive pitch raises the camera (looking down at the pilot).
    const horiz = Math.cos(this.orbitPitch) * dist;
    const vert = 1.6 + Math.sin(this.orbitPitch) * dist;
    // Velocity feed-forward: without it the lerp lags a fast-falling pilot by
    // sinkSpeed/rate metres (≈13 m at 130 m/s), leaving him at the frame bottom.
    this.tmpTargetPos.set(
      this.pos.x + this.vel.x * 0.22 + Math.sin(yaw) * horiz,
      Math.max(0.9, this.pos.y + this.vel.y * 0.22 + vert),
      this.pos.z + this.vel.z * 0.22 + Math.cos(yaw) * horiz,
    );
    // Frame between pilot body and canopy: low while tumbling, higher under canopy.
    const lookY = this.phase === 'leap' ? 0.3 : this.phase === 'landed' ? 0.8 : 1.4;
    this.tmpTargetLook.set(this.pos.x + this.vel.x * 0.14, this.pos.y + this.vel.y * 0.14 + lookY, this.pos.z + this.vel.z * 0.14);
    this.camPos.lerp(this.tmpTargetPos, clamp(dt * 14, 0, 1));
    this.camLook.lerp(this.tmpTargetLook, clamp(dt * 12, 0, 1));
    camera.position.copy(this.camPos);
    camera.up.set(0, 1, 0);
    camera.lookAt(this.camLook);
    camera.fov = lerp(camera.fov, 60, clamp(dt * 6, 0, 1));
    camera.updateProjectionMatrix();
  }
}
