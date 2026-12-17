import * as THREE from 'three';
import { getBombSpec, BombSpec } from '../data/bombs';
import { createBombMesh } from '../entities/bombMesh';
import { Vec3 } from './math';

const GRAVITY = 9.81;
/** Bombs are released at aircraft level and only start to drop cleanly. */
const RELEASE_SINK_M = 0.6;

export interface BombDropOptions {
  bombId: string;
  /** Release point in world space (the rack station transformed by the model). */
  pos: Vec3;
  /** Aircraft velocity at release. */
  vel: Vec3;
  team: 'blue' | 'red';
  ownerId: string;
  quat: { x: number; y: number; z: number; w: number };
}

export interface BombImpact {
  spec: BombSpec;
  pos: Vec3;
  team: 'blue' | 'red';
  ownerId: string;
  /** Seconds the bomb spent in the air (used for camera-shake falloff). */
  flightSec: number;
}

export interface BombSolution {
  point: Vec3;
  timeSec: number;
  /** Velocity at impact, for the impact-predictor marker's landing angle. */
  impactVel: Vec3;
}

interface ActiveBomb {
  spec: BombSpec;
  pos: Vec3;
  vel: Vec3;
  mesh: THREE.Group;
  ageSec: number;
  team: 'blue' | 'red';
  ownerId: string;
}

/**
 * Real, dropped ordnance. Bombs retain the aircraft's velocity, fall under
 * gravity with quadratic drag, and report their impact once they reach the
 * terrain. Nothing here awards score — the ground battle resolves damage.
 */
export class BombSystem {
  public readonly active: ActiveBomb[] = [];
  private readonly scene: THREE.Scene;
  private readonly tmpDir = new THREE.Vector3();
  private readonly forward = new THREE.Vector3(0, 0, -1);

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public get count(): number {
    return this.active.length;
  }

  public drop(opts: BombDropOptions): ActiveBomb | null {
    const spec = getBombSpec(opts.bombId);
    if (!spec) return null;
    const { group } = createBombMesh(spec);
    const pos = { x: opts.pos.x, y: opts.pos.y, z: opts.pos.z };
    const vel = {
      x: opts.vel.x * 0.99,
      y: opts.vel.y * 0.99 - RELEASE_SINK_M,
      z: opts.vel.z * 0.99,
    };
    group.position.set(pos.x, pos.y, pos.z);
    group.castShadow = true;
    this.scene.add(group);
    const bomb: ActiveBomb = {
      spec,
      pos,
      vel,
      mesh: group,
      ageSec: 0,
      team: opts.team,
      ownerId: opts.ownerId,
    };
    this.active.push(bomb);
    return bomb;
  }

  /** Integrates every live bomb and returns the impacts that happened. */
  public step(dt: number, groundHeight: (x: number, z: number) => number): BombImpact[] {
    if (this.active.length === 0) return [];
    const impacts: BombImpact[] = [];
    // Fixed sub-steps keep fast bombs from tunnelling through ridges.
    const steps = Math.min(6, Math.max(1, Math.ceil(dt / (1 / 120))));
    const h = dt / steps;

    for (let b = this.active.length - 1; b >= 0; b--) {
      const bomb = this.active[b];
      let hit = false;
      for (let s = 0; s < steps && !hit; s++) {
        bomb.ageSec += h;
        const speed = Math.hypot(bomb.vel.x, bomb.vel.y, bomb.vel.z);
        const dragK = bomb.spec.drag * speed;
        bomb.vel.x -= bomb.vel.x * dragK * h;
        bomb.vel.y -= (GRAVITY + bomb.vel.y * dragK) * h;
        bomb.vel.z -= bomb.vel.z * dragK * h;
        bomb.pos.x += bomb.vel.x * h;
        bomb.pos.y += bomb.vel.y * h;
        bomb.pos.z += bomb.vel.z * h;

        const ground = Math.max(0, groundHeight(bomb.pos.x, bomb.pos.z));
        if (bomb.pos.y <= ground + 0.12 || bomb.ageSec > 30) {
          bomb.pos.y = Math.max(ground + 0.05, bomb.pos.y);
          hit = true;
        }
      }

      bomb.mesh.position.set(bomb.pos.x, bomb.pos.y, bomb.pos.z);
      const vLen = Math.hypot(bomb.vel.x, bomb.vel.y, bomb.vel.z);
      if (vLen > 0.01) {
        this.tmpDir.set(bomb.vel.x / vLen, bomb.vel.y / vLen, bomb.vel.z / vLen);
        bomb.mesh.quaternion.setFromUnitVectors(this.forward, this.tmpDir);
      }

      if (hit) {
        this.scene.remove(bomb.mesh);
        bomb.mesh.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) {
            (o as THREE.Mesh).geometry?.dispose?.();
          }
        });
        this.active.splice(b, 1);
        impacts.push({
          spec: bomb.spec,
          pos: { ...bomb.pos },
          team: bomb.team,
          ownerId: bomb.ownerId,
          flightSec: bomb.ageSec,
        });
      }
    }
    return impacts;
  }

  public clear(): void {
    for (const bomb of this.active) {
      this.scene.remove(bomb.mesh);
    }
    this.active.length = 0;
  }
}

/**
 * Predicts where a bomb released right now would land. Runs the same drag +
 * gravity model the live bombs use, so the sight and the bomb agree.
 */
export function predictBombImpact(
  spec: BombSpec,
  pos: Vec3,
  vel: Vec3,
  groundHeight: (x: number, z: number) => number,
  maxSec = 16,
): BombSolution | null {
  let px = pos.x;
  let py = pos.y;
  let pz = pos.z;
  let vx = vel.x * 0.99;
  let vy = vel.y * 0.99 - RELEASE_SINK_M;
  let vz = vel.z * 0.99;
  const h = 1 / 60;

  for (let t = 0; t < maxSec; t += h) {
    const speed = Math.hypot(vx, vy, vz);
    const dragK = spec.drag * speed;
    vx -= vx * dragK * h;
    vy -= (GRAVITY + vy * dragK) * h;
    vz -= vz * dragK * h;
    px += vx * h;
    py += vy * h;
    pz += vz * h;

    const ground = Math.max(0, groundHeight(px, pz));
    if (py <= ground) {
      return {
        point: { x: px, y: ground, z: pz },
        timeSec: t + h,
        impactVel: { x: vx, y: vy, z: vz },
      };
    }
  }
  return null;
}
