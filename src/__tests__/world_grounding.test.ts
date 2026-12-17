import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ColliderWorld } from '../world/colliderWorld';
import { buildAirfield } from '../world/airfield';
import { buildTownAndHarbor } from '../world/townAndHarbor';
import { buildLivingProps } from '../world/livingProps';
import { createRailCurve, RAIL_CONTROL_POINTS } from '../world/roadNetwork';
import {
  buildIslandTerrainMesh,
  getVisualTerrainHeight,
  RUNWAY_BOUNDS,
  ENEMY_RUNWAY_BOUNDS,
  WORLD_LANDMARKS,
  AIRFIELDS,
  isOnAlliedRunway,
  isOnEnemyRunway,
} from '../world/islandTerrain';

describe('World Grounding, Twin-Frontline Theatre & Performance Budget', () => {
  it('anchors all 4 bridges solidly into terrain on both ends while clearing water underneath', () => {
    // Western Harbor Arch Bridge (-480, -2160, len=720, deckY=48.8)
    expect(getVisualTerrainHeight(-480, -1770)).toBeGreaterThan(10.0);
    expect(getVisualTerrainHeight(-480, -2550)).toBeGreaterThan(10.0);
    expect(getVisualTerrainHeight(-480, -2160)).toBeLessThan(-3.0);

    // Eastern Industrial Rail Bridge (920, -2160, len=720, deckY=40.8)
    expect(getVisualTerrainHeight(920, -1770)).toBeGreaterThan(10.0);
    expect(getVisualTerrainHeight(920, -2550)).toBeGreaterThan(10.0);
    expect(getVisualTerrainHeight(920, -2160)).toBeLessThan(-3.0);

    // West Bay Arch Bridge (-2240, -2160, len=720, deckY=48.8)
    expect(getVisualTerrainHeight(-2240, -1770)).toBeGreaterThan(10.0);
    expect(getVisualTerrainHeight(-2240, -2550)).toBeGreaterThan(10.0);
    expect(getVisualTerrainHeight(-2240, -2160)).toBeLessThan(-3.0);

    // Eastern Canyon Stone Viaduct (3300, -360, len=760, deckY=132)
    expect(getVisualTerrainHeight(2960, -360)).toBeGreaterThan(130.0);
    expect(getVisualTerrainHeight(2960, -360)).toBeLessThan(140.0);
    expect(getVisualTerrainHeight(3640, -360)).toBeGreaterThan(130.0);
    expect(getVisualTerrainHeight(3640, -360)).toBeLessThan(140.0);
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.canyonViaduct.x, WORLD_LANDMARKS.canyonViaduct.z)).toBeLessThan(-3.0);
  });

  it('seats all 4 runways, downtown, industrial city, quays, dam, cliffside lighthouse & alpine peaks', () => {
    expect(RUNWAY_BOUNDS.maxZ - RUNWAY_BOUNDS.minZ).toBe(2800);
    expect(ENEMY_RUNWAY_BOUNDS.maxZ - ENEMY_RUNWAY_BOUNDS.minZ).toBe(2700);
    expect(isOnAlliedRunway(0, 5700)).toBe(true);
    expect(isOnAlliedRunway(20, 6000)).toBe(true);
    expect(isOnEnemyRunway(0, -5950)).toBe(true);
    expect(isOnEnemyRunway(-20, -6000)).toBe(true);

    expect(getVisualTerrainHeight(WORLD_LANDMARKS.industrial.x, WORLD_LANDMARKS.industrial.z)).toBeCloseTo(28.0, 0);
    expect(getVisualTerrainHeight(-2040, -1420)).toBeGreaterThan(3.0);
    expect(getVisualTerrainHeight(-2040, -1720)).toBeLessThan(-2.5);
    expect(getVisualTerrainHeight(3300, 360)).toBeLessThan(-2.0);
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.reservoir.x, WORLD_LANDMARKS.reservoir.z)).toBeCloseTo(60.0, 0);
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.castle.x, WORLD_LANDMARKS.castle.z)).toBeGreaterThan(318.0);
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.castle.x, WORLD_LANDMARKS.castle.z)).toBeLessThan(332.0);
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.observatory.x, WORLD_LANDMARKS.observatory.z)).toBeGreaterThan(404.0);
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.observatory.x, WORLD_LANDMARKS.observatory.z)).toBeLessThan(416.0);
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.carrier.x, WORLD_LANDMARKS.carrier.z)).toBeLessThan(-4.0);

    // Cliffside Lighthouse perched at y=56m with deep sea to East and South (bay channel)
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.lighthouse.x, WORLD_LANDMARKS.lighthouse.z)).toBeCloseTo(55.6, 0);
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.lighthouse.x + 1040, WORLD_LANDMARKS.lighthouse.z)).toBeLessThan(-2.0);
    expect(getVisualTerrainHeight(WORLD_LANDMARKS.lighthouse.x, WORLD_LANDMARKS.lighthouse.z + 1040)).toBeLessThan(-2.0);
  });

  it('fills the western downtown residential block instead of masking it as factory land', () => {
    const scene = new THREE.Scene();
    const colliders = new ColliderWorld();
    buildIslandTerrainMesh(scene);
    buildTownAndHarbor(scene, colliders);

    // The western block sits between the downtown avenues. It is not part
    // of the factory halls (which start east of x≈150); require a real row
    // of distinct tower footprints so a broad exclusion cannot empty it.
    const centralResidentialTowers = colliders.boxes.filter((b) => {
      if (!b.id.startsWith('downtown_tower_')) return false;
      const x = (b.minX + b.maxX) * 0.5;
      const z = (b.minZ + b.maxZ) * 0.5;
      return x > -130 && x < 130 && z > -340 && z < -120;
    });
    expect(centralResidentialTowers.length).toBeGreaterThanOrEqual(8);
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

  it('keeps the railway corridor completely clear of building colliders so trains pass through', () => {
    const scene = new THREE.Scene();
    const colliders = new ColliderWorld();
    buildIslandTerrainMesh(scene);
    buildAirfield(scene, colliders);
    buildTownAndHarbor(scene, colliders);
    buildLivingProps(scene, colliders, () => {}, () => {});

    // Sample the exact closed spline the train rides on (220 points).
    const curve = createRailCurve();
    expect(RAIL_CONTROL_POINTS.length).toBeGreaterThanOrEqual(20);
    const railPts: Array<[number, number]> = [];
    const N = 220;
    for (let i = 0; i < N; i++) {
      const p = curve.getPointAt(i / N);
      railPts.push([p.x, p.z]);
    }

    const minDistToRail = (x: number, z: number): number => {
      let best = Infinity;
      for (const [rx, rz] of railPts) {
        const d = Math.hypot(x - rx, z - rz);
        if (d < best) best = d;
      }
      return best;
    };

    // 0 building colliders whose footprint (expanded by 8 m) intersects the rail spline.
    const offenders: string[] = [];
    for (const b of colliders.boxes) {
      if (b.kind !== 'building') continue;
      const cx = (b.minX + b.maxX) / 2;
      const cz = (b.minZ + b.maxZ) / 2;
      const halfDiag = Math.hypot(b.maxX - b.minX, b.maxZ - b.minZ) / 2;
      if (minDistToRail(cx, cz) < halfDiag + 8) offenders.push(`${b.id}@${cx.toFixed(0)},${cz.toFixed(0)}`);
    }
    expect(offenders, offenders.join(' | ')).toEqual([]);
  });

  it('has no z-fighting: no coplanar/near-coplanar overlapping surfaces in flat built zones', () => {
    const scene = new THREE.Scene();
    const colliders = new ColliderWorld();
    buildIslandTerrainMesh(scene);
    buildAirfield(scene, colliders);
    buildTownAndHarbor(scene, colliders);
    buildLivingProps(scene, colliders, () => {}, () => {});
    scene.updateMatrixWorld(true);

    // STRICT z-fighting sweep (user request: find EVERY flickering surface).
    // Scope: the flat authored zones players scrutinize at grazing angles —
    // the 4 airfields, downtown slab, stadium, harbor plaza. Excluded: the
    // open-terrain mesh itself (one continuous surface; road ribbons hugging
    // it are separated by polygonOffset, not raw depth — identified by its
    // >3000 m geometry span, which no built mesh approaches).
    // A pair is an offender when:
    //  - dy < 0.05 m (truly coplanar) — ALWAYS, even with polygonOffset:
    //    offset cannot save surfaces at the same depth at grazing angles;
    //  - dy < 0.35 m (flicker depth) AND at least one material lacks
    //    polygonOffset — offset is the sanctioned separation mechanism for
    //    paint/decals/pads, so offset-vs-offset pairs are exempt.
    interface Tri { mesh: THREE.Object3D; label: string; pts: Array<[number, number]>; minX: number; maxX: number; minZ: number; maxZ: number; y: number; offset: boolean }
    const tris: Tri[] = [];
    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const vC = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const nrm = new THREE.Vector3();

    const inZone = (x: number, z: number): boolean => {
      for (const af of AIRFIELDS) {
        if (x >= af.cx - 240 && x <= af.cx + 240 && z >= af.minZ - 80 && z <= af.maxZ + 80) return true;
        if (x >= af.apronMinX - 60 && x <= af.apronMaxX + 60 && z >= af.apronMinZ - 60 && z <= af.apronMaxZ + 60) return true;
      }
      if (x >= -620 && x <= 540 && z >= -800 && z <= 420) return true; // downtown + industrial
      if (Math.hypot(x + 740, z - 240) < 110) return true; // stadium
      if (Math.hypot(x + 1050, z + 220) < 130) return true; // harbor plaza
      return false;
    };
    const hasOffset = (o: THREE.Object3D): boolean => {
      const m = (o as THREE.Mesh).material;
      const arr = Array.isArray(m) ? m : [m];
      return arr.some((x) => x && (x as THREE.Material).polygonOffset === true);
    };

    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      const isInst = (o as THREE.InstancedMesh).isInstancedMesh === true;
      if (!mesh.isMesh && !isInst) return;
      const geo = mesh.geometry as THREE.BufferGeometry;
      if (!geo) return;
      geo.computeBoundingBox();
      const bb = geo.boundingBox!;
      const spanX = bb.max.x - bb.min.x;
      const spanZ = bb.max.z - bb.min.z;
      if (spanX > 3000 || spanZ > 3000) return; // open-terrain mesh, out of scope
      // Dynamic/transparent meshes (smoke plumes etc.) are positioned per-frame
      // by their runtime update; in a static build their instance matrices sit
      // at identity and would false-positive as overlapping surfaces.
      if ((o.userData as { dynamic?: boolean }).dynamic === true) return;
      const matAny = (o as THREE.Mesh).material as THREE.Material | THREE.Material[];
      const anyTransparent = Array.isArray(matAny) ? matAny.some((m) => m && m.transparent) : matAny && matAny.transparent;
      if (anyTransparent) return;
      const pos = geo.attributes.position as THREE.BufferAttribute;
      if (!pos) return;
      const idx = geo.index;
      const offset = hasOffset(o);
      const mat0 = ((o as THREE.Mesh).material as THREE.MeshStandardMaterial) || ({} as THREE.MeshStandardMaterial);
      const matDesc = mat0.color ? `#${mat0.color.getHexString()}${mat0.map ? 'M' : ''}` : '#?';
      const chain: string[] = [];
      let cur: THREE.Object3D | null = o;
      while (cur && chain.length < 4) { chain.push(cur.name || cur.type); cur = cur.parent; }
      const label = `${chain.reverse().join('/')}[${spanX.toFixed(0)}x${spanZ.toFixed(0)}]${matDesc}`;
      const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
        e1.subVectors(b, a);
        e2.subVectors(c, a);
        nrm.crossVectors(e1, e2);
        const len = nrm.length();
        if (len < 1e-9) return;
        nrm.divideScalar(len);
        if (nrm.y < 0.6) return;
        const cx = (a.x + b.x + c.x) / 3;
        const cz = (a.z + b.z + c.z) / 3;
        if (!inZone(cx, cz)) return;
        tris.push({
          mesh: o,
          label,
          pts: [[a.x, a.z], [b.x, b.z], [c.x, c.z]],
          minX: Math.min(a.x, b.x, c.x), maxX: Math.max(a.x, b.x, c.x),
          minZ: Math.min(a.z, b.z, c.z), maxZ: Math.max(a.z, b.z, c.z),
          y: (a.y + b.y + c.y) / 3,
          offset,
        });
      };
      const readV = (i: number, out: THREE.Vector3, mtx: THREE.Matrix4) => out.fromBufferAttribute(pos, i).applyMatrix4(mtx);
      const walk = (mtx: THREE.Matrix4) => {
        if (idx) {
          for (let i = 0; i < idx.count; i += 3) {
            readV(idx.getX(i), vA, mtx); readV(idx.getX(i + 1), vB, mtx); readV(idx.getX(i + 2), vC, mtx);
            pushTri(vA, vB, vC);
          }
        } else {
          for (let i = 0; i < pos.count; i += 3) {
            readV(i, vA, mtx); readV(i + 1, vB, mtx); readV(i + 2, vC, mtx);
            pushTri(vA, vB, vC);
          }
        }
      };
      if (isInst) {
        const inst = o as THREE.InstancedMesh;
        const m4 = new THREE.Matrix4();
        for (let k = 0; k < inst.count; k++) {
          inst.getMatrixAt(k, m4);
          walk(new THREE.Matrix4().multiplyMatrices(o.matrixWorld, m4));
        }
      } else {
        walk(o.matrixWorld);
      }
    });

    // Spatial hash on XZ cells of 8 m to keep the pair search tractable.
    const CELL = 8;
    const grid = new Map<string, Tri[]>();
    const key = (cx: number, cz: number) => `${cx},${cz}`;
    for (const t of tris) {
      const cx0 = Math.floor(t.minX / CELL), cx1 = Math.floor(t.maxX / CELL);
      const cz0 = Math.floor(t.minZ / CELL), cz1 = Math.floor(t.maxZ / CELL);
      for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
        const k = key(cx, cz);
        const arr = grid.get(k);
        if (arr) arr.push(t); else grid.set(k, [t]);
      }
    }
    const offenders: string[] = [];
    const seen = new Set<string>();
    // Exact XZ triangle overlap area (Sutherland-Hodgman clip + shoelace).
    const triOverlapArea = (a: Tri, b: Tri): boolean => {
      const pa = a.pts;
      const pb = b.pts;
      let poly = pb.map((q) => [q[0], q[1]] as [number, number]);
      for (let e = 0; e < 3; e++) {
        const p1 = pa[e];
        const p2 = pa[(e + 1) % 3];
        const ex = p2[0] - p1[0];
        const ez = p2[1] - p1[1];
        const inside = (q: [number, number]) => ex * (q[1] - p1[1]) - ez * (q[0] - p1[0]) >= -1e-9;
        const next: Array<[number, number]> = [];
        for (let i = 0; i < poly.length; i++) {
          const cur = poly[i];
          const prev = poly[(i + poly.length - 1) % poly.length];
          const curIn = inside(cur);
          const prevIn = inside(prev);
          if (curIn !== prevIn) {
            const dx = cur[0] - prev[0];
            const dz = cur[1] - prev[1];
            const d1 = ex * (prev[1] - p1[1]) - ez * (prev[0] - p1[0]);
            const d2 = ex * (cur[1] - p1[1]) - ez * (cur[0] - p1[0]);
            const t = d1 / (d1 - d2 || 1e-12);
            next.push([prev[0] + dx * t, prev[1] + dz * t]);
          }
          if (curIn) next.push(cur);
        }
        poly = next;
        if (poly.length === 0) return false;
      }
      let area2 = 0;
      for (let i = 0; i < poly.length; i++) {
        const p1 = poly[i];
        const p2 = poly[(i + 1) % poly.length];
        area2 += p1[0] * p2[1] - p2[0] * p1[1];
      }
      return Math.abs(area2) / 2 > 1.0;
    };

    const FLICKER_DY = 0.35;
    const COPLANAR_DY = 0.05;
    for (const arr of grid.values()) {
      for (let i = 0; i < arr.length; i++) {
        for (let j = i + 1; j < arr.length; j++) {
          const a = arr[i], b = arr[j];
          if (a.mesh === b.mesh) continue;
          const dy = Math.abs(a.y - b.y);
          if (dy >= FLICKER_DY) continue;
          if (dy >= COPLANAR_DY && a.offset && b.offset) continue;
          const ox = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
          const oz = Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ);
          if (ox <= 0 || oz <= 0 || ox * oz < 1.0) continue;
          // Long thin triangles (rail/ballast segments ~30 m) have huge XZ
          // bboxes that false-positive against nearby ties. Require a real
          // triangle-triangle XZ overlap: SAT on the 6 edge axes, then the
          // clipped overlap polygon area must exceed 1 m2.
          if (!triOverlapArea(a, b)) continue;
          const id = `${a.mesh.uuid}|${b.mesh.uuid}|${a.y.toFixed(1)}|${b.y.toFixed(1)}`;
          if (seen.has(id)) continue;
          seen.add(id);
          offenders.push(
            `${a.label} vs ${b.label} overlap=${(ox * oz).toFixed(1)}m2 dy=${dy.toFixed(2)}m off=${a.offset}/${b.offset} @x=${((a.minX + a.maxX) / 2).toFixed(0)},z=${((a.minZ + a.maxZ) / 2).toFixed(0)}`,
          );
        }
      }
    }
    expect(offenders.length, `tris=${tris.length} :: ` + offenders.slice(0, 12).join(' | ')).toBe(0);
  });
});
