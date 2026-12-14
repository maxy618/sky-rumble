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
  isOnAlliedRunway,
  isOnEnemyRunway,
} from '../world/islandTerrain';

describe('World Grounding, Twin-Frontline Theatre & Performance Budget', () => {
  it('anchors all 3 bridges solidly into terrain on both ends while clearing water underneath', () => {
    // Western Harbor Arch Bridge (-240, -1080, len=360, deckY=24)
    expect(getVisualTerrainHeight(-240, -885)).toBeGreaterThan(10.0);
    expect(getVisualTerrainHeight(-240, -1275)).toBeGreaterThan(10.0);
    expect(getVisualTerrainHeight(-240, -1080)).toBeLessThan(-3.0);

    // Eastern Industrial Rail Bridge (460, -1080, len=360, deckY=20)
    expect(getVisualTerrainHeight(460, -885)).toBeGreaterThan(10.0);
    expect(getVisualTerrainHeight(460, -1275)).toBeGreaterThan(10.0);
    expect(getVisualTerrainHeight(460, -1080)).toBeLessThan(-3.0);

    // Eastern Canyon Stone Viaduct (1320, -180, len=380, deckY=66)
    expect(getVisualTerrainHeight(1135, -180)).toBeCloseTo(66.0, 0);
    expect(getVisualTerrainHeight(1505, -180)).toBeCloseTo(66.0, 0);
    expect(getVisualTerrainHeight(1320, -180)).toBeLessThan(-3.0);
  });

  it('seats opposing runways, industrial city, quays, dam, cliffside lighthouse & alpine peaks', () => {
    expect(RUNWAY_BOUNDS.maxZ - RUNWAY_BOUNDS.minZ).toBe(1400);
    expect(ENEMY_RUNWAY_BOUNDS.maxZ - ENEMY_RUNWAY_BOUNDS.minZ).toBe(1350);
    expect(isOnAlliedRunway(0, 1760)).toBe(true);
    expect(isOnEnemyRunway(0, -2075)).toBe(true);

    expect(getVisualTerrainHeight(140, -110)).toBeCloseTo(14.0, 0);
    expect(getVisualTerrainHeight(-1020, -710)).toBeGreaterThan(3.0);
    expect(getVisualTerrainHeight(-1020, -860)).toBeLessThan(-2.5);
    expect(getVisualTerrainHeight(1320, 180)).toBeLessThan(-2.0);
    expect(getVisualTerrainHeight(1320, 460)).toBeCloseTo(30.0, 0);
    expect(getVisualTerrainHeight(960, 1780)).toBeCloseTo(162.0, 0);
    expect(getVisualTerrainHeight(440, 2120)).toBeCloseTo(205.0, 0);
    expect(getVisualTerrainHeight(-1820, -1120)).toBeLessThan(-4.0);

    // Cliffside Lighthouse perched at y=28m with deep sea to East and North
    expect(getVisualTerrainHeight(1720, -1480)).toBeCloseTo(28.0, 0);
    expect(getVisualTerrainHeight(2040, -1480)).toBeLessThan(-2.0);
    expect(getVisualTerrainHeight(1720, -1800)).toBeLessThan(-2.0);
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

    expect(drawCalls).toBeLessThanOrEqual(120);
    expect(mats.size).toBeLessThanOrEqual(50);
    expect(colliders.boxes.some((b) => b.id === 'harbor_bridge_deck')).toBe(true);
    expect(colliders.boxes.some((b) => b.id === 'rail_bridge_deck')).toBe(true);
    expect(colliders.boxes.some((b) => b.id === 'canyon_viaduct_deck')).toBe(true);
    expect(colliders.boxes.some((b) => b.id === 'hydro_dam_wall')).toBe(true);
    expect(colliders.boxes.some((b) => b.id === 'carrier_hull')).toBe(true);
    expect(colliders.boxes.some((b) => b.id === 'factory_hall_0')).toBe(true);
  });
});
