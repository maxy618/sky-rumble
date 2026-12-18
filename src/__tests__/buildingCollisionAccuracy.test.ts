import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ColliderWorld } from '../world/colliderWorld';
import { buildTownAndHarbor } from '../world/townAndHarbor';
import { resolveGroundVehicleBuildingCollisions } from '../physics/buildingCollision';

describe('Building collider accuracy and ground-vehicle collisions', () => {
  it('registers a solid box collider for every visible downtown tower footprint', () => {
    const scene = new THREE.Scene();
    const colliders = new ColliderWorld();
    buildTownAndHarbor(scene, colliders);

    const towerBoxes = colliders.boxes.filter((b) => /^downtown_tower_\d+$/.test(b.id));
    expect(towerBoxes.length).toBeGreaterThan(40);

    // Visual tower bodies are instanced unit boxes scaled to (w, h, d).
    // Read the largest XZ footprint at each tower centre and require the
    // collider to describe the same footprint (body + 5 m podium + margin).
    const visualCentres = new Map<string, Array<{ x: number; z: number; w: number; d: number }>>();
    scene.traverse((obj) => {
      if (!(obj instanceof THREE.InstancedMesh) || obj.count === 0) return;
      const m = new THREE.Matrix4();
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      for (let i = 0; i < obj.count; i++) {
        obj.getMatrixAt(i, m);
        m.decompose(pos, quat, scale);
        if (scale.x < 5 || scale.z < 5) continue; // skip masts/antennas
        const key = `${pos.x.toFixed(1)}:${pos.z.toFixed(1)}`;
        const list = visualCentres.get(key) ?? [];
        list.push({ x: pos.x, z: pos.z, w: scale.x, d: scale.z });
        visualCentres.set(key, list);
      }
    });

    let matched = 0;
    for (const b of towerBoxes) {
      const cx = (b.minX + b.maxX) * 0.5;
      const cz = (b.minZ + b.maxZ) * 0.5;
      const visuals = visualCentres.get(`${cx.toFixed(1)}:${cz.toFixed(1)}`);
      if (!visuals) continue;
      const actualHalfX = b.obbHalfX ?? (b.maxX - b.minX) * 0.5;
      const actualHalfZ = b.obbHalfZ ?? (b.maxZ - b.minZ) * 0.5;
      // The podium layer (body width + 5 m) is the layer the collider wraps.
      const visual = visuals.find(
        (v) =>
          Math.abs((v.w + 0.3) * 0.5 - actualHalfX) < 0.35 &&
          Math.abs((v.d + 0.3) * 0.5 - actualHalfZ) < 0.35,
      );
      expect(visual, `no visual footprint matched collider ${b.id}`).toBeDefined();
      if (!visual) continue;
      matched++;
      const hit = colliders.queryPointCollisionDetailed(
        { x: cx, y: (b.minY + b.maxY) * 0.5, z: cz },
        0.1,
      );
      expect(hit?.collider.id).toBe(b.id);
    }
    expect(matched).toBeGreaterThan(35);
  });

  it('pushes a ground vehicle out of a building instead of driving through it', () => {
    const colliders = new ColliderWorld();
    colliders.addBox({
      id: 'test_house',
      minX: -10,
      maxX: 10,
      minY: 0,
      maxY: 20,
      minZ: -10,
      maxZ: 10,
      kind: 'building',
    });
    const host = { id: 'bt7', pos: { x: 0, y: 2, z: 0 }, radiusM: 2.2 };
    expect(resolveGroundVehicleBuildingCollisions(colliders, host)).toBe(true);
    const distance = Math.max(Math.abs(host.pos.x), Math.abs(host.pos.z));
    expect(distance).toBeGreaterThanOrEqual(12);
    expect(resolveGroundVehicleBuildingCollisions(colliders, host)).toBe(false);
  });
});
