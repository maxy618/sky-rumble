import * as THREE from 'three';
import { createToyMaterial } from '../render/toonPbrMaterial';
import { getVisualTerrainHeight } from './islandTerrain';

const roadTexCache = new Map<string, THREE.CanvasTexture>();

function makeRoadCanvasTex(
  key: string,
  size: number,
  draw: (ctx: CanvasRenderingContext2D, s: number) => void,
): THREE.CanvasTexture {
  const cached = roadTexCache.get(key);
  if (cached) return cached;
  if (typeof document === 'undefined') {
    const fallback = new THREE.CanvasTexture({ width: 1, height: 1 } as unknown as TexImageSource);
    roadTexCache.set(key, fallback);
    return fallback;
  }
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  roadTexCache.set(key, tex);
  return tex;
}

export function getAsphaltRoadTex(): THREE.CanvasTexture {
  return makeRoadCanvasTex('asphalt_highway', 128, (ctx, s) => {
    // Charcoal tarmac
    ctx.fillStyle = '#404752';
    ctx.fillRect(0, 0, s, s);

    // Subtle aggregate speckles
    for (let i = 0; i < 180; i++) {
      const gx = (Math.sin(i * 17.3) * 0.5 + 0.5) * s;
      const gy = (Math.cos(i * 39.7) * 0.5 + 0.5) * s;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.07)';
      ctx.fillRect(gx, gy, 2, 2);
    }

    // Light concrete curb edges
    ctx.fillStyle = '#9aa2ab';
    ctx.fillRect(0, 0, 7, s);
    ctx.fillRect(s - 7, 0, 7, s);

    // Crisp white shoulder stripes
    ctx.fillStyle = '#edf1f5';
    ctx.fillRect(10, 0, 3, s);
    ctx.fillRect(s - 13, 0, 3, s);

    // Dashed warm yellow centerline
    ctx.fillStyle = '#f5c242';
    ctx.fillRect(s * 0.5 - 2.5, 6, 5, s * 0.42);
    ctx.fillRect(s * 0.5 - 2.5, s * 0.5 + 6, 5, s * 0.42);
  });
}

export function getDirtRoadTex(): THREE.CanvasTexture {
  return makeRoadCanvasTex('dirt_country_road', 128, (ctx, s) => {
    ctx.fillStyle = '#bfa06e';
    ctx.fillRect(0, 0, s, s);

    // Dual wheel tracks
    ctx.fillStyle = '#a48352';
    ctx.fillRect(s * 0.28, 0, s * 0.14, s);
    ctx.fillRect(s * 0.58, 0, s * 0.14, s);

    // Soft grassy verge
    ctx.fillStyle = '#7b8f54';
    ctx.fillRect(0, 0, 9, s);
    ctx.fillRect(s - 9, 0, 9, s);

    for (let i = 0; i < 140; i++) {
      const gx = (Math.sin(i * 23.1) * 0.5 + 0.5) * s;
      const gy = (Math.cos(i * 41.3) * 0.5 + 0.5) * s;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,244,210,0.08)' : 'rgba(65,45,20,0.08)';
      ctx.fillRect(gx, gy, 3, 3);
    }
  });
}

export function getUrbanPlazaTex(): THREE.CanvasTexture {
  return makeRoadCanvasTex('urban_cobble_plaza', 128, (ctx, s) => {
    ctx.fillStyle = '#cbc3b4';
    ctx.fillRect(0, 0, s, s);
    const step = s / 8;
    for (let r = 0; r < 8; r++) {
      const off = (r % 2) * (step * 0.5);
      for (let c = -1; c <= 8; c++) {
        const shade = 192 + ((r * 19 + c * 29) % 24);
        ctx.fillStyle = `rgb(${shade}, ${shade - 5}, ${shade - 12})`;
        ctx.fillRect(c * step + off + 1, r * step + 1, step - 2, step - 2);
      }
    }
  });
}

/**
 * Builds a terrain-hugging 3D curved ribbon road mesh cleanly stitched across
 * hills, bridge approaches, and flat plazas with zero z-fighting.
 */
export function buildRibbonRoadMesh(
  points: Array<[number, number]>,
  width: number,
  stepM: number,
  mat: THREE.Material,
  yOffset = 0.38,
  closed = false,
): THREE.Mesh {
  const vecPts = points.map(([x, z]) => new THREE.Vector3(x, 0, z));
  const curve = new THREE.CatmullRomCurve3(vecPts, closed, 'catmullrom', 0.45);
  const approxLen = curve.getLength();
  const segments = Math.max(12, Math.ceil(approxLen / Math.max(6, Math.min(12, stepM))));
  const halfW = width * 0.5;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  let accumDist = 0;
  let prevCx = 0;
  let prevCz = 0;

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const p = curve.getPointAt(t);
    const tan = curve.getTangentAt(t);
    const tLen = Math.hypot(tan.x, tan.z) || 1;
    const rx = -tan.z / tLen;
    const rz = tan.x / tLen;

    if (i > 0) {
      accumDist += Math.hypot(p.x - prevCx, p.z - prevCz);
    }
    prevCx = p.x;
    prevCz = p.z;

    const lx = p.x - rx * halfW;
    const lz = p.z - rz * halfW;
    const rxx = p.x + rx * halfW;
    const rzz = p.z + rz * halfW;

    // Sample all 3 cross-section points and lift road crown safely above terrain triangles
    const hL = getVisualTerrainHeight(lx, lz);
    const hC = getVisualTerrainHeight(p.x, p.z);
    const hR = getVisualTerrainHeight(rxx, rzz);
    const maxY = Math.max(0.4, hL, hC, hR);

    const ly = maxY + yOffset;
    const cy = maxY + yOffset + 0.08;
    const ry = maxY + yOffset;

    const vCoord = accumDist / 26;
    positions.push(lx, ly, lz, p.x, cy, p.z, rxx, ry, rzz);
    normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    uvs.push(0, vCoord, 0.5, vCoord, 1, vCoord);

    if (i < segments) {
      const b0 = i * 3;
      const b1 = (i + 1) * 3;
      // CCW winding from above (+Y normals so top surface is never backface-culled!)
      indices.push(b0, b0 + 1, b1, b0 + 1, b1 + 1, b1);
      indices.push(b0 + 1, b0 + 2, b1 + 1, b0 + 2, b1 + 2, b1 + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

export interface RoadNetworkResult {
  roadsideLampPositions: Array<{ x: number; y: number; z: number }>;
}

/**
 * Connected island-wide 3D paved highway & country road network linking all 3 bridges,
 * both airfields, harbors, motor pools, hamlets, and city ring boulevards.
 */
export function buildRoadNetwork(
  rawGroup: THREE.Group,
  bulbMat: THREE.Material,
): RoadNetworkResult {
  const asphaltMat = createToyMaterial({
    color: 0xffffff,
    roughness: 0.88,
    rimStrength: 0.04,
    map: getAsphaltRoadTex(),
  });
  asphaltMat.polygonOffset = true;
  asphaltMat.polygonOffsetFactor = -2;
  asphaltMat.polygonOffsetUnits = -4;

  const dirtMat = createToyMaterial({
    color: 0xffffff,
    roughness: 0.92,
    rimStrength: 0.04,
    map: getDirtRoadTex(),
  });
  dirtMat.polygonOffset = true;
  dirtMat.polygonOffsetFactor = -2;
  dirtMat.polygonOffsetUnits = -3;

  const pavedHighways: Array<{ pts: Array<[number, number]>; w: number }> = [
    // 1. Allied Alpha (0,2150) -> South Suburbs (-180,1180) -> Downtown/Industrial (140,-110)
    { pts: [[0, 2150], [-60, 1700], [-180, 1180], [-40, 600], [140, -110]], w: 18 },
    // 2. Allied Motor Pool (-520,1480) -> South Suburbs -> Downtown west avenue
    { pts: [[-520, 1480], [-360, 1180], [-180, 1180], [-300, 500], [-240, -165]], w: 16 },
    // 3. Downtown (B) -> Harbor Metropolis (A) -> Harbor Quay
    { pts: [[140, -110], [-180, -145], [-520, -165], [-810, -205], [-1050, -220]], w: 19 },
    { pts: [[-1050, -220], [-1038, -460], [-1020, -686]], w: 18 },
    // 4. Harbor Causeway -> Harbor Bridge south approach (-240,-830)
    { pts: [[-520, -165], [-340, -490], [-240, -835]], w: 19 },
    // 5. Harbor Bridge north approach -> Northern City (-710,-1850) -> Northern Quay
    { pts: [[-240, -1325], [-430, -1610], [-710, -1850]], w: 19 },
    { pts: [[-710, -1850], [-710, -1610], [-710, -1372]], w: 17 },
    // 6. Northern City -> Enemy Depot (460,-1620) -> Enemy Alpha (0,-2300)
    { pts: [[-710, -1850], [-360, -1720], [55, -1620], [460, -1620]], w: 18 },
    { pts: [[460, -1620], [220, -1980], [0, -2300]], w: 18 },
    // 7. Downtown -> Rail Bridge south approach (460,-830)
    { pts: [[140, -110], [310, -460], [460, -835]], w: 19 },
    // 8. Rail Bridge north approach -> Enemy Depot
    { pts: [[460, -1325], [410, -1430], [460, -1620]], w: 19 },
    // 9. Harbor (A) -> West Bay Bridge south approach (-1120,-830)
    { pts: [[-1050, -220], [-1080, -520], [-1120, -835]], w: 18 },
    // 10. West Bay Bridge north approach -> Northern City
    { pts: [[-1120, -1325], [-900, -1600], [-710, -1850]], w: 18 },
    // 11. Enemy Bravo (2550,-1400) -> Eastern farms -> Enemy Depot
    { pts: [[2550, -1400], [1900, -1550], [1200, -1700], [460, -1620]], w: 17 },
    // 12. Allied Bravo (-2650,1050) -> West Valley Hamlet (-1820,720) -> Harbor
    { pts: [[-2650, 1050], [-2250, 880], [-1820, 720], [-1400, 420], [-1050, -220]], w: 17 },
    // 13. Allied Alpha (0,2150) -> SE Alpine Chalets (1020,1780) & Castle (1480,2380)
    { pts: [[0, 2150], [520, 2000], [1020, 1780], [1280, 2100], [1480, 2380]], w: 15 },
    // 14. Enemy Alpha (0,-2300) -> NW Coastal Village (-1250,-3100) -> Northern City (-710,-1850)
    { pts: [[0, -2300], [-650, -2750], [-1250, -3100], [-1150, -2450], [-710, -1850]], w: 15 },
    // 15. West Coastal Highway: Harbor (-1050,-220) -> West Coast (-2600,-350) -> Allied Bravo (-2650,1050)
    { pts: [[-1050, -220], [-1750, -300], [-2550, -280], [-2650, 420], [-2650, 1050]], w: 15 },
    // 16. Harbor Cathedral & Stadium Connector Avenues + South Motor Pool Link
    { pts: [[-1050, -220], [-920, -260], [-740, 240], [-460, 160]], w: 15 },
    { pts: [[-1020, -686], [-890, -686], [-620, -580], [-460, -580]], w: 16 },
    // Downtown avenue grid (22 m wide, over the 14 m flat)
    { pts: [[-560, -580], [480, -580]], w: 22 },
    { pts: [[-560, -340], [480, -340]], w: 22 },
    { pts: [[-560, -110], [480, -110]], w: 22 },
    { pts: [[-560, 160], [480, 160]], w: 22 },
    { pts: [[-460, 420], [-460, -760]], w: 22 },
    { pts: [[-160, 420], [-160, -760]], w: 22 },
    { pts: [[140, 420], [140, -760]], w: 22 },
    { pts: [[420, 420], [420, -760]], w: 22 },
  ];

  const dirtRoads: Array<{ pts: Array<[number, number]>; w: number }> = [
    // Downtown (B) -> Crossroads (C, 1120,260) -> Canyon Viaduct west rim (1480,-180)
    { pts: [[140, -110], [560, 60], [1120, 260], [1300, 60], [1480, -180]], w: 14 },
    // Canyon Viaduct east rim (1820,-180) -> East Bay Village (2750,-400) -> Lighthouse (3180,-1720)
    { pts: [[1820, -180], [2280, -320], [2750, -400], [2880, -1100], [3180, -1720]], w: 13 },
    // SW Farmstead Valley -> Windmill Highland Ridge (-2300,1500) -> SW Loop
    { pts: [[-520, 1480], [-1000, 1200], [-1500, 1100], [-1900, 1300], [-2300, 1500], [-2650, 1050]], w: 13 },
    // Harbor south suburbs -> SW farm valley
    { pts: [[-1050, -220], [-960, 220], [-1100, 650], [-1500, 1100]], w: 13 },
    // Alpine chalet lane: Crossroads -> Saddle (1020,1780)
    { pts: [[1120, 260], [1050, 1000], [1020, 1780]], w: 12 },
    // NE Farm Belt Loop from Enemy Depot -> Enemy Bravo -> East Bay link
    { pts: [[460, -1620], [900, -1900], [1400, -2150], [2000, -1800], [2550, -1400]], w: 12 },
    // SE farms loop: Crossroads -> eastern fields -> Canyon reservoir dam (1650,320)
    { pts: [[1120, 260], [1400, 500], [1650, 320]], w: 12 },
  ];

  for (const hwy of pavedHighways) {
    rawGroup.add(buildRibbonRoadMesh(hwy.pts, hwy.w, 12, asphaltMat, 0.42));
  }
  for (const dr of dirtRoads) {
    rawGroup.add(buildRibbonRoadMesh(dr.pts, dr.w, 14, dirtMat, 0.36));
  }

  // Roadside lamp & utility poles along primary paved highways & bridge approaches (1 InstancedMesh!)
  const roadsideLampPositions: Array<{ x: number; y: number; z: number }> = [];
  const poleSpots: Array<[number, number, number]> = [];
  const dummy = new THREE.Object3D();

  for (let hIdx = 0; hIdx < pavedHighways.length; hIdx++) {
    const curve = new THREE.CatmullRomCurve3(
      pavedHighways[hIdx].pts.map(([x, z]) => new THREE.Vector3(x, 0, z)),
      false,
      'catmullrom',
      0.45,
    );
    const len = curve.getLength();
    const count = Math.max(2, Math.floor(len / 95));
    for (let k = 1; k < count; k++) {
      const t = k / count;
      const p = curve.getPointAt(t);
      const tan = curve.getTangentAt(t);
      const tLen = Math.hypot(tan.x, tan.z) || 1;
      const rx = -tan.z / tLen;
      const rz = tan.x / tLen;
      const side = k % 2 === 0 ? 1 : -1;
      const px = p.x + rx * side * (pavedHighways[hIdx].w * 0.56);
      const pz = p.z + rz * side * (pavedHighways[hIdx].w * 0.56);
      const py = getVisualTerrainHeight(px, pz);
      if (py < 3.0) continue;
      poleSpots.push([px, py, pz]);
      if (k % 2 === 0 && roadsideLampPositions.length < 90) {
        roadsideLampPositions.push({ x: px, y: py + 6.8, z: pz });
      }
    }
  }

  if (poleSpots.length > 0) {
    const poleMat = createToyMaterial({ color: 0x454f5b, roughness: 0.65 });
    const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.24, 0.34, 7.2, 6), poleMat, poleSpots.length);
    const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.58, 7, 5), bulbMat, poleSpots.length);
    poleSpots.forEach(([px, py, pz], i) => {
      dummy.position.set(px, py + 3.4, pz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);

      dummy.position.set(px, py + 7.1, pz);
      dummy.updateMatrix();
      bulbs.setMatrixAt(i, dummy.matrix);
    });
    poles.instanceMatrix.needsUpdate = true;
    bulbs.instanceMatrix.needsUpdate = true;
    rawGroup.add(poles, bulbs);
  }

  return { roadsideLampPositions };
}
