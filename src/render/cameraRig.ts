import * as THREE from 'three';
import { FlightState } from '../physics/aerodynamics';
import { Vec3, clamp, lerp } from '../physics/math';

export type CameraMode = 'chase' | 'tight' | 'hood';

export const CAMERA_LABELS_RU: Record<CameraMode, string> = {
  chase: 'ОБЫЧНАЯ',
  tight: 'БОЕВАЯ',
  hood: 'КАПОТ',
};

/**
 * War Thunder Chase Camera:
 * Follows smoothly behind the white aim circle (`camDir` lags cleanly behind `aimDir`),
 * so the player's control order is ALWAYS:
 *   1. White aim circle moves first
 *   2. Camera pans smoothly behind the circle
 *   3. Aircraft banks and turns crisply onto the circle
 */
export class CameraRig {
  public mode: CameraMode = 'chase';
  private smoothPos = new THREE.Vector3(0, 14, 356);
  private smoothLook = new THREE.Vector3(0, 11.5, 320);
  private camDir = new THREE.Vector3(0, 0, -1);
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
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    fwd.y = clamp(fwd.y, -0.4, 0.4);
    fwd.normalize();
    this.camDir.copy(fwd);

    const back = this.camDir.clone().multiplyScalar(-11.2);
    this.smoothPos.set(flight.pos.x + back.x, flight.pos.y + 2.8 + back.y, flight.pos.z + back.z);
    this.smoothLook.set(flight.pos.x + fwd.x * 36, flight.pos.y + 0.9 + fwd.y * 36, flight.pos.z + fwd.z * 36);
    this.initialized = true;
  }

  public updateTitleOrbit(camera: THREE.PerspectiveCamera, flight: FlightState, dt: number): void {
    this.titleOrbitAngle += dt * 0.22;
    const r = 11.5;
    const camPos = new THREE.Vector3(
      flight.pos.x + Math.cos(this.titleOrbitAngle) * r,
      flight.pos.y + 2.4 + Math.sin(this.titleOrbitAngle * 0.6) * 0.5,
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
    cursorScreenMode: boolean,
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

    const aimVec = new THREE.Vector3(aimDir.x, aimDir.y, aimDir.z).normalize();
    const planeFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q).normalize();

    if (this.mode === 'hood' && !freeLookActive) {
      const hoodOffset = new THREE.Vector3(0, 1.05, -0.35).applyQuaternion(q);
      desiredPos = planePos.clone().add(hoodOffset);
      desiredLook = planePos.clone().addScaledVector(planeFwd, 45).add(new THREE.Vector3(0, 0.25, 0).applyQuaternion(q));
      targetFov = 64 + clamp(flight.iasKmh / 500, 0, 1) * 8;
    } else {
      const dist = this.mode === 'tight' ? 8.4 : 11.2;
      const height = this.mode === 'tight' ? 2.15 : 2.7;

      if (freeLookActive) {
        const orbitOffset = new THREE.Vector3(
          Math.sin(this.freeYaw) * Math.cos(this.freePitch) * dist,
          Math.sin(this.freePitch) * dist + 1.2,
          Math.cos(this.freeYaw) * Math.cos(this.freePitch) * dist,
        ).applyQuaternion(q);
        desiredPos = planePos.clone().add(orbitOffset);
        desiredLook = planePos.clone().add(new THREE.Vector3(0, 0.6, 0));
      } else {
        // Camera direction follows smoothly behind aimDir (so aim circle ALWAYS leads first!)
        const targetFollow = cursorScreenMode
          ? planeFwd.clone().lerp(aimVec, 0.48).normalize()
          : aimVec.clone().lerp(planeFwd, 0.25).normalize();

        const dirLag = cursorScreenMode ? 3.4 : 5.4;
        this.camDir.lerp(targetFollow, 1 - Math.exp(-dirLag * dt)).normalize();

        // Keep horizon upright & comfortable (tiny 5% bank hint, never flips on loops)
        const worldUp = new THREE.Vector3(0, 1, 0);
        const bodyUp = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
        const camUp = worldUp.clone().lerp(bodyUp, 0.06).normalize();

        desiredPos = planePos.clone().addScaledVector(this.camDir, -dist).addScaledVector(camUp, height);
        desiredLook = planePos.clone().addScaledVector(this.camDir, 42).addScaledVector(camUp, 0.85);
      }

      targetFov = (this.mode === 'tight' ? 54 : 58) + clamp((flight.iasKmh - 120) / 480, 0, 1) * 10;
    }

    if (desiredPos.y < 2.2) desiredPos.y = 2.2;

    const posAlpha = this.mode === 'hood' ? 1 : 1 - Math.exp(-14 * dt);
    const lookAlpha = this.mode === 'hood' ? 1 : 1 - Math.exp(-16 * dt);

    this.smoothPos.lerp(desiredPos, posAlpha);
    this.smoothLook.lerp(desiredLook, lookAlpha);

    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 2.8);
    if (flight.isStalling) {
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.18);
    }

    camera.position.copy(this.smoothPos);
    if (this.shakeIntensity > 0.005) {
      const s = this.shakeIntensity * 0.22;
      camera.position.x += (Math.random() - 0.5) * s;
      camera.position.y += (Math.random() - 0.5) * s;
      camera.position.z += (Math.random() - 0.5) * s;
    }

    camera.lookAt(this.smoothLook);
    camera.fov = lerp(camera.fov, targetFov, 1 - Math.exp(-5 * dt));
    camera.updateProjectionMatrix();
  }
}
