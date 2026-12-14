import * as THREE from 'three';
import { ColliderWorld } from '../world/colliderWorld';
import { Vec3 } from './math';

export interface DebrisPiece {
  mesh: THREE.Object3D;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  ageSec: number;
  maxAgeSec: number;
  settled: boolean;
  splashed: boolean;
}

export class DebrisSystem {
  public readonly pieces: DebrisPiece[] = [];
  private readonly scene: THREE.Scene;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public spawnFromPart(
    partMesh: THREE.Object3D,
    aircraftVel: Vec3,
    extraImpulse: Vec3 = { x: 0, y: 2.5, z: 0 },
  ): void {
    // Detach cleanly into world space preserving exact world transform
    const worldPos = new THREE.Vector3();
    const worldQuat = new THREE.Quaternion();
    const worldScale = new THREE.Vector3();
    partMesh.getWorldPosition(worldPos);
    partMesh.getWorldQuaternion(worldQuat);
    partMesh.getWorldScale(worldScale);

    const clone = partMesh.clone(true);
    partMesh.visible = false;

    clone.position.copy(worldPos);
    clone.quaternion.copy(worldQuat);
    clone.scale.copy(worldScale);
    clone.visible = true;
    this.scene.add(clone);

    const vel = new THREE.Vector3(
      aircraftVel.x + extraImpulse.x + (Math.random() - 0.5) * 8,
      aircraftVel.y + extraImpulse.y + Math.random() * 5,
      aircraftVel.z + extraImpulse.z + (Math.random() - 0.5) * 8,
    );
    const angVel = new THREE.Vector3(
      (Math.random() - 0.5) * 6.5,
      (Math.random() - 0.5) * 5.0,
      (Math.random() - 0.5) * 8.5,
    );

    this.pieces.push({
      mesh: clone,
      vel,
      angVel,
      ageSec: 0,
      maxAgeSec: 18,
      settled: false,
      splashed: false,
    });
  }

  public update(
    dt: number,
    getTerrainHeight: (x: number, z: number) => number,
    onWaterSplash?: (x: number, z: number) => void,
    colliders?: ColliderWorld,
  ): void {
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const p = this.pieces[i];
      p.ageSec += dt;
      if (p.ageSec >= p.maxAgeSec) {
        this.scene.remove(p.mesh);
        this.pieces.splice(i, 1);
        continue;
      }

      if (p.settled) continue;

      p.vel.y -= 9.81 * dt;
      p.vel.multiplyScalar(Math.max(0, 1 - 0.35 * dt));
      p.mesh.position.addScaledVector(p.vel, dt);

      // Apply tumble rotation
      const rx = p.angVel.x * dt;
      const ry = p.angVel.y * dt;
      const rz = p.angVel.z * dt;
      p.mesh.rotation.x += rx;
      p.mesh.rotation.y += ry;
      p.mesh.rotation.z += rz;
      p.angVel.multiplyScalar(Math.max(0, 1 - 0.25 * dt));

      if (colliders) {
        const hit = colliders.queryPointCollisionDetailed(
          { x: p.mesh.position.x, y: p.mesh.position.y, z: p.mesh.position.z },
          0.55,
        );
        if (hit && hit.collider.kind !== 'balloon') {
          p.mesh.position.x += hit.pushOut.x;
          p.mesh.position.y += hit.pushOut.y;
          p.mesh.position.z += hit.pushOut.z;
          const vn = p.vel.x * hit.normal.x + p.vel.y * hit.normal.y + p.vel.z * hit.normal.z;
          if (vn < 0) {
            p.vel.x -= 1.25 * vn * hit.normal.x;
            p.vel.y -= 1.25 * vn * hit.normal.y;
            p.vel.z -= 1.25 * vn * hit.normal.z;
          }
          p.vel.multiplyScalar(0.55);
        }
      }

      const groundY = getTerrainHeight(p.mesh.position.x, p.mesh.position.z);
      if (groundY <= 0.05 && p.mesh.position.y <= 0.1) {
        if (!p.splashed) {
          p.splashed = true;
          onWaterSplash?.(p.mesh.position.x, p.mesh.position.z);
        }
        // Sink slowly in water
        p.vel.multiplyScalar(0.85);
        p.vel.y = -1.2;
        p.angVel.multiplyScalar(0.8);
        if (p.mesh.position.y < -3.0) {
          p.settled = true;
        }
      } else if (p.mesh.position.y <= groundY + 0.36) {
        p.mesh.position.y = groundY + 0.36;
        // High ground sliding friction so broken wings/parts decelerate realistically instead of skating
        const groundFriction = Math.exp(-5.5 * dt);
        p.vel.x *= groundFriction;
        p.vel.z *= groundFriction;
        p.angVel.multiplyScalar(Math.exp(-4.0 * dt));

        if (Math.abs(p.vel.y) > 2.4) {
          p.vel.y = -p.vel.y * 0.18;
        } else {
          p.vel.y = 0;
          if (Math.hypot(p.vel.x, p.vel.z) < 0.8) {
            p.vel.set(0, 0, 0);
            p.angVel.set(0, 0, 0);
            p.settled = true;
          }
        }
      }
    }
  }

  public clear(): void {
    for (const p of this.pieces) {
      this.scene.remove(p.mesh);
    }
    this.pieces.length = 0;
  }
}
