import * as THREE from 'three';
import { BombSpec } from '../data/bombs';

/**
 * Low-poly Soviet bomb: olive body, red band, four tin tail fins and a lug.
 * One geometry set per bomb type is shared; each instance is a cheap clone.
 */
interface BombAssets {
  body: THREE.BufferGeometry;
  fin: THREE.BufferGeometry;
  bodyMat: THREE.MeshStandardMaterial;
  bandMat: THREE.MeshStandardMaterial;
  metalMat: THREE.MeshStandardMaterial;
  lengthM: number;
}

const cache = new Map<string, BombAssets>();

function resolveAssets(spec: BombSpec): BombAssets {
  const existing = cache.get(spec.id);
  if (existing) return existing;

  const lengthM = 0.34 + spec.massKg * 0.0034;
  const radiusM = 0.075 + spec.massKg * 0.00052;

  // Body: cylinder along -Z with a rounded boat tail.
  const bodyParts: THREE.BufferGeometry[] = [];
  const mid = new THREE.CylinderGeometry(radiusM, radiusM, lengthM * 0.72, 12, 1);
  mid.rotateX(Math.PI / 2);
  mid.translate(0, 0, -lengthM * 0.06);
  bodyParts.push(mid);
  const nose = new THREE.ConeGeometry(radiusM, lengthM * 0.26, 12);
  nose.rotateX(-Math.PI / 2);
  nose.translate(0, 0, -lengthM * 0.55);
  bodyParts.push(nose);
  const tail = new THREE.CylinderGeometry(radiusM, radiusM * 0.62, lengthM * 0.2, 12);
  tail.rotateX(Math.PI / 2);
  tail.translate(0, 0, lengthM * 0.4);
  bodyParts.push(tail);
  const body = mergeOrFirst(bodyParts);

  // One fin: flat plate aligned to the tail, cloned into four quadrants.
  const fin = new THREE.BoxGeometry(0.016, radiusM * 1.75, lengthM * 0.26);
  fin.translate(0, radiusM * 0.9, lengthM * 0.42);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: spec.bodyColorHex,
    roughness: 0.66,
    metalness: 0.06,
  });
  const bandMat = new THREE.MeshStandardMaterial({
    color: spec.bandColorHex,
    roughness: 0.6,
    metalness: 0.04,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x9aa6ad,
    roughness: 0.42,
    metalness: 0.4,
  });

  const assets: BombAssets = { body, fin, bodyMat, bandMat, metalMat, lengthM };
  cache.set(spec.id, assets);
  return assets;
}

function mergeOrFirst(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  // Small ad-hoc merge: convert to non-indexed and concatenate positions.
  const nonIndexed = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  let total = 0;
  for (const g of nonIndexed) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const nrm = new Float32Array(total * 3);
  let offset = 0;
  for (const g of nonIndexed) {
    if (!g.attributes.normal) g.computeVertexNormals();
    pos.set(g.attributes.position.array as Float32Array, offset * 3);
    nrm.set(g.attributes.normal.array as Float32Array, offset * 3);
    offset += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  for (const g of parts) g.dispose();
  return out;
}

export interface BombMesh {
  group: THREE.Group;
  lengthM: number;
}

/** Builds a bomb pointing along -Z, origin at its centre of mass. */
export function createBombMesh(spec: BombSpec): BombMesh {
  const a = resolveAssets(spec);
  const group = new THREE.Group();
  group.name = `bomb_${spec.id}`;

  const bodyMesh = new THREE.Mesh(a.body, a.bodyMat);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  group.add(bodyMesh);

  const band = new THREE.Mesh(
    new THREE.CylinderGeometry(
      0.075 + spec.massKg * 0.00052 + 0.004,
      0.075 + spec.massKg * 0.00052 + 0.004,
      a.lengthM * 0.055,
      12,
    ),
    a.bandMat,
  );
  band.rotation.x = Math.PI / 2;
  band.position.z = -a.lengthM * 0.24;
  group.add(band);

  for (let i = 0; i < 4; i++) {
    const fin = new THREE.Mesh(a.fin, a.metalMat);
    fin.rotation.z = (i * Math.PI) / 2;
    group.add(fin);
  }

  const lug = new THREE.Mesh(
    new THREE.BoxGeometry(0.03, 0.05, 0.06),
    a.metalMat,
  );
  lug.position.y = 0.075 + spec.massKg * 0.00052;
  group.add(lug);

  return { group, lengthM: a.lengthM };
}
