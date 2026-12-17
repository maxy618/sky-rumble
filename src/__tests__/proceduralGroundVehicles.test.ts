import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  GROUND_CATEGORY_ORDER,
  GROUND_VEHICLE_CATEGORIES,
  GROUND_VEHICLE_ROSTER,
  GROUND_VEHICLE_SPECS,
  RESERVED_GROUND_CATEGORIES,
  getGroundVehiclesByCategory,
  GroundVehicleCategory,
} from '../data/vehicleTypes';
import { getGroundVehicleSpec, listVehiclesByClass } from '../data/vehicleRegistry';
import { buildProceduralGroundVehicle, getProceduralGroundTemplate } from '../entities/proceduralGroundVehicles';
import { GroundVehicleEntity, createGroundVehicleState, stepGroundVehiclePhysics } from '../entities/groundVehicleEntity';
import { queryDrivableSurfaceHeight } from '../world/islandTerrain';

const ROSTER = GROUND_VEHICLE_ROSTER.map((id) => getGroundVehicleSpec(id)!);

function collectNodes(root: THREE.Object3D, re: RegExp): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (re.test(o.name)) out.push(o);
  });
  return out;
}

function geometryReport(root: THREE.Group) {
  let meshes = 0;
  let triangles = 0;
  let badVerts = 0;
  let missingMaterial = 0;
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    meshes++;
    if (!o.material) missingMaterial++;
    const pos = o.geometry.attributes.position;
    if (!pos || pos.count === 0) {
      badVerts++;
      return;
    }
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) badVerts++;
    }
    triangles += o.geometry.index ? o.geometry.index.count / 3 : pos.count / 3;
  });
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  box.getSize(size);
  return { meshes, triangles, badVerts, missingMaterial, size, min: box.min.clone(), max: box.max.clone() };
}

describe('Rank I USSR ground vehicle roster & extensible classes', () => {
  it('populates one vehicle per real Rank I class: light, medium, heavy, SPAA', () => {
    expect(ROSTER.map((s) => s.id)).toEqual(['bt7', 't28', 't35', 'gaz_aaa_4m']);
    expect(ROSTER.map((s) => s.category)).toEqual(['light', 'medium', 'heavy', 'spaa']);
    expect(getGroundVehiclesByCategory('light').map((s) => s.id)).toEqual(['bt7']);
    expect(getGroundVehiclesByCategory('medium').map((s) => s.id)).toEqual(['t28']);
    expect(getGroundVehiclesByCategory('heavy').map((s) => s.id)).toEqual(['t35']);
    expect(getGroundVehiclesByCategory('spaa').map((s) => s.id)).toEqual(['gaz_aaa_4m']);
    // Every category exists exactly once in the registry
    for (const cat of GROUND_CATEGORY_ORDER) {
      expect(GROUND_VEHICLE_CATEGORIES[cat].id).toBe(cat);
    }
    expect(listVehiclesByClass('ground').length).toBeGreaterThanOrEqual(5);
  });

  it('leaves reserved architecture hooks for TD / ATGM / IFV without populating them', () => {
    expect([...RESERVED_GROUND_CATEGORIES]).toEqual(['td', 'atgm', 'ifv']);
    const reservedCats: GroundVehicleCategory[] = ['td', 'atgm', 'ifv'];
    for (const cat of reservedCats) {
      const meta = GROUND_VEHICLE_CATEGORIES[cat];
      expect(meta.reserved).toBe(true);
      expect(getGroundVehiclesByCategory(cat)).toHaveLength(0);
    }
    // No ATGM carrier or IFV existed at Rank I
    expect(GROUND_VEHICLE_CATEGORIES.atgm.rank1Available).toBe(false);
    expect(GROUND_VEHICLE_CATEGORIES.ifv.rank1Available).toBe(false);
    for (const spec of Object.values(GROUND_VEHICLE_SPECS)) {
      expect(reservedCats).not.toContain(spec.category);
    }
  });

  it('carries historically faithful specs for each selected vehicle', () => {
    const bt7 = getGroundVehicleSpec('bt7')!;
    const t28 = getGroundVehicleSpec('t28')!;
    const t35 = getGroundVehicleSpec('t35')!;
    const gaz = getGroundVehicleSpec('gaz_aaa_4m')!;

    expect(bt7.category).toBe('light');
    expect(bt7.turretCount).toBe(1);
    expect(bt7.massKg).toBe(13800);
    expect(bt7.maxSpeedKmh).toBeGreaterThanOrEqual(50);
    expect(bt7.proceduralModel).toBe('bt7');

    expect(t28.category).toBe('medium');
    expect(t28.turretCount).toBe(3);
    expect(t28.crew).toBe(6);
    expect(t28.armamentLabel).toContain('76.2 mm KT-28');
    expect(t28.armamentLabel).toContain('7.62 mm DT');

    expect(t35.category).toBe('heavy');
    expect(t35.turretCount).toBe(5);
    expect(t35.crew).toBe(11);
    expect(t35.massKg).toBe(45000);
    expect(t35.armamentLabel).toContain('76.2 mm KT-28');
    expect(t35.armamentLabel).toContain('45 mm 20-K');
    expect(t35.hullLengthM).toBeGreaterThan(9);

    expect(gaz.category).toBe('spaa');
    expect(gaz.runningGear).toBe('wheels');
    expect(gaz.armamentLabel).toContain('4 × 7.62 mm Maxim 4M');
    expect(gaz.gunElevationMaxDeg).toBeGreaterThanOrEqual(80);
  });
});

describe('Procedural toy-low-poly ground vehicle models', () => {
  it('builds every roster vehicle with finite, well-formed geometry close to its real dimensions', () => {
    for (const spec of ROSTER) {
      const model = buildProceduralGroundVehicle(spec);
      expect(model.name).toBe(`proc_${spec.proceduralModel}`);
      const rep = geometryReport(model);
      expect(rep.meshes, spec.id).toBeGreaterThan(15);
      expect(rep.badVerts, `${spec.id} NaN/empty verts`).toBe(0);
      expect(rep.missingMaterial, `${spec.id} material`).toBe(0);
      expect(rep.triangles, `${spec.id} triangles`).toBeGreaterThan(400);
      expect(rep.triangles, `${spec.id} triangles`).toBeLessThan(30000);
      // Ground contact: lowest point sits at (or a hair above) y = 0
      expect(Math.abs(rep.min.y), `${spec.id} ground contact`).toBeLessThan(0.06);
      // Overall footprint matches the spec (length along Z, width along X)
      expect(Math.abs(rep.size.z - spec.hullLengthM) / spec.hullLengthM, `${spec.id} length`).toBeLessThan(0.16);
      expect(Math.abs(rep.size.x - spec.hullWidthM) / spec.hullWidthM, `${spec.id} width`).toBeLessThan(0.16);
      expect(Math.abs(rep.size.y - spec.heightM) / spec.heightM, `${spec.id} height`).toBeLessThan(0.2);
    }
  });

  it('T-35 has five traversing turrets, eight road wheels per side in bogies, four return rollers', () => {
    const t35 = getGroundVehicleSpec('t35')!;
    const model = buildProceduralGroundVehicle(t35);
    const turrets = collectNodes(model, /^turret(?:_\d+)?$/);
    const barrels = collectNodes(model, /^barrel(?:_\d+)?$/);
    expect(turrets.map((n) => n.name).sort()).toEqual(['turret', 'turret_2', 'turret_3', 'turret_4', 'turret_5']);
    expect(barrels.map((n) => n.name).sort()).toEqual(['barrel', 'barrel_2', 'barrel_3', 'barrel_4', 'barrel_5']);
    for (const side of ['l', 'r']) {
      expect(collectNodes(model, new RegExp(`^road_wheel_${side}_\\d+$`))).toHaveLength(8);
      expect(collectNodes(model, new RegExp(`^return_roller_${side}_\\d+$`))).toHaveLength(4);
      expect(collectNodes(model, new RegExp(`^sprocket_${side}$`))).toHaveLength(1);
      expect(collectNodes(model, new RegExp(`^idler_${side}$`))).toHaveLength(1);
    }
    // Main turret rides higher than the four secondary turrets
    expect(model.getObjectByName('turret')!.position.y).toBeGreaterThan(2.4);
    expect(model.getObjectByName('turret_2')!.position.y).toBeLessThan(2.2);
    // Main gun is the long 76.2 mm KT-28; secondary guns are shorter
    expect(collectNodes(model, /^hull$/)).toHaveLength(1);
  });

  it('T-28 has three turrets (main + two forward MG turrets) and twelve road wheels per side', () => {
    const t28 = getGroundVehicleSpec('t28')!;
    const model = buildProceduralGroundVehicle(t28);
    const turrets = collectNodes(model, /^turret(?:_\d+)?$/);
    const barrels = collectNodes(model, /^barrel(?:_\d+)?$/);
    expect(turrets.map((n) => n.name).sort()).toEqual(['turret', 'turret_2', 'turret_3']);
    expect(barrels.map((n) => n.name).sort()).toEqual(['barrel', 'barrel_2', 'barrel_3']);
    for (const side of ['l', 'r']) {
      expect(collectNodes(model, new RegExp(`^road_wheel_${side}_\\d+$`))).toHaveLength(12);
      expect(collectNodes(model, new RegExp(`^return_roller_${side}_\\d+$`))).toHaveLength(4);
    }
    // The two MG turrets sit forward of the main turret (towards -Z)
    const main = model.getObjectByName('turret')!;
    const mg2 = model.getObjectByName('turret_2')!;
    const mg3 = model.getObjectByName('turret_3')!;
    expect(mg2.position.z).toBeLessThan(main.position.z);
    expect(mg3.position.z).toBeLessThan(main.position.z);
    expect(Math.sign(mg2.position.x)).toBe(-Math.sign(mg3.position.x));
  });

  it('BT-7 has a single conical turret and four large Christie road wheels per side', () => {
    const bt7 = getGroundVehicleSpec('bt7')!;
    const model = buildProceduralGroundVehicle(bt7);
    expect(collectNodes(model, /^turret(?:_\d+)?$/)).toHaveLength(1);
    expect(collectNodes(model, /^barrel(?:_\d+)?$/)).toHaveLength(1);
    for (const side of ['l', 'r']) {
      expect(collectNodes(model, new RegExp(`^road_wheel_${side}_\\d+$`))).toHaveLength(4);
      expect(collectNodes(model, new RegExp(`^return_roller_${side}_\\d+$`))).toHaveLength(0);
    }
  });

  it('GAZ-AAA (4M) is a six-wheel truck carrying a quad Maxim mount', () => {
    const gaz = getGroundVehicleSpec('gaz_aaa_4m')!;
    const model = buildProceduralGroundVehicle(gaz);
    expect(collectNodes(model, /^road_wheel_[lr]_\d+$/)).toHaveLength(6);
    expect(collectNodes(model, /^gun_barrel_\d+$/)).toHaveLength(4);
    expect(collectNodes(model, /^turret(?:_\d+)?$/)).toHaveLength(1);
    expect(collectNodes(model, /^barrel(?:_\d+)?$/)).toHaveLength(1);
    // AA mount sits in the cargo bed behind the cab
    const mount = model.getObjectByName('turret')!;
    expect(mount.position.z).toBeGreaterThan(0.4);
    expect(mount.position.y).toBeGreaterThan(1.0);
  });

  it('GroundVehicleEntity auto-binds procedural templates and drives every turret & barrel', () => {
    const t35 = getGroundVehicleSpec('t35')!;
    const entity = new GroundVehicleEntity('t35_preview', t35, { x: 0, y: 0, z: 0 }, 0, 'blue');
    expect(entity.getVehicleClass()).toBe('ground');
    expect(entity.turretNodeCount).toBe(5);
    expect(entity.getBarrelNodes()).toHaveLength(5);
    // Template cache returns the same blueprint instance
    expect(getProceduralGroundTemplate(t35)).toBe(getProceduralGroundTemplate(t35));

    const state = createGroundVehicleState('t35_drive', t35, { x: 0, y: 0, z: 0 }, 0);
    for (let i = 0; i < 60 * 30; i++) {
      stepGroundVehiclePhysics(
        state,
        t35,
        { throttle: 1, steer: 0.2, turretAimYawRad: 0.6, gunElevationRad: 0.25, brake: 0 },
        1 / 60,
        queryDrivableSurfaceHeight,
      );
    }
    expect(state.speedMs).toBeGreaterThan(3);
    expect(state.turretYawRelRad).toBeGreaterThan(0.3);

    const synced = new GroundVehicleEntity('t35_sync', t35, { x: 0, y: 0, z: 0 }, 0, 'blue');
    synced.state.turretYawRelRad = 0.5;
    synced.state.gunElevationRad = 0.2;
    synced.syncVisuals(1);
    for (const t of synced.getTurretNodes()) expect(t.rotation.y).toBeCloseTo(0.5, 5);
    for (const g of synced.getBarrelNodes()) expect(g.rotation.x).toBeCloseTo(0.2, 5);
  });
});
