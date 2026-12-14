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
  private puffs: PuffParticle[] = [];
  private readonly maxTracers = 360;
  private readonly maxPuffs = 420;

  private dummy = new THREE.Object3D();
  private upVec = new THREE.Vector3(0, 1, 0);
  private dirVec = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    // Glowing ShKAS tracer streaks (sleek forward bolts, never poking behind muzzle)
    const tracerGeo = new THREE.CylinderGeometry(0.042, 0.022, 1.0, 5);
    const tracerMat = new THREE.MeshBasicMaterial({
      color: 0xffe47a,
      toneMapped: false,
    });
    this.tracerMesh = new THREE.InstancedMesh(tracerGeo, tracerMat, this.maxTracers);
    this.tracerMesh.frustumCulled = false;
    this.tracerMesh.count = 0;
    scene.add(this.tracerMesh);

    // Stylized soft semi-transparent puffs (smoke, splash spray, runway dust)
    const puffGeo = new THREE.IcosahedronGeometry(0.5, 1);
    const puffMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.0,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    puffMat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
        float vfxNearFade = smoothstep(5.5, 16.0, length(vViewPosition));
        diffuseColor.a *= vfxNearFade;
        if (diffuseColor.a < 0.02) discard;
        #include <opaque_fragment>
        `,
      );
    };
    puffMat.customProgramCacheKey = () => 'vfx-puff-nearfade-v2';
    this.puffMesh = new THREE.InstancedMesh(puffGeo, puffMat, this.maxPuffs);
    this.puffMesh.frustumCulled = false;
    this.puffMesh.count = 0;
    scene.add(this.puffMesh);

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
    for (let i = 0; i < 4; i++) {
      this.spawnPuff(
        pos,
        {
          x: (Math.random() - 0.5) * 14,
          y: Math.random() * 10 + 2,
          z: (Math.random() - 0.5) * 14,
        },
        0xffaa33,
        0.28,
        0.04,
        0.26,
      );
    }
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

  public spawnBalloonBurst(pos: Vec3, colorHex: number): void {
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 6 + Math.random() * 14;
      this.spawnPuff(
        { x: pos.x + (Math.random() - 0.5) * 8, y: pos.y + (Math.random() - 0.5) * 8, z: pos.z + (Math.random() - 0.5) * 8 },
        { x: Math.cos(a) * spd, y: 2 + Math.random() * 10, z: Math.sin(a) * spd },
        colorHex,
        1.4,
        0.35,
        0.85,
      );
    }
    for (let i = 0; i < 6; i++) {
      this.spawnPuff(
        pos,
        { x: (Math.random() - 0.5) * 9, y: 3 + Math.random() * 6, z: (Math.random() - 0.5) * 9 },
        0xfaf8f2,
        2.2,
        4.6,
        0.7,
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
      const streakLen = Math.min(10.5, distTraveled - 1.0);

      this.dummy.position.set(p.pos.x, p.pos.y, p.pos.z).addScaledVector(this.dirVec, -streakLen * 0.5);
      this.dummy.quaternion.setFromUnitVectors(this.upVec, this.dirVec);
      this.dummy.scale.set(1, streakLen, 1);
      this.dummy.updateMatrix();
      this.tracerMesh.setMatrixAt(tCount, this.dummy.matrix);
      tCount++;
    }
    this.tracerMesh.count = tCount;
    if (tCount > 0) this.tracerMesh.instanceMatrix.needsUpdate = true;

    // 2. Update puffs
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
