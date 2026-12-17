import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildProceduralAircraft } from '../entities/proceduralAircraft';
import { AIRCRAFT_SPECS } from '../data/aircraft';

function signedVolume(geo: THREE.BufferGeometry): number {
  const pos = geo.attributes.position;
  const index = geo.index;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const triCount = index ? index.count / 3 : pos.count / 3;
  let vol = 0;
  for (let t = 0; t < triCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    vol += a.dot(b.clone().cross(c)) / 6;
  }
  return vol;
}

describe('procedural Rank I fighters', () => {
  const models = ['i153', 'lagg3_11'] as const;

  it('matches the real propeller blade counts', () => {
    expect(AIRCRAFT_SPECS.i16_type10.propBlades).toBe(2);
    expect(AIRCRAFT_SPECS.i153.propBlades).toBe(2);
    expect(AIRCRAFT_SPECS.lagg3_11.propBlades).toBe(3);
  });

  for (const id of models) {
    it(`${id}: every part is closed outward (no inside-out wing panels)`, () => {
      const root = buildProceduralAircraft(AIRCRAFT_SPECS[id]);
      const insideOut: string[] = [];
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || !mesh.geometry) return;
        // Flat decals (stars, glass) have no volume; only solids are checked.
        if (signedVolume(mesh.geometry) < -1e-4) insideOut.push(o.name || o.type);
      });
      expect(insideOut).toEqual([]);
    });

    it(`${id}: has no NaN vertices`, () => {
      const root = buildProceduralAircraft(AIRCRAFT_SPECS[id]);
      let bad = 0;
      root.traverse((o) => {
        const geo = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
        if (!geo?.attributes?.position) return;
        const arr = geo.attributes.position.array as ArrayLike<number>;
        for (let i = 0; i < arr.length; i++) if (!Number.isFinite(arr[i])) bad++;
      });
      expect(bad).toBe(0);
    });

    it(`${id}: wings are symmetric and span the specified wing span`, () => {
      const spec = AIRCRAFT_SPECS[id];
      const root = buildProceduralAircraft(spec);
      const wingL = root.getObjectByName('wing_l')!;
      const wingR = root.getObjectByName('wing_r')!;
      expect(wingL).toBeDefined();
      expect(wingR).toBeDefined();
      const boxL = new THREE.Box3().setFromObject(wingL);
      const boxR = new THREE.Box3().setFromObject(wingR);
      expect(boxL.min.x).toBeCloseTo(-boxR.max.x, 1);
      expect(boxL.min.x).toBeCloseTo(-spec.wingSpanM / 2, 0);
      expect(boxR.max.x).toBeCloseTo(spec.wingSpanM / 2, 0);
    });
  }

  it('keeps the node names AircraftEntity articulates', () => {
    for (const id of models) {
      const root = buildProceduralAircraft(AIRCRAFT_SPECS[id]);
      for (const name of [
        'fuselage',
        'wing_l',
        'wing_r',
        'tail_v',
        'tail_h_l',
        'tail_h_r',
        'aileron_l',
        'aileron_r',
        'elevator_l',
        'elevator_r',
        'rudder',
        'flap_l',
        'flap_r',
        'gear_l',
        'gear_r',
        'gear_tail',
        'pilot',
        'windscreen',
        'propeller',
      ]) {
        expect(root.getObjectByName(name), `${id} missing ${name}`).toBeDefined();
      }
    }
  });
});
