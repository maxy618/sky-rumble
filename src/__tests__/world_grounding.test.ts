import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ColliderWorld } from '../world/colliderWorld';
import { buildTownAndHarbor } from '../world/townAndHarbor';
import { getVisualTerrainHeight, RUNWAY_BOUNDS } from '../world/islandTerrain';

describe('World Grounding & Zero-Floating Landmarks (8.4 km Archipelago)', () => {
  it('anchors both bridges solidly into terrain on both ends while clearing water underneath', () => {
    // Harbor Arch Bridge (-240, -1240, len=360, deckY=24) spans South z=-1045 to North z=-1435
    expect(getVisualTerrainHeight(-240, -1045)).toBeGreaterThan(10.0);
    expect(getVisualTerrainHeight(-240, -1435)).toBeGreaterThan(10.0);
    expect(getVisualTerrainHeight(-240, -1240)).toBeLessThan(-3.0);

    // Eastern Canyon Stone Viaduct (1320, -180, len=380, deckY=66) spans West x=1135 to East x=1505
    expect(getVisualTerrainHeight(1135, -180)).toBeCloseTo(66.0, 0);
    expect(getVisualTerrainHeight(1505, -180)).toBeCloseTo(66.0, 0);
    expect(getVisualTerrainHeight(1320, -180)).toBeLessThan(-3.0);
  });

  it('seats harbor quay on land with piers extending over deep bay water, plus grounded hydro dam & landmarks', () => {
    expect(getVisualTerrainHeight(-620, -1055)).toBeGreaterThan(5.0);
    expect(getVisualTerrainHeight(-620, -1180)).toBeLessThan(-2.5);
    expect(getVisualTerrainHeight(1320, 220)).toBeLessThan(-2.0);
    expect(getVisualTerrainHeight(1320, 460)).toBeCloseTo(30.0, 0);
    expect(getVisualTerrainHeight(380, 1480)).toBeCloseTo(162.0, 0);
    expect(getVisualTerrainHeight(-360, 1620)).toBeCloseTo(205.0, 0);
    expect(getVisualTerrainHeight(960, 860)).toBeCloseTo(24.0, 0);
    expect(getVisualTerrainHeight(-1480, -1820)).toBeLessThan(-4.0);
    expect(RUNWAY_BOUNDS.maxZ - RUNWAY_BOUNDS.minZ).toBe(1450);

    const scene = new THREE.Scene();
    const colliders = new ColliderWorld();
    buildTownAndHarbor(scene, colliders);
    expect(colliders.boxes.some((b) => b.id === 'harbor_bridge_deck')).toBe(true);
    expect(colliders.boxes.some((b) => b.id === 'canyon_viaduct_deck')).toBe(true);
    expect(colliders.boxes.some((b) => b.id === 'hydro_dam_wall')).toBe(true);
    expect(colliders.boxes.some((b) => b.id === 'carrier_hull')).toBe(true);
  });
});
