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

  public queryPointCollision(pos: Vec3, radius: number): BoxCollider | null {
    for (const b of this.boxes) {
      if (
        pos.x + radius >= b.minX &&
        pos.x - radius <= b.maxX &&
        pos.y + radius >= b.minY &&
        pos.y - radius <= b.maxY &&
        pos.z + radius >= b.minZ &&
        pos.z - radius <= b.maxZ
      ) {
        return b;
      }
    }
    for (const bl of this.dynamicBalloons) {
      if (!bl.alive) continue;
      const dx = pos.x - bl.pos.x;
      const dy = pos.y - bl.pos.y;
      const dz = pos.z - bl.pos.z;
      const rSum = radius + bl.radius;
      if (dx * dx + dy * dy + dz * dz <= rSum * rSum) {
        bl.alive = false;
        bl.onPop();
        return {
          id: bl.id,
          minX: bl.pos.x - bl.radius,
          maxX: bl.pos.x + bl.radius,
          minY: bl.pos.y - bl.radius,
          maxY: bl.pos.y + bl.radius,
          minZ: bl.pos.z - bl.radius,
          maxZ: bl.pos.z + bl.radius,
          kind: 'balloon',
        };
      }
    }
    return null;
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
