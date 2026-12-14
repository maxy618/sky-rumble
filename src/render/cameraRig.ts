import * as THREE from 'three';
import { FlightState } from '../physics/aerodynamics';
import { clamp, lerp } from '../physics/math';
import { Vec3 } from '../physics/math';

export type CameraMode = 'chase' | 'tight' | 'hood';

export const CAMERA_LABELS_RU: Record<CameraMode, string> = {
  chase: 'ОБЫЧНАЯ',
  tight: 'БОЕВАЯ',
  hood: 'КАПОТ',
};

export class CameraRig {
  public mode: CameraMode = 'chase';
  private smoothPos = new THREE.Vector3(0, 12, -20);
  private smoothLook = new THREE.Vector3(0, 10, -40);
  private titleOrbitAngle = 0.65;
  private freeYaw = 0;
  private freePitch = 0.15;
  private shakeIntensity = 0;
  private initialized = false;

  public cycleMode(): CameraMode {
    const order: CameraMode[] = ['chase', 'tight', 'hood'];
    const idx = order.indexOf(this.mode);
    this.mode = order[(idx + 1) % order.length];
    return this.mode;
  }

  public addShake(amount: number): void {
    this.shakeIntensity = Math.min(1.0, this.shakeIntensity + amount);
  }

  public resetToFlight(flight: FlightState): void {
    const q = new THREE.Quaternion(flight.quat.x, flight.quat.y, flight.quat.z, flight.quat.w);
    const back = new THREE.Vector3(0, 2.7, 11.5).applyQuaternion(q);
    this.smoothPos.set(flight.pos.x + back.x, flight.pos.y + back.y, flight.pos.z + back.z);
    const fwd = new THREE.Vector3(0, 0.5, -24).applyQuaternion(q);
    this.smoothLook.set(flight.pos.x + fwd.x, flight.pos.y + fwd.y, flight.pos.z + fwd.z);
    this.initialized = true;
  }

  public updateTitleOrbit(camera: THREE.PerspectiveCamera, flight: FlightState, dt: number): void {
    this.titleOrbitAngle += dt * 0.22;
    const r = 11.5;
    const camPos = new THREE.Vector3(
      flight.pos.x + Math.cos(this.titleOrbitAngle) * r,
      flight.pos.y + 2.6 + Math.sin(this.titleOrbitAngle * 0.6) * 0.6,
      flight.pos.z + Math.sin(this.titleOrbitAngle) * r,
    );
    const target = new THREE.Vector3(flight.pos.x, flight.pos.y + 0.5, flight.pos.z - 0.5);
    camera.position.lerp(camPos, this.initialized ? 1 - Math.exp(-4 * dt) : 1);
    camera.lookAt(target);
    camera.fov = lerp(camera.fov, 48, 1 - Math.exp(-4 * dt));
    camera.updateProjectionMatrix();
    this.smoothPos.copy(camera.position);
    this.smoothLook.copy(target);
    this.initialized = true;
  }

  public updateFlight(
    camera: THREE.PerspectiveCamera,
    flight: FlightState,
    aimDir: Vec3,
    freeLookActive: boolean,
    freeYawDelta: number,
    freePitchDelta: number,
    dt: number,
  ): void {
    const q = new THREE.Quaternion(flight.quat.x, flight.quat.y, flight.quat.z, flight.quat.w);
    const planePos = new THREE.Vector3(flight.pos.x, flight.pos.y, flight.pos.z);

    if (freeLookActive) {
      this.freeYaw += freeYawDelta;
      this.freePitch = clamp(this.freePitch + freePitchDelta, -0.9, 1.15);
    } else {
      this.freeYaw = lerp(this.freeYaw, 0, 1 - Math.exp(-8 * dt));
      this.freePitch = lerp(this.freePitch, 0.14, 1 - Math.exp(-8 * dt));
    }

    let desiredPos: THREE.Vector3;
    let desiredLook: THREE.Vector3;
    let targetFov = 58;

    const aimVec = new THREE.Vector3(aimDir.x, aimDir.y, aimDir.z);

    if (this.mode === 'hood' && !freeLookActive) {
      const hoodOffset = new THREE.Vector3(0, 1.05, -0.35).applyQuaternion(q);
      desiredPos = planePos.clone().add(hoodOffset);
      const fwd = new THREE.Vector3(0, 0.25, -45).applyQuaternion(q);
      desiredLook = planePos.clone().add(fwd);
      targetFov = 64 + clamp(flight.iasKmh / 500, 0, 1) * 8;
    } else {
      const dist = this.mode === 'tight' ? 8.2 : 11.2;
      const height = this.mode === 'tight' ? 2.1 : 2.75;

      if (freeLookActive) {
        const orbitOffset = new THREE.Vector3(
          Math.sin(this.freeYaw) * Math.cos(this.freePitch) * dist,
          Math.sin(this.freePitch) * dist + 1.2,
          Math.cos(this.freeYaw) * Math.cos(this.freePitch) * dist,
        ).applyQuaternion(q);
        desiredPos = planePos.clone().add(orbitOffset);
        desiredLook = planePos.clone().add(new THREE.Vector3(0, 0.6, 0));
      } else {
        // War Thunder chase camera peeks slightly toward aimDir behind the aircraft
        const backOffset = aimVec.clone().multiplyScalar(-dist);
        const upBody = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
        const worldUp = new THREE.Vector3(0, 1, 0);
        const blendedUp = upBody.lerp(worldUp, 0.65).normalize();

        desiredPos = planePos.clone().add(backOffset).addScaledVector(blendedUp, height);
        desiredLook = planePos.clone().addScaledVector(aimVec, 34).addScaledVector(blendedUp, 0.8);
      }

      targetFov = (this.mode === 'tight' ? 54 : 58) + clamp((flight.iasKmh - 120) / 480, 0, 1) * 10;
    }

    // Clamp camera safely above ground/water
    if (desiredPos.y < 2.2) desiredPos.y = 2.2;

    const posAlpha = this.mode === 'hood' ? 1 : 1 - Math.exp(-11 * dt);
    const lookAlpha = this.mode === 'hood' ? 1 : 1 - Math.exp(-14 * dt);

    this.smoothPos.lerp(desiredPos, posAlpha);
    this.smoothLook.lerp(desiredLook, lookAlpha);

    // Apply decaying camera shake (stall buffet, gunfire, impact)
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 2.8);
    if (flight.isStalling) {
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.22);
    }

    camera.position.copy(this.smoothPos);
    if (this.shakeIntensity > 0.005) {
      const s = this.shakeIntensity * 0.24;
      camera.position.x += (Math.random() - 0.5) * s;
      camera.position.y += (Math.random() - 0.5) * s;
      camera.position.z += (Math.random() - 0.5) * s;
    }

    camera.lookAt(this.smoothLook);
    camera.fov = lerp(camera.fov, targetFov, 1 - Math.exp(-5 * dt));
    camera.updateProjectionMatrix();
  }
}
