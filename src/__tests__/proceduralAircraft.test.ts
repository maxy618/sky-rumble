import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildProceduralAircraft } from '../entities/proceduralAircraft';
import { AIRCRAFT_SPECS } from '../data/aircraft';
import { configurePropellerBlades } from '../entities/aircraftEntity';
import { TAILDRAGGER_PITCH_RAD } from '../physics/aerodynamics';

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


  it('lays out 2-, 3- and 4-blade propellers at equal angles', () => {
    for (const count of [2, 3, 4] as const) {
      const propeller = new THREE.Group();
      const first = new THREE.Group();
      first.name = 'prop_blade_1';
      first.rotation.z = 0.17;
      propeller.add(first);
      const mirrored = new THREE.Group();
      mirrored.name = 'prop_blade_-1';
      propeller.add(mirrored);

      configurePropellerBlades(propeller, count);

      const visible = propeller.children.filter((child) => child.visible);
      expect(visible).toHaveLength(count);
      const rotations = visible.map((child) => child.rotation.z).sort((a, b) => a - b);
      const gaps = rotations.map((angle, index) => {
        const next = rotations[(index + 1) % rotations.length] + (index === rotations.length - 1 ? Math.PI * 2 : 0);
        return next - angle;
      });
      for (const gap of gaps) expect(gap).toBeCloseTo((Math.PI * 2) / count, 6);
    }
  });

  it('keeps LaGG-3 control surfaces hinged to their moving airframe parts', () => {
    const root = buildProceduralAircraft(AIRCRAFT_SPECS.lagg3_11);
    for (const [name, parent] of [
      ['aileron_l', 'wing_l'],
      ['flap_l', 'wing_l'],
      ['aileron_r', 'wing_r'],
      ['flap_r', 'wing_r'],
      ['elevator_l', 'tail_h_l'],
      ['elevator_r', 'tail_h_r'],
      ['rudder', 'tail_v'],
    ] as const) {
      expect(root.getObjectByName(name)?.parent?.name, name).toBe(parent);
    }
    expect(root.getObjectByName('aileron_l')!.position.x).toBeCloseTo(-3.9, 4);
    expect(root.getObjectByName('aileron_r')!.position.x).toBeCloseTo(3.9, 4);
    expect(root.getObjectByName('flap_l')!.position.x).toBeCloseTo(-1.0, 4);
    expect(root.getObjectByName('flap_r')!.position.x).toBeCloseTo(1.0, 4);
    expect(root.getObjectByName('elevator_l')!.position.z).toBeCloseTo(3.5, 4);
    expect(root.getObjectByName('elevator_r')!.position.z).toBeCloseTo(3.5, 4);
    expect(root.getObjectByName('rudder')!.position.y).toBeCloseTo(0.78, 4);
    expect(root.getObjectByName('rudder')!.position.z).toBeCloseTo(3.72, 4);
  });

  it('LaGG-3 tail is continuous, centered, ground-aligned and encloses the pilot', () => {
    const root = buildProceduralAircraft(AIRCRAFT_SPECS.lagg3_11);
    root.updateMatrixWorld(true);

    const fuselage = root.getObjectByName('fuselage')!;
    const bodyBounds = new THREE.Box3().setFromObject(fuselage.children[0]);
    const coneBounds = new THREE.Box3().setFromObject(fuselage.children[1]);
    // The cone must overlap the aft fuselage, not start behind it with a gap.
    expect(bodyBounds.max.z - coneBounds.min.z).toBeGreaterThan(0.10);

    const tailV = root.getObjectByName('tail_v')!;
    const fin = tailV.children.find((child) => (child as THREE.Mesh).isMesh)!;
    const finBounds = new THREE.Box3().setFromObject(fin);
    const finCenterX = (finBounds.min.x + finBounds.max.x) * 0.5;
    expect(Math.abs(finCenterX)).toBeLessThan(0.03);

    // In the parked taildragger pose, the visible tailwheel bottom must agree
    // with the contact sample used by the flight solver (0, -0.49, 2.52).
    const tailWheel = root.getObjectByName('gear_tail')!;
    expect(tailWheel.position.y).toBeCloseTo(0, 4);
    expect(tailWheel.position.z).toBeCloseTo(2.38, 4);
    const wheelBottom = new THREE.Vector3(0, -0.49, 2.52);
    wheelBottom.applyAxisAngle(new THREE.Vector3(1, 0, 0), TAILDRAGGER_PITCH_RAD);
    expect(1.16 + wheelBottom.y).toBeCloseTo(0, 1);

    // The canopy must extend behind the pilot's head, not end in front of it.
    const pilot = root.getObjectByName('pilot')!;
    const headCenter = new THREE.Vector3(0, 0.98, 0.90).applyMatrix4(pilot.matrixWorld);
    const canopyBounds = new THREE.Box3().setFromObject(root.getObjectByName('windscreen')!);
    expect(canopyBounds.min.z).toBeLessThan(headCenter.z - 0.10);
    expect(canopyBounds.max.z).toBeGreaterThan(headCenter.z + 0.10);
  });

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
