import * as THREE from 'three';



import { FlightState } from '../physics/aerodynamics';



import { Vec3, clamp, lerp, qSlerp } from '../physics/math';







export type CameraMode = 'chase' | 'hood';







export const CAMERA_LABELS_RU: Record<CameraMode, string> = {



  chase: 'CHASE',



  hood: 'COCKPIT',



};







/**



 * War Thunder 360° Chase + Virtual-Cockpit Hood + World-Space Free-Look Camera:



 * - Level-horizon recovery ensures camera NEVER stays locked sideways or upside-down after dives/stalls.



 * - Free-look (`C`) initializes seamlessly from current camera position (0 snap) & orbits in world space (mouse-right pans RIGHT).



 * - First-person (`hood`) tracks `aimDir` smoothly inside a wide pilot head-swivel cone (`±62°` yaw, `±38°` pitch).



 */



export class CameraRig {



  public mode: CameraMode = 'chase';



  private smoothPos = new THREE.Vector3(0, 14, 622);



  private smoothLook = new THREE.Vector3(0, 11.5, 580);



  private camDir = new THREE.Vector3(0, 0, -1);



  private camUp = new THREE.Vector3(0, 1, 0);



  private zoomBlend = 0;



  private titleOrbitAngle = 0.65;

  private titleGroundBlend = 0;







  // World-space free-look spherical orbit state



  private wasFreeLookActive = false;



  private freeWorldYaw = 0;



  private freeWorldPitch = 0.16;







  // Virtual-cockpit head swivel angles for `hood` first-person view



  private hoodHeadYaw = 0;



  private hoodHeadPitch = 0;


  /**
   * Eye position in aircraft space, derived from the selected aircraft's
   * cockpit layout so every aircraft's gunsight reticle sits exactly on the
   * camera axis (I-16 default: y = 1.014, z = 0.14).
   */
  private cockpitEyeY = 1.014;
  private cockpitEyeZ = 0.14;







  private shakeIntensity = 0;



  private initialized = false;



  private readonly tmpQ = new THREE.Quaternion();



  private readonly tmpQInv = new THREE.Quaternion();



  private readonly tmpV1 = new THREE.Vector3();



  private readonly tmpV2 = new THREE.Vector3();



  private readonly tmpV3 = new THREE.Vector3();



  private readonly tmpV4 = new THREE.Vector3();



  private readonly tmpRight = new THREE.Vector3();



  private readonly tmpTargetUp = new THREE.Vector3();



  private readonly tmpDesiredPos = new THREE.Vector3();



  private readonly tmpDesiredLook = new THREE.Vector3();







  public cycleMode(): CameraMode {



    const order: CameraMode[] = ['chase', 'hood'];



    const idx = order.indexOf(this.mode);



    this.mode = order[(idx + 1) % order.length];



    return this.mode;



  }







  public getDebugState(): {



    mode: CameraMode;



    camDir: Vec3;



    camUp: Vec3;



    camPos: Vec3;



    freeLookActive: boolean;



    freeWorldYaw: number;



  } {



    return {



      mode: this.mode,



      camDir: { x: this.camDir.x, y: this.camDir.y, z: this.camDir.z },



      camUp: { x: this.camUp.x, y: this.camUp.y, z: this.camUp.z },



      camPos: { x: this.smoothPos.x, y: this.smoothPos.y, z: this.smoothPos.z },



      freeLookActive: this.wasFreeLookActive,



      freeWorldYaw: this.freeWorldYaw,



    };



  }







  public addShake(amount: number): void {



    // Soft ceiling: repeated kicks (e.g. gunfire) keep the initial realistic



    // jolt but can never saturate into a violent rattle.



    const softened = this.shakeIntensity > 0.22 ? amount * 0.22 : amount;



    this.shakeIntensity = Math.min(1.0, this.shakeIntensity + softened);



  }







  /**
   * Aligns the first-person eye with the cockpit interior actually built for
   * the selected aircraft. `offset`/`scale` match `CockpitLayoutSpec`, whose
   * gunsight ring sits at local (0, 1.014, -0.287).
   */
  public setCockpitLayout(layout?: {
    offset: readonly [number, number, number];
    scale?: number;
  }): void {
    const s = layout?.scale ?? 1;
    this.cockpitEyeY = (layout?.offset[1] ?? 0) + 1.014 * s;
    this.cockpitEyeZ = (layout?.offset[2] ?? 0) + 0.14 * s;
  }

  public resetToFlight(flight: FlightState): void {


    const q = new THREE.Quaternion(flight.quat.x, flight.quat.y, flight.quat.z, flight.quat.w);



    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);



    fwd.y = clamp(fwd.y, -0.4, 0.4);



    fwd.normalize();



    this.camDir.copy(fwd);



    this.camUp.set(0, 1, 0);



    this.zoomBlend = 0;



    this.wasFreeLookActive = false;



    this.hoodHeadYaw = 0;



    this.hoodHeadPitch = 0;







    const back = this.camDir.clone().multiplyScalar(-12.1);



    this.smoothPos.set(flight.pos.x + back.x, flight.pos.y + 2.9 + back.y, flight.pos.z + back.z);



    this.smoothLook.set(flight.pos.x + fwd.x * 36, flight.pos.y + 0.9 + fwd.y * 36, flight.pos.z + fwd.z * 36);



    this.initialized = true;



  }







  public updateTitleOrbit(
    camera: THREE.PerspectiveCamera,
    flight: FlightState,
    dt: number,
    groundShowcase = false,
  ): void {
    this.titleOrbitAngle += dt * 0.22;
    const targetBlend = groundShowcase ? 1 : 0;
    this.titleGroundBlend += (targetBlend - this.titleGroundBlend) * (1 - Math.exp(-5 * dt));
    const gb = this.titleGroundBlend * this.titleGroundBlend * (3 - 2 * this.titleGroundBlend);

    const angle = this.titleOrbitAngle;
    const r = lerp(11.5, 20.5, gb);
    const bob = Math.sin(angle * 0.6);
    const orbitX = Math.cos(angle);
    const orbitZ = Math.sin(angle);
    const baseY = flight.pos.y - 1.16;
    this.tmpDesiredPos.set(
      flight.pos.x + orbitX * r,
      lerp(flight.pos.y + 2.4 + bob * 0.5, baseY + 5.8 + bob * 0.45, gb),
      flight.pos.z + orbitZ * r,
    );

    // Screen-right axis of the orbit camera (it looks toward the aircraft).
    // In the ground showcase the vehicle is pushed right and low on screen so
    // the hangar cards and reserved slots never cover it.
    const rightX = orbitZ;
    const rightZ = -orbitX;
    const shift = 4.0 * gb;
    this.tmpDesiredLook.set(
      flight.pos.x - rightX * shift,
      lerp(flight.pos.y + 0.5, baseY + 6.9, gb),
      flight.pos.z - rightZ * shift - 0.5 * (1 - gb),
    );
    camera.up.set(0, 1, 0);
    camera.position.lerp(this.tmpDesiredPos, this.initialized ? 1 - Math.exp(-4 * dt) : 1);
    camera.lookAt(this.tmpDesiredLook);
    camera.fov = lerp(camera.fov, 48, 1 - Math.exp(-4 * dt));
    camera.updateProjectionMatrix();



    this.smoothPos.copy(camera.position);



    this.smoothLook.copy(this.tmpDesiredLook);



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







    let targetFov = 58;



    const aimVec = this.tmpV2.set(aimDir.x, aimDir.y, aimDir.z).normalize();



    const aimUpVec = this.tmpV3.set(aimUp.x, aimUp.y, aimUp.z).normalize();



    const planeFwd = this.tmpV4.set(0, 0, -1).applyQuaternion(q).normalize();







    if (this.mode === 'hood') {



      // Virtual-cockpit head tracking so left/right turning & mobile drag-aim work effortlessly!



      this.tmpQInv.copy(q).invert();



      if (freeLookActive) {



        if (!this.wasFreeLookActive) {



          // Preserve current head angle without snapping



          this.hoodHeadYaw = clamp(this.hoodHeadYaw, -2.35, 2.35);



          this.hoodHeadPitch = clamp(this.hoodHeadPitch, -0.75, 1.15);



        }



        this.hoodHeadYaw = clamp(this.hoodHeadYaw + freeYawDelta, -2.35, 2.35);



        this.hoodHeadPitch = clamp(this.hoodHeadPitch - freePitchDelta, -0.75, 1.25);



      } else {



        this.tmpDesiredLook.copy(aimVec).applyQuaternion(this.tmpQInv);



        const targetYaw = clamp(Math.atan2(this.tmpDesiredLook.x, Math.max(0.18, -this.tmpDesiredLook.z)), -1.08, 1.08);



        const pitchBias = 0; // eye sits exactly on the ring axis (eye y == ring y == 1.014): no parallax offset to compensate



        const targetPitch = clamp(Math.asin(clamp(this.tmpDesiredLook.y, -0.94, 0.94)), -1.05, 0.85) + pitchBias; // down-look range widened: the old -0.36 stop made cockpit down-maneuvers feel like hitting a wall



        const headAlpha = 1 - Math.exp(-26 * dt);



        this.hoodHeadYaw = lerp(this.hoodHeadYaw, targetYaw, headAlpha);



        this.hoodHeadPitch = lerp(this.hoodHeadPitch, targetPitch, headAlpha);



      }







      const cosP = Math.cos(this.hoodHeadPitch);



      this.tmpDesiredPos.set(0, this.cockpitEyeY, this.cockpitEyeZ).applyQuaternion(q).add(planePos);



      // Forward view in aircraft local frame (-Z forward, +X right)



      this.tmpRight



        .set(



          Math.sin(this.hoodHeadYaw) * cosP,



          Math.sin(this.hoodHeadPitch),



          -Math.cos(this.hoodHeadYaw) * cosP,



        )



        .applyQuaternion(q)



        .normalize();







      this.tmpDesiredLook.copy(this.tmpDesiredPos).addScaledVector(this.tmpRight, 50);







      // Cockpit up = aircraft up, transported smoothly. NO world-horizon bias:



      // pulling the head toward world-up during a loop/vertical spins the view.



      this.tmpTargetUp.set(0, 1, 0).applyQuaternion(q);



      this.tmpTargetUp.addScaledVector(this.tmpRight, -this.tmpTargetUp.dot(this.tmpRight)).normalize();



      const upAlpha = 1 - Math.exp(-30 * dt);



      this.camUp.lerp(this.tmpTargetUp, upAlpha);



      this.camUp.addScaledVector(this.tmpRight, -this.camUp.dot(this.tmpRight)).normalize();







      const baseFov = 76 + clamp(flight.iasKmh / 500, 0, 1) * 5;



      targetFov = lerp(baseFov, 30, this.zoomBlend);



      this.camDir.copy(this.tmpRight);



    } else {



      const baseDist = 12.1;



      const baseHeight = 2.85;



      const dist = lerp(baseDist, 8.2, this.zoomBlend);



      const height = lerp(baseHeight, 2.75, this.zoomBlend);



      const lookHeight = lerp(0.65, 1.35, this.zoomBlend);







      if (freeLookActive) {



        // Initialize free-look spherical angles from current camera vector (ZERO snap!)



        if (!this.wasFreeLookActive) {



          this.tmpRight.copy(this.smoothPos).sub(planePos);



          const offLen = this.tmpRight.length();



          if (offLen > 1.2) {



            this.freeWorldYaw = Math.atan2(this.tmpRight.x, this.tmpRight.z);



            this.freeWorldPitch = clamp(



              Math.asin(clamp((this.tmpRight.y - 0.65) / offLen, -0.92, 0.92)),



              -0.78,



              1.15,



            );



          } else {



            this.freeWorldYaw = Math.atan2(-this.camDir.x, -this.camDir.z);



            this.freeWorldPitch = 0.16;



          }



        }







        // Mouse right (+freeYawDelta) orbits counter-clockwise around aircraft -> camera pans RIGHT!



        this.freeWorldYaw -= freeYawDelta;



        this.freeWorldPitch = clamp(this.freeWorldPitch + freePitchDelta, -0.78, 1.15);







        const horiz = Math.cos(this.freeWorldPitch) * baseDist;



        this.tmpDesiredPos.set(



          planePos.x + Math.sin(this.freeWorldYaw) * horiz,



          planePos.y + Math.sin(this.freeWorldPitch) * baseDist + 0.85,



          planePos.z + Math.cos(this.freeWorldYaw) * horiz,



        );



        this.camUp.set(0, 1, 0);



        this.tmpDesiredLook.set(planePos.x, planePos.y + 0.65, planePos.z);



      } else {



        const followBias = this.zoomBlend > 0.3 ? 0.32 : 0.20;



        const targetFollowX = aimVec.x * (1 - followBias) + planeFwd.x * followBias;



        const targetFollowY = aimVec.y * (1 - followBias) + planeFwd.y * followBias;



        const targetFollowZ = aimVec.z * (1 - followBias) + planeFwd.z * followBias;



        const tfLen = Math.hypot(targetFollowX, targetFollowY, targetFollowZ) || 1;



        const alphaDir = 1 - Math.exp(-6.2 * dt);



        this.camDir



          .set(



            lerp(this.camDir.x, targetFollowX / tfLen, alphaDir),



            lerp(this.camDir.y, targetFollowY / tfLen, alphaDir),



            lerp(this.camDir.z, targetFollowZ / tfLen, alphaDir),



          )



          .normalize();







        // Gram-Schmidt orthogonalize existing camUp cleanly during vertical loops



        this.camUp.addScaledVector(this.camDir, -this.camUp.dot(this.camDir));



        if (this.camUp.lengthSq() < 1e-5) {



          this.camUp.copy(aimUpVec);



          this.camUp.addScaledVector(this.camDir, -this.camUp.dot(this.camDir));



        }



        this.camUp.normalize();







        // UNCONDITIONAL horizon normalization: whenever not pointing straight zenith/nadir, smoothly



        // roll camUp back to world upright (+Y) so engine-dead dives/stalls NEVER leave camera tilted!



        if (Math.abs(this.camDir.y) < 0.88) {



          this.tmpTargetUp



            .set(-this.camDir.x * this.camDir.y, 1 - this.camDir.y * this.camDir.y, -this.camDir.z * this.camDir.y)



            .normalize();



          this.tmpRight.crossVectors(this.camDir, this.camUp).normalize();



          let rollErr = Math.atan2(this.tmpRight.dot(this.tmpTargetUp), this.camUp.dot(this.tmpTargetUp));



          if (Math.abs(rollErr) > 3.05) {



            rollErr = Math.PI;



          }



          const maxStep = 7.0 * dt;



          const step = clamp(rollErr, -maxStep, maxStep);



          const c = Math.cos(step);



          const s = Math.sin(step);



          this.camUp.set(



            this.camUp.x * c + this.tmpRight.x * s,



            this.camUp.y * c + this.tmpRight.y * s,



            this.camUp.z * c + this.tmpRight.z * s,



          );



          this.camUp.addScaledVector(this.camDir, -this.camUp.dot(this.camDir)).normalize();



        }







        this.tmpDesiredPos.copy(planePos).addScaledVector(this.camDir, -dist).addScaledVector(this.camUp, height);



        this.tmpDesiredLook.copy(planePos).addScaledVector(this.camDir, 44).addScaledVector(this.camUp, lookHeight);



      }







      const baseFov = 58 + clamp((flight.iasKmh - 120) / 480, 0, 1) * 10;



      targetFov = lerp(baseFov, 26, this.zoomBlend);



    }







    this.wasFreeLookActive = freeLookActive;







    const desiredGroundY = Math.max(0, getGroundHeight ? getGroundHeight(this.tmpDesiredPos.x, this.tmpDesiredPos.z) : 0);



    if (this.tmpDesiredPos.y < desiredGroundY + 1.65) {



      this.tmpDesiredPos.y = desiredGroundY + 1.65;



    }







    // Hood position is HARD-LOCKED to the eye point: the eye is rigidly
    // attached to the airframe, so any exponential smoothing only adds a
    // velocity lag (v/28 ~ 3-7 m behind the eye at speed) — that lag put
    // the pilot's head in frame and shifted the sight off the ring axis
    // (probe62: camPos stuck dz=+7.07/dy=+1.05 off the plane). The plane
    // position fed in here is already interpolated, so motion stays
    // smooth; look-direction smoothing below keeps head tracking calm.
    const posAlpha = this.mode === 'hood' ? 1 : 1 - Math.exp(-18 * dt);



    const lookAlpha = this.mode === 'hood' ? 1 - Math.exp(-30 * dt) : 1 - Math.exp(-20 * dt);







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



      const s = this.shakeIntensity * (1 - this.zoomBlend * 0.65) * 0.09;



      camera.position.x += (Math.random() - 0.5) * s;



      camera.position.y += (Math.random() - 0.5) * s;



      camera.position.z += (Math.random() - 0.5) * s;



    }







    camera.up.copy(this.camUp);



    camera.lookAt(this.smoothLook);



    // Depth-precision split: hood view sits <1 m from cockpit geometry and



    // needs near=0.08; chase/tight cameras are metres behind the aircraft



    // with nothing closer than ~2 m, so pushing near out to 2.0 gains ~4-5x



    // depth precision at range and kills distant-city z-fighting flicker.



    const targetNear = this.mode === 'hood' ? 0.08 : 2.0;



    if (Math.abs(camera.near - targetNear) > 1e-3) {



      camera.near = targetNear;



    }



    camera.fov = lerp(camera.fov, targetFov, 1 - Math.exp(-10 * dt));



    camera.updateProjectionMatrix();



  }



}



