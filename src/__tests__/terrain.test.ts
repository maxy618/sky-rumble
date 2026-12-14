import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ColliderWorld } from '../world/colliderWorld';
import {
  APRON_SURFACE_Y,
  RUNWAY_SURFACE_Y,
  TERRAIN_SEGS,
  TERRAIN_SIZE,
  buildIslandTerrainMesh,
  getVisualTerrainHeight,
  queryTerrainForPhysics,
} from '../world/islandTerrain';

describe('Terrain Triangle Sync & Solid Building Colliders', () => {
  it('matches Three.js PlaneGeometry triangles on hills and canyons to sub-millimeter precision', () => {
    const scene = new THREE.Scene();
    const mesh = buildIslandTerrainMesh(scene);
    const posAttr = mesh.geometry.attributes.position as THREE.BufferAttribute;
    const indexAttr = mesh.geometry.getIndex()!;

    // Verify triangle vertex positions at steep canyon, ridge, mountain & plateau test coordinates
    const testCoords: Array<[number, number]> = [
      [-2300, 1500], // Western windmill ridge
      [1650, -180],  // Canyon channel bottom
      [1480, -180],  // West canyon bridge rim
      [1480, 2380],  // Southern castle summit
      [3180, -1720], // Cliffside lighthouse summit
      [2550, -1975], // Enemy Bravo forward strip
    ];

    const raycaster = new THREE.Raycaster();
    mesh.updateMatrixWorld(true);

    for (const [x, z] of testCoords) {
      raycaster.set(new THREE.Vector3(x, 500, z), new THREE.Vector3(0, -1, 0));
      const hits = raycaster.intersectObject(mesh, false);
      expect(hits.length).toBeGreaterThan(0);
      const meshY = hits[0].point.y;
      const physY = getVisualTerrainHeight(x, z);
      expect(Math.abs(physY - meshY)).toBeLessThan(1e-3);
    }

    expect(posAttr.count).toBe((TERRAIN_SEGS + 1) * (TERRAIN_SEGS + 1));
    expect(indexAttr.count).toBe(TERRAIN_SEGS * TERRAIN_SEGS * 6);
    expect(TERRAIN_SIZE).toBe(14400);
    expect(queryTerrainForPhysics(0, 2850).height).toBe(RUNWAY_SURFACE_Y);
    expect(queryTerrainForPhysics(0, -2975).height).toBe(RUNWAY_SURFACE_Y);
    expect(queryTerrainForPhysics(85, 2850).height).toBe(APRON_SURFACE_Y);
    expect(queryTerrainForPhysics(-2650, 1625).height).toBeCloseTo(12.175, 3);
    expect(queryTerrainForPhysics(2550, -1975).height).toBeCloseTo(12.175, 3);
  });

  it('pushes intersecting hull probes strictly outside BoxCollider AABBs on nearest face', () => {
    const cw = new ColliderWorld();
    cw.addBox({
      id: 'hangar',
      minX: 100,
      maxX: 140,
      minY: 10,
      maxY: 28,
      minZ: -20,
      maxZ: 20,
      kind: 'building',
    });

    const hitLeft = cw.queryPointCollisionDetailed({ x: 101.2, y: 16, z: 0 }, 1.0);
    expect(hitLeft).not.toBeNull();
    const resolvedLeft = {
      x: 101.2 + hitLeft!.pushOut.x,
      y: 16 + hitLeft!.pushOut.y,
      z: 0 + hitLeft!.pushOut.z,
    };
    expect(resolvedLeft.x).toBeLessThan(100 - 1.0 + 0.001);
    expect(cw.queryPointCollisionDetailed(resolvedLeft, 1.0)).toBeNull();

    const hitTop = cw.queryPointCollisionDetailed({ x: 120, y: 27.6, z: 0 }, 1.0);
    expect(hitTop).not.toBeNull();
    expect(hitTop!.normal).toEqual({ x: 0, y: 1, z: 0 });
    const resolvedTop = {
      x: 120 + hitTop!.pushOut.x,
      y: 27.6 + hitTop!.pushOut.y,
      z: 0 + hitTop!.pushOut.z,
    };
    expect(resolvedTop.y).toBeGreaterThan(28 + 1.0);
    expect(cw.queryPointCollisionDetailed(resolvedTop, 1.0)).toBeNull();
  });

  it('uses tight circular footprints for cylindrical tanks and misses outer bounding corners', () => {
    const cw = new ColliderWorld();
    cw.addCylinder('refinery_tank_test', 200, -100, 12.0, 0, 20, 'building');
    // Inside radius (dx=8, dz=8 -> d=11.31 < 12 + 0.5) -> hit!
    expect(cw.queryPointCollisionDetailed({ x: 208, y: 10, z: -92 }, 0.5)).not.toBeNull();
    // Outside cylinder at bounding-box corner (dx=10.5, dz=10.5 -> d=14.85 > 12 + 0.5) -> clear!
    expect(cw.queryPointCollisionDetailed({ x: 210.5, y: 10, z: -89.5 }, 0.5)).toBeNull();
    // Bullet ray through corner -> clear; through cylinder -> hit!
    expect(cw.querySegmentHit({ x: 210.5, y: 10, z: -91 }, { x: 210.5, y: 10, z: -89 }, () => 0)).toBeNull();
    expect(cw.querySegmentHit({ x: 200, y: 10, z: -102 }, { x: 200, y: 10, z: -98 }, () => 0)).not.toBeNull();
  });
});
