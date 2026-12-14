import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getSharedToyMaterial } from '../render/toonPbrMaterial';

interface MergeBucket {
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
  geometries: THREE.BufferGeometry[];
}

function canBakeToVertexColor(
  mat: THREE.Material,
): mat is THREE.MeshStandardMaterial | THREE.MeshLambertMaterial {
  const std = mat as THREE.MeshStandardMaterial;
  const lam = mat as THREE.MeshLambertMaterial;
  if (!std.isMeshStandardMaterial && !lam.isMeshLambertMaterial) return false;
  if (std.transparent || std.vertexColors) return false;
  if (std.emissive && std.emissive.getHex() !== 0) return false;
  if (std.isMeshStandardMaterial && (std.metalness ?? 0) > 0.25) return false;
  return true;
}

function bakeColorAttribute(g: THREE.BufferGeometry, color: THREE.Color): void {
  const pos = g.attributes.position;
  const arr = new Float32Array(pos.count * 3);
  const r = color.r;
  const gCol = color.g;
  const b = color.b;
  for (let i = 0; i < pos.count; i++) {
    arr[i * 3] = r;
    arr[i * 3 + 1] = gCol;
    arr[i * 3 + 2] = b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
}

function flushBuckets(buckets: Map<string, MergeBucket>, targetGroup: THREE.Group, tempGeos: THREE.BufferGeometry[]): void {
  for (const bucket of buckets.values()) {
    if (bucket.geometries.length === 0) continue;
    const hasAllUv = bucket.geometries.every((g) => Boolean(g.attributes.uv));
    const hasAllColor = bucket.geometries.every((g) => Boolean(g.attributes.color));
    for (const g of bucket.geometries) {
      if (!hasAllUv && g.attributes.uv) g.deleteAttribute('uv');
      if (!hasAllColor && g.attributes.color) g.deleteAttribute('color');
    }
    const merged = mergeGeometries(bucket.geometries, false);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, bucket.material);
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    targetGroup.add(mesh);
  }
  for (const g of tempGeos) {
    g.dispose();
  }
}

function pushMeshToBucket(
  mesh: THREE.Mesh,
  transformMatrix: THREE.Matrix4,
  buckets: Map<string, MergeBucket>,
  tempGeos: THREE.BufferGeometry[],
): void {
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  if (!mat) return;

  const rawGeo = mesh.geometry;
  const g = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
  g.applyMatrix4(transformMatrix);
  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }

  let targetMat: THREE.Material = mat;
  let key = `${mat.uuid}|${mesh.castShadow ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}`;

  if (canBakeToVertexColor(mat)) {
    const rawRough = (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial
      ? ((mat as THREE.MeshStandardMaterial).roughness ?? 0.5)
      : 0.78;
    const roughBucket = rawRough < 0.42 ? 0.35 : 0.78;
    const rimS = 0.2;
    const mapTex = mat.map ?? undefined;
    targetMat = getSharedToyMaterial({
      color: 0xffffff,
      roughness: roughBucket,
      metalness: rawRough < 0.42 ? 0.1 : 0.0,
      rimStrength: rimS,
      vertexColors: true,
      map: mapTex,
    });
    if (!mapTex && g.attributes.uv) g.deleteAttribute('uv');
    bakeColorAttribute(g, mat.color);
    key = `vcol|${mapTex ? mapTex.uuid : 'nomap'}|${roughBucket.toFixed(2)}|${mesh.castShadow ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}`;
  } else {
    const needsUv = Boolean((mat as THREE.MeshStandardMaterial).map);
    if (!needsUv && g.attributes.uv) {
      g.deleteAttribute('uv');
    }
    const needsColor = Boolean((mat as THREE.MeshStandardMaterial).vertexColors);
    if (!needsColor && g.attributes.color) {
      g.deleteAttribute('color');
    }
  }

  for (const attr of Object.keys(g.attributes)) {
    if (attr !== 'position' && attr !== 'normal' && attr !== 'uv' && attr !== 'color') {
      g.deleteAttribute(attr);
    }
  }
  tempGeos.push(g);

  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = {
      material: targetMat,
      castShadow: mesh.castShadow,
      receiveShadow: mesh.receiveShadow,
      geometries: [],
    };
    buckets.set(key, bucket);
  }
  bucket.geometries.push(g);
}

/**
 * Merges child meshes inside a single moving pivot Group (ship, truck, rotor, sailboat, balloon)
 * into 1-2 vertex-colored draw calls while preserving its local origin pivot & world transform!
 */
export function compactDynamicPivot(dynRoot: THREE.Group): THREE.Object3D {
  if ((dynRoot as unknown as THREE.Mesh).isMesh || dynRoot.children.length <= 1) {
    return dynRoot;
  }
  // Do not flatten if it contains nested dynamic children or InstancedMeshes
  let hasNestedSpecial = false;
  for (const ch of dynRoot.children) {
    if (ch.userData?.dynamic || (ch as THREE.InstancedMesh).isInstancedMesh || ch.children.length > 0) {
      hasNestedSpecial = true;
      break;
    }
  }
  if (hasNestedSpecial) return dynRoot;

  dynRoot.updateMatrixWorld(true);
  const invRoot = dynRoot.matrixWorld.clone().invert();
  const relMat = new THREE.Matrix4();
  const buckets = new Map<string, MergeBucket>();
  const tempGeos: THREE.BufferGeometry[] = [];

  for (const ch of dynRoot.children) {
    if ((ch as THREE.Mesh).isMesh) {
      const m = ch as THREE.Mesh;
      relMat.multiplyMatrices(invRoot, m.matrixWorld);
      pushMeshToBucket(m, relMat, buckets, tempGeos);
    }
  }

  const compacted = new THREE.Group();
  compacted.name = dynRoot.name;
  compacted.position.copy(dynRoot.position);
  compacted.quaternion.copy(dynRoot.quaternion);
  compacted.scale.copy(dynRoot.scale);
  compacted.userData = { ...dynRoot.userData };
  flushBuckets(buckets, compacted, tempGeos);
  return compacted;
}

/**
 * Collapses hundreds of static world Meshes into a handful of vertex-color super-batched draw calls
 * while preserving `userData.dynamic` pivots and `InstancedMesh` objects cleanly.
 */
export function mergeStaticGroup(source: THREE.Group, label = 'static_batch'): THREE.Group {
  source.updateMatrixWorld(true);

  const out = new THREE.Group();
  out.name = label;

  const buckets = new Map<string, MergeBucket>();
  const dynamicRoots: THREE.Object3D[] = [];
  const tempGeos: THREE.BufferGeometry[] = [];

  const collect = (obj: THREE.Object3D): void => {
    if (obj !== source && obj.userData?.dynamic === true) {
      dynamicRoots.push(obj);
      return;
    }
    if ((obj as THREE.InstancedMesh).isInstancedMesh) {
      dynamicRoots.push(obj);
      return;
    }
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      pushMeshToBucket(mesh, mesh.matrixWorld, buckets, tempGeos);
      return;
    }

    for (const child of obj.children) {
      collect(child);
    }
  };

  collect(source);

  // Move untouched dynamic subtrees into out while preserving exact world transform
  const wp = new THREE.Vector3();
  const wq = new THREE.Quaternion();
  const ws = new THREE.Vector3();
  for (const dyn of dynamicRoots) {
    dyn.updateMatrixWorld(true);
    dyn.matrixWorld.decompose(wp, wq, ws);
    dyn.position.copy(wp);
    dyn.quaternion.copy(wq);
    dyn.scale.copy(ws);
    if ((dyn as THREE.Group).isGroup) {
      out.add(compactDynamicPivot(dyn as THREE.Group));
    } else {
      out.add(dyn);
    }
  }

  flushBuckets(buckets, out, tempGeos);
  return out;
}
