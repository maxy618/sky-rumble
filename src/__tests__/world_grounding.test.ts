import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ColliderWorld } from '../world/colliderWorld';
import { buildAirfield } from '../world/airfield';
import { buildTownAndHarbor } from '../world/townAndHarbor';
import { buildLivingProps } from '../world/livingProps';
import {
  buildIslandTerrainMesh,
  getVisualTerrainHeight,
  RUNWAY_BOUNDS,
  ENEMY_RUNWAY_BOUNDS,
  WORLD_LANDMARKS,
  isOnAlliedRunway,
  isOnEnemyRunway,
} from '../world/islandTerrain';

describe('World Grounding, Twin-Frontline Theatre & Performance Budget', () => {
  it('anchors all 4 bridges solidly into terrain on both ends while clearing water underneath', () => {
    // Western Harbor Arch Bridge (-240, -1080, len=360, deckY=24.4)
    expect(getVisualTerrainHeight(-240, -885)).toBeGreaterThan(10.0);
    expect(getVisualTerrainHeight(-240, -1275)).toBeGreaterThan(10.0);
    expect(getVisualTerrainHeight(-240, -1080)).toBeLessThan(-3.0);

    // Eastern Industrial Rail Bridge (460, -1080, len=360, deckY=20.4)
    expect(getVisualTerrainHeight(460, -885)).toBeGreaterThan(10.0);
    expect(getVisualTerrainHeight(460, -1275)).toBeGreaterThan(10.0);
    expect(getVisualTerrainHeight(460, -1080)).toBeLessThan(-3.0);

    // West Bay Arch Bridge (-1120, -1080, len=360, deckY=24.4)
    expect(getVisualTerrainHeight(-1120, -885)).toBeGreaterThan(10.0);
    expect(getVisualTerrainHeight(-1120, -1275)).toBeGreaterThan(10.0);
    expect(getVisualTerrainHeight(-1120, -1080)).toBeLessThan(-3.0);

    // Eastern Canyon Stone Viaduct (1650, -180, len=380, deckY=66)
    expect(getVisualTerrainHeight(1480, -180)).toBeGreaterThan(64.0);
    expect(getVisualTerrainHeight(1480, -180)).toBeLessThan(69.0);
    expect(getVisualTerrainHeight(1820, -180)).toBeGreaterThan(64.0);
    expect(getVisualTerrainHeight(1820, -180)).toBeLessThan(69.0);
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.canyonViaduct.x, WORLD_LANDMARKS.canyonViaduct.z)).toBeLessThan(-3.0);
  });

  it('seats all 4 runways, downtown, industrial city, quays, dam, cliffside lighthouse & alpine peaks', () => {
    expect(RUNWAY_BOUNDS.maxZ - RUNWAY_BOUNDS.minZ).toBe(1400);
    expect(ENEMY_RUNWAY_BOUNDS.maxZ - ENEMY_RUNWAY_BOUNDS.minZ).toBe(1350);
    expect(isOnAlliedRunway(0, 2850)).toBe(true);
    expect(isOnAlliedRunway(-2650, 1625)).toBe(true);
    expect(isOnEnemyRunway(0, -2975)).toBe(true);
    expect(isOnEnemyRunway(2550, -1975)).toBe(true);

    expect(getVisualTerrainHeight(WORLD_LANDMARKS.industrial.x, WORLD_LANDMARKS.industrial.z)).toBeCloseTo(14.0, 0);
    expect(getVisualTerrainHeight(-1020, -710)).toBeGreaterThan(3.0);
    expect(getVisualTerrainHeight(-1020, -860)).toBeLessThan(-2.5);
    expect(getVisualTerrainHeight(1650, 180)).toBeLessThan(-2.0);
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.reservoir.x, WORLD_LANDMARKS.reservoir.z)).toBeCloseTo(30.0, 0);
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.castle.x, WORLD_LANDMARKS.castle.z)).toBeGreaterThan(159.0);
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.castle.x, WORLD_LANDMARKS.castle.z)).toBeLessThan(166.0);
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.observatory.x, WORLD_LANDMARKS.observatory.z)).toBeGreaterThan(202.0);
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.observatory.x, WORLD_LANDMARKS.observatory.z)).toBeLessThan(208.0);
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.carrier.x, WORLD_LANDMARKS.carrier.z)).toBeLessThan(-4.0);

    // Cliffside Lighthouse perched at y=28m with deep sea to East and South (bay channel)
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.lighthouse.x, WORLD_LANDMARKS.lighthouse.z)).toBeCloseTo(28.0, 0);
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.lighthouse.x + 520, WORLD_LANDMARKS.lighthouse.z)).toBeLessThan(-2.0);
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.lighthouse.x, WORLD_LANDMARKS.lighthouse.z + 520)).toBeLessThan(-2.0);
  });

  it('batches world scene well within 144+ FPS draw call & material budget', () => {
    const scene = new THREE.Scene();
    const colliders = new ColliderWorld();
    buildIslandTerrainMesh(scene);
    buildAirfield(scene, colliders);
    buildTownAndHarbor(scene, colliders);
    buildLivingProps(scene, colliders, () => {}, () => {});

    let drawCalls = 0;
    const mats = new Set<string>();
    scene.traverse((o) => {
      if ((o as THREE.InstancedMesh).isInstancedMesh || (o as THREE.Mesh).isMesh) {
        drawCalls++;
        const m = (o as THREE.Mesh).material;
        const arr = Array.isArray(m) ? m : [m];
        arr.forEach((x) => x && mats.add(x.uuid));
      }
    });

    expect(drawCalls).toBeLessThanOrEqual(145);
    expect(mats.size).toBeLessThanOrEqual(55);
    expect(colliders.boxes.some((b) => b.id === 'harbor_bridge_deck')).toBe(true);
    expect(colliders.boxes.some((b) => b.id === 'rail_bridge_deck')).toBe(true);
    expect(colliders.boxes.some((b) => b.id === 'west_bay_bridge_deck')).toBe(true);
    expect(colliders.boxes.some((b) => b.id === 'canyon_viaduct_deck')).toBe(true);
    expect(colliders.boxes.some((b) => b.id === 'hydro_dam_wall')).toBe(true);
    expect(colliders.boxes.some((b) => b.id === 'carrier_hull')).toBe(true);
    expect(colliders.boxes.some((b) => b.id === 'factory_hall_0')).toBe(true);
    expect(colliders.boxes.some((b) => b.id === 'downtown_grand_spire_t0')).toBe(true);
  });
});
