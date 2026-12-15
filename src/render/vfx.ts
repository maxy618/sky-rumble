import * as THREE from 'three';
import { Projectile } from '../physics/ballistics';
import { Vec3 } from '../physics/math';

interface PuffParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
  color: THREE.Color;
}

export class VfxSystem {
  private tracerMesh: THREE.InstancedMesh;
  private puffMesh: THREE.InstancedMesh;
  private fireMesh: THREE.InstancedMesh;
  private puffs: PuffParticle[] = [];
  private fires: PuffParticle[] = [];
  private readonly maxTracers = 360;
  private readonly maxPuffs = 480;
  private readonly maxFires = 180;

  private dummy = new THREE.Object3D();
  private upVec = new THREE.Vector3(0, 1, 0);
  private xAxis = new THREE.Vector3(1, 0, 0);
  private dirVec = new THREE.Vector3();
  private tmpColor = new THREE.Color();

  constructor(scene: THREE.Scene) {
    // Glowing HDR ShKAS tracer streaks (sleek bright forward bolts, never poking behind muzzle)
    const tracerGeo = new THREE.CylinderGeometry(0.11, 0.05, 1.0, 5);
    const tracerMat = new THREE.MeshBasicMaterial({
      color: 0xfff3ad,
      toneMapped: false,
    });
    this.tracerMesh = new THREE.InstancedMesh(tracerGeo, tracerMat, this.maxTracers);
    this.tracerMesh.frustumCulled = false;
    this.tracerMesh.count = 0;
    scene.add(this.tracerMesh);

    // Stylized soft semi-transparent puffs (smoke, splash spray, gunsmoke, runway dust)
    const puffGeo = new THREE.IcosahedronGeometry(0.5, 1);
    const puffMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.0,
      transparent: true,
      opacity: 0.54,
      depthWrite: false,
    });
    puffMat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
        float vfxNearFade = smoothstep(4.5, 14.0, length(vViewPosition));
        diffuseColor.a *= vfxNearFade;
        if (diffuseColor.a < 0.02) discard;
        #include <opaque_fragment>
        `,
      );
    };
    puffMat.customProgramCacheKey = () => 'vfx-puff-nearfade-v3';
    this.puffMesh = new THREE.InstancedMesh(puffGeo, puffMat, this.maxPuffs);
    this.puffMesh.frustumCulled = false;
    this.puffMesh.count = 0;
    scene.add(this.puffMesh);

    // Additive HDR fireballs & glowing sparks for explosions, crashes & balloon bursts
    const fireGeo = new THREE.IcosahedronGeometry(0.5, 1);
    const fireMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.fireMesh = new THREE.InstancedMesh(fireGeo, fireMat, this.maxFires);
    this.fireMesh.frustumCulled = false;
    this.fireMesh.count = 0;
    scene.add(this.fireMesh);

    for (let i = 0; i < this.maxPuffs; i++) {
      this.puffs.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 1,
        startScale: 0.4,
        endScale: 1.5,
        color: new THREE.Color(0xffffff),
      });
    }
    for (let i = 0; i < this.maxFires; i++) {
      this.fires.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.5,
        startScale: 1.0,
        endScale: 3.0,
        color: new THREE.Color(0xff9b32),
      });
    }
  }

  public spawnPuff(
    pos: Vec3,
    vel: Vec3,
    colorHex: number,
    startScale: number,
    endScale: number,
    maxAge: number,
  ): void {
    const slot = this.puffs.find((p) => !p.active) ?? this.puffs[0];
    slot.active = true;
    slot.pos.set(pos.x, pos.y, pos.z);
    slot.vel.set(vel.x, vel.y, vel.z);
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.color.setHex(colorHex);
  }

  public spawnImpactSparks(pos: Vec3): void {
    // Brighter, denser hit feedback from the same pools (no extra draws):
    // orange puff sparks + a hot core flash per impact.
    for (let i = 0; i < 7; i++) {
      this.spawnPuff(
        pos,
        {
          x: (Math.random() - 0.5) * 14,
          y: Math.random() * 10 + 2,
          z: (Math.random() - 0.5) * 14,
        },
        0xffaa33,
        0.42,
        0.05,
        0.34,
      );
    }
    this.spawnFireball(pos, { x: 0, y: 1.5, z: 0 }, 0xffe9b0, 0.5, 0.08, 0.16);
  }

  public spawnWaterSplash(x: number, z: number): void {
    for (let i = 0; i < 6; i++) {
      this.spawnPuff(
        { x: x + (Math.random() - 0.5) * 2, y: 0.4, z: z + (Math.random() - 0.5) * 2 },
        {
          x: (Math.random() - 0.5) * 8,
          y: 7 + Math.random() * 7,
          z: (Math.random() - 0.5) * 8,
        },
        0xe8f8ff,
        0.65,
        2.2,
        0.65,
      );
    }
  }

  public spawnEngineSmoke(pos: Vec3): void {
    this.spawnPuff(
      pos,
      { x: (Math.random() - 0.5) * 1.8, y: 1.4, z: (Math.random() - 0.5) * 1.8 },
      0x40444a,
      0.42,
      1.45,
      1.15,
    );
  }

  public spawnOverheatVapor(pos: Vec3): void {
    this.spawnPuff(
      pos,
      { x: (Math.random() - 0.5) * 1.4, y: 1.1, z: (Math.random() - 0.5) * 1.4 },
      0xd8dee6,
      0.24,
      0.85,
      0.55,
    );
  }

  public spawnFuelLeakTrail(pos: Vec3, vel: Vec3): void {
    this.spawnPuff(
      pos,
      {
        x: vel.x * 0.12 + (Math.random() - 0.5) * 1.6,
        y: vel.y * 0.12 + (Math.random() - 0.5) * 1.2,
        z: vel.z * 0.12 + (Math.random() - 0.5) * 1.6,
      },
      0xf2f7ff,
      0.22,
      1.15,
      0.65,
    );
  }

  private spawnFireball(
    pos: Vec3,
    vel: Vec3,
    colorHex: number,
    startScale: number,
    endScale: number,
    maxAge: number,
  ): void {
    const slot = this.fires.find((f) => !f.active) ?? this.fires[0];
    slot.active = true;
    slot.pos.set(pos.x, pos.y, pos.z);
    slot.vel.set(vel.x, vel.y, vel.z);
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.color.setHex(colorHex);
  }

  public spawnMuzzleSmoke(pos: Vec3, vel: Vec3): void {
    this.spawnPuff(
      pos,
      {
        x: vel.x * 0.25 + (Math.random() - 0.5) * 1.6,
        y: vel.y * 0.25 + 0.6 + Math.random() * 0.9,
        z: vel.z * 0.25 + (Math.random() - 0.5) * 1.6,
      },
      0xe0dbd0,
      0.2,
      0.85,
      0.34,
    );
  }

  public spawnExplosion(pos: Vec3, scale = 1.0): void {
    // Blinding white-gold blast core + secondary shock flash (same pool,
    // zero extra draw calls — bigger, brighter, longer-lived).
    this.spawnFireball(pos, { x: 0, y: 2.0 * scale, z: 0 }, 0xfff6d2, 2.6 * scale, 9.0 * scale, 0.3);
    this.spawnFireball(pos, { x: 0, y: 1.0 * scale, z: 0 }, 0xffd9a0, 1.4 * scale, 13.0 * scale, 0.42);

    // Expanding fiery orange/amber fireballs
    for (let i = 0; i < 9; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (3 + Math.random() * 9) * scale;
      this.spawnFireball(
        {
          x: pos.x + (Math.random() - 0.5) * 2.2 * scale,
          y: pos.y + Math.random() * 1.6 * scale,
          z: pos.z + (Math.random() - 0.5) * 2.2 * scale,
        },
        { x: Math.cos(a) * spd, y: (4 + Math.random() * 10) * scale, z: Math.sin(a) * spd },
        i % 2 === 0 ? 0xff7b1c : 0xffb347,
        2.2 * scale,
        6.4 * scale,
        0.55 + Math.random() * 0.35,
      );
    }

    // Glowing radial sparks
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (14 + Math.random() * 24) * scale;
      this.spawnFireball(
        pos,
        { x: Math.cos(a) * spd, y: (6 + Math.random() * 16) * scale, z: Math.sin(a) * spd },
        0xffdf78,
        0.55 * scale,
        0.15 * scale,
        0.4 + Math.random() * 0.35,
      );
    }

    // Thick rising soot plumes
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (2 + Math.random() * 7) * scale;
      this.spawnPuff(
        {
          x: pos.x + (Math.random() - 0.5) * 3.0 * scale,
          y: pos.y + Math.random() * 2.0 * scale,
          z: pos.z + (Math.random() - 0.5) * 3.0 * scale,
        },
        { x: Math.cos(a) * spd, y: (6 + Math.random() * 12) * scale, z: Math.sin(a) * spd },
        i % 3 === 0 ? 0x1e2024 : 0x383a40,
        3.0 * scale,
        11.0 * scale,
        1.9 + Math.random() * 1.3,
      );
    }
  }

  public spawnBalloonBurst(pos: Vec3, colorHex: number): void {
    // Burner propane flash + embers + colorful canvas panels + steam cloud
    this.spawnFireball(pos, { x: 0, y: 3, z: 0 }, 0xffa63a, 3.0, 9.5, 0.36);
    for (let i = 0; i < 4; i++) {
      this.spawnFireball(
        pos,
        { x: (Math.random() - 0.5) * 14, y: 4 + Math.random() * 12, z: (Math.random() - 0.5) * 14 },
        0xffd268,
        2.0,
        5.5,
        0.52,
      );
    }
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 7 + Math.random() * 16;
      this.spawnPuff(
        { x: pos.x + (Math.random() - 0.5) * 8, y: pos.y + (Math.random() - 0.5) * 8, z: pos.z + (Math.random() - 0.5) * 8 },
        { x: Math.cos(a) * spd, y: 2 + Math.random() * 12, z: Math.sin(a) * spd },
        i % 4 === 0 ? 0x2c2f34 : colorHex,
        1.6,
        0.4,
        0.95,
      );
    }
    for (let i = 0; i < 8; i++) {
      this.spawnPuff(
        pos,
        { x: (Math.random() - 0.5) * 10, y: 4 + Math.random() * 8, z: (Math.random() - 0.5) * 10 },
        0xf7f5ef,
        2.8,
        6.2,
        1.05,
      );
    }
  }

  public spawnRunwayDust(pos: Vec3): void {
    this.spawnPuff(
      pos,
      { x: (Math.random() - 0.5) * 1.4, y: 0.38, z: (Math.random() - 0.5) * 1.4 },
      0xd4c3a3,
      0.14,
      0.42,
      0.34,
    );
  }

  public update(dt: number, projectiles: readonly Projectile[]): void {
    // 1. Update glowing tracers (only draw once clear ahead of gun barrel!)
    let tCount = 0;
    for (const p of projectiles) {
      if (!p.active || !p.isTracer || tCount >= this.maxTracers) continue;
      this.dirVec.set(p.vel.x, p.vel.y, p.vel.z);
      const speed = this.dirVec.length();
      if (speed < 1) continue;
      const distTraveled = p.ageSec * speed;
      if (distTraveled < 2.2) continue;
      this.dirVec.divideScalar(speed);
      const streakLen = Math.min(16.0, distTraveled - 1.0);

      this.dummy.position.set(p.pos.x, p.pos.y, p.pos.z).addScaledVector(this.dirVec, -streakLen * 0.5);
      if (this.dirVec.y < -0.999) {
        this.dummy.quaternion.setFromAxisAngle(this.xAxis, Math.PI);
      } else {
        this.dummy.quaternion.setFromUnitVectors(this.upVec, this.dirVec);
      }
      this.dummy.scale.set(1, streakLen, 1);
      this.dummy.updateMatrix();
      this.tracerMesh.setMatrixAt(tCount, this.dummy.matrix);
      tCount++;
    }
    this.tracerMesh.count = tCount;
    if (tCount > 0) this.tracerMesh.instanceMatrix.needsUpdate = true;

    // 2. Update additive fireballs
    let fCount = 0;
    for (const fb of this.fires) {
      if (!fb.active) continue;
      fb.age += dt;
      if (fb.age >= fb.maxAge) {
        fb.active = false;
        continue;
      }
      fb.pos.addScaledVector(fb.vel, dt);
      fb.vel.multiplyScalar(Math.max(0, 1 - 2.8 * dt));
      fb.vel.y += 4.2 * dt; // warm buoyant thermal rise
      const t = fb.age / fb.maxAge;
      const sc = fb.startScale + (fb.endScale - fb.startScale) * t;
      if (fCount < this.maxFires) {
        this.dummy.position.copy(fb.pos);
        this.dummy.quaternion.identity();
        this.dummy.scale.setScalar(Math.max(0.02, sc));
        this.dummy.updateMatrix();
        this.fireMesh.setMatrixAt(fCount, this.dummy.matrix);
        this.tmpColor.copy(fb.color).multiplyScalar(Math.max(0, 1 - t * t));
        this.fireMesh.setColorAt(fCount, this.tmpColor);
        fCount++;
      }
    }
    this.fireMesh.count = fCount;
    if (fCount > 0) {
      this.fireMesh.instanceMatrix.needsUpdate = true;
      if (this.fireMesh.instanceColor) this.fireMesh.instanceColor.needsUpdate = true;
    }

    // 3. Update puffs
    let pCount = 0;
    for (const pf of this.puffs) {
      if (!pf.active) continue;
      pf.age += dt;
      if (pf.age >= pf.maxAge) {
        pf.active = false;
        continue;
      }
      pf.pos.addScaledVector(pf.vel, dt);
      pf.vel.multiplyScalar(Math.max(0, 1 - 2.2 * dt));
      const t = pf.age / pf.maxAge;
      const sc = pf.startScale + (pf.endScale - pf.startScale) * t;
      const fadeScale = sc * (1 - t * 0.35);

      if (pCount < this.maxPuffs) {
        this.dummy.position.copy(pf.pos);
        this.dummy.quaternion.identity();
        this.dummy.scale.setScalar(Math.max(0.02, fadeScale));
        this.dummy.updateMatrix();
        this.puffMesh.setMatrixAt(pCount, this.dummy.matrix);
        this.puffMesh.setColorAt(pCount, pf.color);
        pCount++;
      }
    }
    this.puffMesh.count = pCount;
    if (pCount > 0) {
      this.puffMesh.instanceMatrix.needsUpdate = true;
      if (this.puffMesh.instanceColor) this.puffMesh.instanceColor.needsUpdate = true;
    }
  }
}
