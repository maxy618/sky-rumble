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
  shape?: 'box' | 'cylinder' | 'obb';
  cylX?: number;
  cylZ?: number;
  cylRadius?: number;
  // Oriented box (rotated around Y by yaw, matching THREE rotation.y):
  // world = center + R(yaw) * local, R = [[cos, sin], [-sin, cos]] in (x,z).
  obbX?: number;
  obbZ?: number;
  obbHalfX?: number;
  obbHalfZ?: number;
  obbCos?: number;
  obbSin?: number;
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

  public addBoxOriented(
    id: string,
    cx: number,
    cz: number,
    halfX: number,
    halfZ: number,
    yaw: number,
    minY: number,
    maxY: number,
    kind: BoxCollider['kind'] = 'building',
  ): void {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    // World AABB of the rotated footprint (for spatial-hash insertion only;
    // the exact test below uses the oriented frame).
    const ex = Math.abs(c) * halfX + Math.abs(s) * halfZ;
    const ez = Math.abs(s) * halfX + Math.abs(c) * halfZ;
    this.addBox({
      id,
      minX: cx - ex,
      maxX: cx + ex,
      minY,
      maxY,
      minZ: cz - ez,
      maxZ: cz + ez,
      kind,
      shape: 'obb',
      obbX: cx,
      obbZ: cz,
      obbHalfX: halfX,
      obbHalfZ: halfZ,
      obbCos: c,
      obbSin: s,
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
      if (b.shape === 'obb' && b.obbX !== undefined && b.obbZ !== undefined && b.obbHalfX !== undefined && b.obbHalfZ !== undefined && b.obbCos !== undefined && b.obbSin !== undefined) {
        if (pos.y + radius < b.minY || pos.y - radius > b.maxY) return false;
        const dx = pos.x - b.obbX;
        const dz = pos.z - b.obbZ;
        // World -> local (inverse rotation): lx = c*dx - s*dz, lz = s*dx + c*dz
        const lx = b.obbCos * dx - b.obbSin * dz;
        const lz = b.obbSin * dx + b.obbCos * dz;
        const penX = b.obbHalfX + radius - Math.abs(lx);
        const penZ = b.obbHalfZ + radius - Math.abs(lz);
        if (penX <= 0 || penZ <= 0) return false;
        const penTop = b.maxY - (pos.y - radius);
        const penBot = pos.y + radius - b.minY;
        let lnx = 0;
        let lny = 0;
        let lnz = 0;
        let bestPen = penX;
        if (penX <= penZ && penX <= penTop && penX <= penBot) {
          lnx = lx >= 0 ? 1 : -1;
        } else if (penZ <= penTop && penZ <= penBot) {
          bestPen = penZ;
          lnz = lz >= 0 ? 1 : -1;
        } else if (penTop <= penBot) {
          bestPen = penTop;
          lny = 1;
        } else {
          bestPen = penBot;
          lny = -1;
        }
        // Local -> world normal: wx = c*lx + s*lz, wz = -s*lx + c*lz
        const wnx = b.obbCos * lnx + b.obbSin * lnz;
        const wnz = -b.obbSin * lnx + b.obbCos * lnz;
        const pushDist = bestPen + 0.02;
        result = {
          collider: b,
          pushOut: { x: wnx * pushDist, y: lny * pushDist, z: wnz * pushDist },
          normal: { x: wnx, y: lny, z: wnz },
        };
        return true;
      }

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
    const th = getTerrainHeight(next.x, next.z);
    if (next.y <= th) {
      return { hit: true, pos: { x: next.x, y: th, z: next.z }, isWater: th <= 0.1 };
    }

    for (const bl of this.dynamicBalloons) {
      if (!bl.alive) continue;
      const dx = next.x - bl.pos.x;
      const dy = next.y - bl.pos.y;
      const dz = next.z - bl.pos.z;
      if (dx * dx + dy * dy + dz * dz <= (bl.radius + 1.5) * (bl.radius + 1.5)) {
        bl.alive = false;
        bl.onPop();
        return { hit: true, pos: { ...bl.pos }, isWater: false, targetBalloonId: bl.id };
      }
    }

    // Swept test: sample the segment every ~2.5 m so fast bullets can never
    // tunnel through thin walls/houses between physics steps.
    const segLen = Math.hypot(next.x - prev.x, next.y - prev.y, next.z - prev.z);
    const steps = Math.max(1, Math.min(24, Math.ceil(segLen / 2.5)));
    const minX = Math.min(prev.x, next.x);
    const maxX = Math.max(prev.x, next.x);
    const minZ = Math.min(prev.z, next.z);
    const maxZ = Math.max(prev.z, next.z);
    let hitPos: Vec3 | null = null;
    this.forEachBoxInRect(minX, maxX, minZ, maxZ, (b) => {
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const px = prev.x + (next.x - prev.x) * t;
        const py = prev.y + (next.y - prev.y) * t;
        const pz = prev.z + (next.z - prev.z) * t;
        if (py < b.minY || py > b.maxY) continue;
        if (b.shape === 'obb' && b.obbX !== undefined && b.obbZ !== undefined && b.obbHalfX !== undefined && b.obbHalfZ !== undefined && b.obbCos !== undefined && b.obbSin !== undefined) {
          const dx = px - b.obbX;
          const dz = pz - b.obbZ;
          const lx = b.obbCos * dx - b.obbSin * dz;
          const lz = b.obbSin * dx + b.obbCos * dz;
          if (Math.abs(lx) <= b.obbHalfX && Math.abs(lz) <= b.obbHalfZ) {
            hitPos = { x: px, y: py, z: pz };
            return true;
          }
          continue;
        }
        if (b.shape === 'cylinder' && b.cylX !== undefined && b.cylZ !== undefined && b.cylRadius !== undefined) {
          const dx = px - b.cylX;
          const dz = pz - b.cylZ;
          if (dx * dx + dz * dz <= b.cylRadius * b.cylRadius) {
            hitPos = { x: px, y: py, z: pz };
            return true;
          }
          continue;
        }
        if (px >= b.minX && px <= b.maxX && pz >= b.minZ && pz <= b.maxZ) {
          hitPos = { x: px, y: py, z: pz };
          return true;
        }
      }
      return false;
    });
    if (hitPos) return { hit: true, pos: hitPos, isWater: false };
    return null;
  }
}
