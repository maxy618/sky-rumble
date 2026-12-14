import * as THREE from 'three';
import { FlightState } from '../physics/aerodynamics';
import { Vec3, clamp, lerp, qSlerp } from '../physics/math';

export type CameraMode = 'chase' | 'tight' | 'hood';

export const CAMERA_LABELS_RU: Record<CameraMode, string> = {
  chase: 'CHASE',
  tight: 'TIGHT',
  hood: 'HOOD',
};

/**
 * War Thunder 360° Chase Camera:
 * - Follows smoothly behind the white aim circle (`camDir` lags behind `aimDir`)
 * - Parallel-transports `camUp` cleanly through full vertical loops without zenith gimbal flips
 * - Supports RMB Zoom (26° crisp narrow FOV) & 144+ Hz interpolated aircraft state
 */
export class CameraRig {
  public mode: CameraMode = 'chase';
  private smoothPos = new THREE.Vector3(0, 14, 622);
  private smoothLook = new THREE.Vector3(0, 11.5, 580);
  private camDir = new THREE.Vector3(0, 0, -1);
  private camUp = new THREE.Vector3(0, 1, 0);
  private zoomBlend = 0;
  private titleOrbitAngle = 0.65;
  private freeYaw = 0;
  private freePitch = 0.15;
  private shakeIntensity = 0;
  private initialized = false;
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpV1 = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private readonly tmpV3 = new THREE.Vector3();
  private readonly tmpV4 = new THREE.Vector3();
  private readonly tmpWorldUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpDesiredPos = new THREE.Vector3();
  private readonly tmpDesiredLook = new THREE.Vector3();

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
    this.camUp.set(0, 1, 0);
    this.zoomBlend = 0;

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
    camera.up.set(0, 1, 0);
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
    aimUp: Vec3,
    freeLookActive: boolean,
    freeYawDelta: number,
    freePitchDelta: number,
    zooming: boolean,
    interpAlpha: number,
    dt: number,
    getGroundHeight?: (x: number, z: number) => number,
  ): void {
    const qInterp = qSlerp(flight.prevQuat, flight.quat, clamp(interpAlpha, 0, 1));
    const q = this.tmpQ.set(qInterp.x, qInterp.y, qInterp.z, qInterp.w);
    const planePos = this.tmpV1.set(
      lerp(flight.prevPos.x, flight.pos.x, interpAlpha),
      lerp(flight.prevPos.y, flight.pos.y, interpAlpha),
      lerp(flight.prevPos.z, flight.pos.z, interpAlpha),
    );

    this.zoomBlend = lerp(this.zoomBlend, zooming && !freeLookActive ? 1 : 0, 1 - Math.exp(-11 * dt));

    if (freeLookActive) {
      this.freeYaw += freeYawDelta;
      this.freePitch = clamp(this.freePitch + freePitchDelta, -0.9, 1.15);
    } else {
      this.freeYaw = lerp(this.freeYaw, 0, 1 - Math.exp(-8 * dt));
      this.freePitch = lerp(this.freePitch, 0.14, 1 - Math.exp(-8 * dt));
    }

    let targetFov = 58;

    const aimVec = this.tmpV2.set(aimDir.x, aimDir.y, aimDir.z).normalize();
    const aimUpVec = this.tmpV3.set(aimUp.x, aimUp.y, aimUp.z).normalize();
    const planeFwd = this.tmpV4.set(0, 0, -1).applyQuaternion(q).normalize();

    if (this.mode === 'hood' && !freeLookActive) {
      this.tmpDesiredPos.set(0, 1.05, -0.35).applyQuaternion(q).add(planePos);
      this.tmpDesiredLook
        .set(0, 0.25, 0)
        .applyQuaternion(q)
        .add(planePos)
        .addScaledVector(planeFwd, 45);
      this.camUp.set(0, 1, 0).applyQuaternion(q).normalize();
      const baseFov = 64 + clamp(flight.iasKmh / 500, 0, 1) * 8;
      targetFov = lerp(baseFov, 28, this.zoomBlend);
    } else {
      const baseDist = this.mode === 'tight' ? 8.4 : 11.2;
      const baseHeight = this.mode === 'tight' ? 2.15 : 2.7;
      const dist = lerp(baseDist, 8.2, this.zoomBlend);
      const height = lerp(baseHeight, 2.75, this.zoomBlend);
      const lookHeight = lerp(0.65, 1.35, this.zoomBlend);

      if (freeLookActive) {
        this.tmpDesiredPos
          .set(
            Math.sin(this.freeYaw) * Math.cos(this.freePitch) * baseDist,
            Math.sin(this.freePitch) * baseDist + 1.2,
            Math.cos(this.freeYaw) * Math.cos(this.freePitch) * baseDist,
          )
          .applyQuaternion(q)
          .add(planePos);
        this.camUp.set(0, 1, 0);
        this.tmpDesiredLook.copy(planePos).add(new THREE.Vector3(0, 0.6, 0));
      } else {
        // Camera tracks slightly behind aimDir while smoothly parallel-transporting camUp across 360° loops
        const followBias = this.zoomBlend > 0.3 ? 0.32 : 0.20;
        const targetFollowX = aimVec.x * (1 - followBias) + planeFwd.x * followBias;
        const targetFollowY = aimVec.y * (1 - followBias) + planeFwd.y * followBias;
        const targetFollowZ = aimVec.z * (1 - followBias) + planeFwd.z * followBias;
        const tfLen = Math.hypot(targetFollowX, targetFollowY, targetFollowZ) || 1;
        const alphaDir = 1 - Math.exp(-6.2 * dt);
        this.camDir.set(
          lerp(this.camDir.x, targetFollowX / tfLen, alphaDir),
          lerp(this.camDir.y, targetFollowY / tfLen, alphaDir),
          lerp(this.camDir.z, targetFollowZ / tfLen, alphaDir),
        ).normalize();

        const blendWorld = Math.abs(this.camDir.y) < 0.72 && aimUpVec.y > 0.30;
        const ux = blendWorld ? aimUpVec.x * 0.45 + this.tmpWorldUp.x * 0.55 : aimUpVec.x;
        const uy = blendWorld ? aimUpVec.y * 0.45 + this.tmpWorldUp.y * 0.55 : aimUpVec.y;
        const uz = blendWorld ? aimUpVec.z * 0.45 + this.tmpWorldUp.z * 0.55 : aimUpVec.z;
        const uLen = Math.hypot(ux, uy, uz) || 1;
        const alphaUp = 1 - Math.exp(-5.0 * dt);
        this.camUp.set(
          lerp(this.camUp.x, ux / uLen, alphaUp),
          lerp(this.camUp.y, uy / uLen, alphaUp),
          lerp(this.camUp.z, uz / uLen, alphaUp),
        );

        // Gram-Schmidt keep camUp strictly orthogonal to camDir (zero gimbal flip at +90° / -90°!)
        this.camUp.addScaledVector(this.camDir, -this.camUp.dot(this.camDir));
        if (this.camUp.lengthSq() < 1e-5) {
          this.camUp.copy(aimUpVec);
        } else {
          this.camUp.normalize();
        }

        this.tmpDesiredPos.copy(planePos).addScaledVector(this.camDir, -dist).addScaledVector(this.camUp, height);
        this.tmpDesiredLook.copy(planePos).addScaledVector(this.camDir, 44).addScaledVector(this.camUp, lookHeight);
      }

      const baseFov = (this.mode === 'tight' ? 54 : 58) + clamp((flight.iasKmh - 120) / 480, 0, 1) * 10;
      targetFov = lerp(baseFov, 26, this.zoomBlend);
    }

    const desiredGroundY = Math.max(0, getGroundHeight ? getGroundHeight(this.tmpDesiredPos.x, this.tmpDesiredPos.z) : 0);
    if (this.tmpDesiredPos.y < desiredGroundY + 1.65) {
      this.tmpDesiredPos.y = desiredGroundY + 1.65;
    }

    const posAlpha = this.mode === 'hood' ? 1 : 1 - Math.exp(-18 * dt);
    const lookAlpha = this.mode === 'hood' ? 1 : 1 - Math.exp(-20 * dt);

    this.smoothPos.lerp(this.tmpDesiredPos, posAlpha);
    this.smoothLook.lerp(this.tmpDesiredLook, lookAlpha);

    const smoothGroundY = Math.max(0, getGroundHeight ? getGroundHeight(this.smoothPos.x, this.smoothPos.z) : 0);
    if (this.smoothPos.y < smoothGroundY + 1.45) {
      this.smoothPos.y = smoothGroundY + 1.45;
    }

    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 2.8);
    if (flight.isStalling) {
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.14);
    }

    camera.position.copy(this.smoothPos);
    if (this.shakeIntensity > 0.005) {
      const s = this.shakeIntensity * (1 - this.zoomBlend * 0.65) * 0.18;
      camera.position.x += (Math.random() - 0.5) * s;
      camera.position.y += (Math.random() - 0.5) * s;
      camera.position.z += (Math.random() - 0.5) * s;
    }

    camera.up.copy(this.camUp);
    camera.lookAt(this.smoothLook);
    camera.fov = lerp(camera.fov, targetFov, 1 - Math.exp(-10 * dt));
    camera.updateProjectionMatrix();
  }
}
