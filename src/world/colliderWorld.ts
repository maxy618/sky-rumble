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
  shape?: 'box' | 'cylinder';
  cylX?: number;
  cylZ?: number;
  cylRadius?: number;
  radius?: number;
  center?: Vec3;
  onHit?: () => void;
}

export interface CollisionHit {
  collider: BoxCollider;
  pushOut: Vec3;
  normal: Vec3;
}

const CELL_SIZE = 200;
const CELL_OFFSET = 1024;

function cellCoord(v: number): number {
  return Math.floor(v / CELL_SIZE);
}

function cellKey(cx: number, cz: number): number {
  return (cx + CELL_OFFSET) * 2048 + (cz + CELL_OFFSET);
}

/**
 * Static world collision registry with an O(1) 2D spatial hash grid (200 m cells),
 * keeping per-frame hull & bullet queries < 0.05 ms even with 1,000+ solid buildings.
 */
export class ColliderWorld {
  public readonly boxes: BoxCollider[] = [];
  public readonly dynamicBalloons: Array<{
    id: string;
    pos: Vec3;
    radius: number;
    alive: boolean;
    onPop: () => void;
  }> = [];

  private readonly grid = new Map<number, BoxCollider[]>();
  private queryStamp = 0;
  private readonly stampMap = new WeakMap<BoxCollider, number>();

  public addBox(b: BoxCollider): void {
    this.boxes.push(b);
    const x0 = cellCoord(b.minX);
    const x1 = cellCoord(b.maxX);
    const z0 = cellCoord(b.minZ);
    const z1 = cellCoord(b.maxZ);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const key = cellKey(cx, cz);
        let bucket = this.grid.get(key);
        if (!bucket) {
          bucket = [];
          this.grid.set(key, bucket);
        }
        bucket.push(b);
      }
    }
  }

  public addCylinder(
    id: string,
    cx: number,
    cz: number,
    radius: number,
    minY: number,
    maxY: number,
    kind: BoxCollider['kind'] = 'building',
  ): void {
    this.addBox({
      id,
      minX: cx - radius,
      maxX: cx + radius,
      minY,
      maxY,
      minZ: cz - radius,
      maxZ: cz + radius,
      kind,
      shape: 'cylinder',
      cylX: cx,
      cylZ: cz,
      cylRadius: radius,
    });
  }

  public addBalloon(id: string, pos: Vec3, radius: number, onPop: () => void): void {
    this.dynamicBalloons.push({ id, pos, radius, alive: true, onPop });
  }

  /** Visits every unique box overlapping the XZ rectangle exactly once; stops when visitor returns true. */
  private forEachBoxInRect(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    visit: (b: BoxCollider) => boolean,
  ): void {
    const stamp = ++this.queryStamp;
    const x0 = cellCoord(minX);
    const x1 = cellCoord(maxX);
    const z0 = cellCoord(minZ);
    const z1 = cellCoord(maxZ);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const bucket = this.grid.get(cellKey(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const b = bucket[i];
          if (this.stampMap.get(b) === stamp) continue;
          this.stampMap.set(b, stamp);
          if (visit(b)) return;
        }
      }
    }
  }

  public queryPointCollisionDetailed(pos: Vec3, radius: number): CollisionHit | null {
    let result: CollisionHit | null = null;
    this.forEachBoxInRect(pos.x - radius, pos.x + radius, pos.z - radius, pos.z + radius, (b) => {
      if (b.shape === 'cylinder' && b.cylX !== undefined && b.cylZ !== undefined && b.cylRadius !== undefined) {
        if (pos.y + radius < b.minY || pos.y - radius > b.maxY) return false;
        const dx = pos.x - b.cylX;
        const dz = pos.z - b.cylZ;
        const rSum = b.cylRadius + radius;
        const dSq = dx * dx + dz * dz;
        if (dSq > rSum * rSum) return false;

        const d = Math.sqrt(dSq);
        const radialPen = rSum - d;
        const topPen = b.maxY - (pos.y - radius);
        const botPen = pos.y + radius - b.minY;
        const nx = d > 1e-4 ? dx / d : 1;
        const nz = d > 1e-4 ? dz / d : 0;

        let bestPen = radialPen;
        let outNx = nx;
        let outNy = 0;
        let outNz = nz;
        if (topPen < bestPen) {
          bestPen = topPen;
          outNx = 0;
          outNy = 1;
          outNz = 0;
        }
        if (botPen < bestPen) {
          bestPen = botPen;
          outNx = 0;
          outNy = -1;
          outNz = 0;
        }
        const pushDist = bestPen + 0.02;
        result = {
          collider: b,
          pushOut: { x: outNx * pushDist, y: outNy * pushDist, z: outNz * pushDist },
          normal: { x: outNx, y: outNy, z: outNz },
        };
        return true;
      }

      if (
        pos.x + radius >= b.minX &&
        pos.x - radius <= b.maxX &&
        pos.y + radius >= b.minY &&
        pos.y - radius <= b.maxY &&
        pos.z + radius >= b.minZ &&
        pos.z - radius <= b.maxZ
      ) {
        const candidates: Array<{ pen: number; nx: number; ny: number; nz: number }> = [
          { pen: pos.x + radius - b.minX, nx: -1, ny: 0, nz: 0 },
          { pen: b.maxX - (pos.x - radius), nx: 1, ny: 0, nz: 0 },
          { pen: pos.y + radius - b.minY, nx: 0, ny: -1, nz: 0 },
          { pen: b.maxY - (pos.y - radius), nx: 0, ny: 1, nz: 0 },
          { pen: pos.z + radius - b.minZ, nx: 0, ny: 0, nz: -1 },
          { pen: b.maxZ - (pos.z - radius), nx: 0, ny: 0, nz: 1 },
        ];
        let best = candidates[0];
        for (let i = 1; i < candidates.length; i++) {
          if (candidates[i].pen < best.pen) best = candidates[i];
        }
        const pushDist = best.pen + 0.02;
        result = {
          collider: b,
          pushOut: { x: best.nx * pushDist, y: best.ny * pushDist, z: best.nz * pushDist },
          normal: { x: best.nx, y: best.ny, z: best.nz },
        };
        return true;
      }
      return false;
    });
    if (result) return result;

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
    const mx = (prev.x + next.x) * 0.5;
    const my = (prev.y + next.y) * 0.5;
    const mz = (prev.z + next.z) * 0.5;

    const th = getTerrainHeight(next.x, next.z);
    if (next.y <= th) {
      return { hit: true, pos: { x: next.x, y: th, z: next.z }, isWater: th <= 0.1 };
    }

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

    let hitPos: Vec3 | null = null;
    this.forEachBoxInRect(mx, mx, mz, mz, (b) => {
      if (b.shape === 'cylinder' && b.cylX !== undefined && b.cylZ !== undefined && b.cylRadius !== undefined) {
        if (my >= b.minY && my <= b.maxY) {
          const dx = mx - b.cylX;
          const dz = mz - b.cylZ;
          if (dx * dx + dz * dz <= b.cylRadius * b.cylRadius) {
            hitPos = { x: mx, y: my, z: mz };
            return true;
          }
        }
        return false;
      }
      if (mx >= b.minX && mx <= b.maxX && my >= b.minY && my <= b.maxY && mz >= b.minZ && mz <= b.maxZ) {
        hitPos = { x: mx, y: my, z: mz };
        return true;
      }
      return false;
    });
    if (hitPos) return { hit: true, pos: hitPos, isWater: false };
    return null;
  }
}
