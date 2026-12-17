import { describe, expect, it } from 'vitest';
import { createQuonsetArchGeometry } from '../world/airfield';

describe('Quonset hangar arch geometry', () => {
  it('forms an upright upper semicircle with its cylinder axis along X', () => {
    const geometry = createQuonsetArchGeometry();
    const bounds = geometry.boundingBox!;
    expect(bounds.min.y).toBeGreaterThanOrEqual(-0.02);
    expect(bounds.max.y).toBeCloseTo(18, 0);
    expect(bounds.min.x).toBeCloseTo(-19, 0);
    expect(bounds.max.x).toBeCloseTo(19, 0);
    expect(bounds.min.z).toBeCloseTo(-18, 0);
    expect(bounds.max.z).toBeCloseTo(18, 0);
    geometry.dispose();
  });
});
