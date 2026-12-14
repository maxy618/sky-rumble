import { Vec3 } from '../physics/math';

export interface BoxCollider {
  id: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  kind: 'building' | 'bridge' | 'ship' | 'balloon';
  radius?: number;
  center?: Vec3;
  onHit?: () => void;
}

export interface CollisionHit {
  collider: BoxCollider;
  pushOut: Vec3;
  normal: Vec3;
}

export class ColliderWorld {
  public readonly boxes: BoxCollider[] = [];
  public readonly dynamicBalloons: Array<{
    id: string;
    pos: Vec3;
    radius: number;
    alive: boolean;
    onPop: () => void;
  }> = [];

  public addBox(b: BoxCollider): void {
    this.boxes.push(b);
  }

  public addBalloon(id: string, pos: Vec3, radius: number, onPop: () => void): void {
    this.dynamicBalloons.push({ id, pos, radius, alive: true, onPop });
  }

  public queryPointCollisionDetailed(pos: Vec3, radius: number): CollisionHit | null {
    for (const b of this.boxes) {
      if (
        pos.x + radius >= b.minX &&
        pos.x - radius <= b.maxX &&
        pos.y + radius >= b.minY &&
        pos.y - radius <= b.maxY &&
        pos.z + radius >= b.minZ &&
        pos.z - radius <= b.maxZ
      ) {
        const penNegX = pos.x + radius - b.minX;
        const penPosX = b.maxX - (pos.x - radius);
        const penNegY = pos.y + radius - b.minY;
        const penPosY = b.maxY - (pos.y - radius);
        const penNegZ = pos.z + radius - b.minZ;
        const penPosZ = b.maxZ - (pos.z - radius);

        const candidates: Array<{ pen: number; nx: number; ny: number; nz: number }> = [
          { pen: penNegX, nx: -1, ny: 0, nz: 0 },
          { pen: penPosX, nx: 1, ny: 0, nz: 0 },
          { pen: penNegY, nx: 0, ny: -1, nz: 0 },
          { pen: penPosY, nx: 0, ny: 1, nz: 0 },
          { pen: penNegZ, nx: 0, ny: 0, nz: -1 },
          { pen: penPosZ, nx: 0, ny: 0, nz: 1 },
        ];
        let best = candidates[0];
        for (let i = 1; i < candidates.length; i++) {
          if (candidates[i].pen < best.pen) {
            best = candidates[i];
          }
        }
        const pushDist = best.pen + 0.02;
        return {
          collider: b,
          pushOut: { x: best.nx * pushDist, y: best.ny * pushDist, z: best.nz * pushDist },
          normal: { x: best.nx, y: best.ny, z: best.nz },
        };
      }
    }
    for (const bl of this.dynamicBalloons) {
      if (!bl.alive) continue;
      const dx = pos.x - bl.pos.x;
      const dy = pos.y - bl.pos.y;
      const dz = pos.z - bl.pos.z;
      const rSum = radius + bl.radius;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq <= rSum * rSum) {
        bl.alive = false;
        bl.onPop();
        const dist = Math.sqrt(dSq) || 1;
        const nx = dx / dist;
        const ny = dy / dist;
        const nz = dz / dist;
        const pushDist = Math.max(0, rSum - dist);
        return {
          collider: {
            id: bl.id,
            minX: bl.pos.x - bl.radius,
            maxX: bl.pos.x + bl.radius,
            minY: bl.pos.y - bl.radius,
            maxY: bl.pos.y + bl.radius,
            minZ: bl.pos.z - bl.radius,
            maxZ: bl.pos.z + bl.radius,
            kind: 'balloon',
          },
          pushOut: { x: nx * pushDist, y: ny * pushDist, z: nz * pushDist },
          normal: { x: nx, y: ny, z: nz },
        };
      }
    }
    return null;
  }

  public queryPointCollision(pos: Vec3, radius: number): BoxCollider | null {
    return this.queryPointCollisionDetailed(pos, radius)?.collider ?? null;
  }

  public querySegmentHit(
    prev: Vec3,
    next: Vec3,
    getTerrainHeight: (x: number, z: number) => number,
  ): { hit: boolean; pos: Vec3; isWater: boolean; targetBalloonId?: string } | null {
    // Sample midpoint + endpoint against terrain
    const mx = (prev.x + next.x) * 0.5;
    const my = (prev.y + next.y) * 0.5;
    const mz = (prev.z + next.z) * 0.5;

    const th = getTerrainHeight(next.x, next.z);
    if (next.y <= th) {
      return {
        hit: true,
        pos: { x: next.x, y: th, z: next.z },
        isWater: th <= 0.1,
      };
    }

    // Check balloons
    for (const bl of this.dynamicBalloons) {
      if (!bl.alive) continue;
      const dx = mx - bl.pos.x;
      const dy = my - bl.pos.y;
      const dz = mz - bl.pos.z;
      if (dx * dx + dy * dy + dz * dz <= (bl.radius + 1.5) * (bl.radius + 1.5)) {
        bl.alive = false;
        bl.onPop();
        return { hit: true, pos: { ...bl.pos }, isWater: false, targetBalloonId: bl.id };
      }
    }

    // Check static boxes
    for (const b of this.boxes) {
      if (
        mx >= b.minX &&
        mx <= b.maxX &&
        my >= b.minY &&
        my <= b.maxY &&
        mz >= b.minZ &&
        mz <= b.maxZ
      ) {
        return { hit: true, pos: { x: mx, y: my, z: mz }, isWater: false };
      }
    }

    return null;
  }
}
