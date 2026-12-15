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
  // Closed rings use LINEAR interpolation between control points: Catmull-Rom
  // overshoots on closed loops and self-intersects into figure-eight petals
  // (seen in survey tiles as doubled ring boulevards). Open roads keep the
  // smooth spline. With 14-18 ring points the polygon reads as a clean oval.
  const curve = new THREE.CatmullRomCurve3(vecPts, closed, closed ? 'catmullrom' : 'catmullrom', closed ? 0 : 0.45);
  const approxLen = curve.getLength();
  const segments = Math.max(16, Math.ceil(approxLen / Math.max(3, Math.min(5, stepM))));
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

    // Sample the full cross-section (5 points) and lift the road crown safely
    // above terrain triangles. The analytic height can differ from the actual
    // mesh interpolation on slopes, so add a 0.55 m safety margin: a road
    // that dips under the terrain looks exactly like a "break" in the network.
    const hL = getVisualTerrainHeight(lx, lz);
    const hC = getVisualTerrainHeight(p.x, p.z);
    const hR = getVisualTerrainHeight(rxx, rzz);
    const hLM = getVisualTerrainHeight(p.x - rx * halfW * 0.5, p.z - rz * halfW * 0.5);
    const hRM = getVisualTerrainHeight(p.x + rx * halfW * 0.5, p.z + rz * halfW * 0.5);
    const maxY = Math.max(0.4, hL, hC, hR, hLM, hRM) + 0.55;

    const ly = maxY + yOffset;
    const cy = maxY + yOffset + 0.12;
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

export const RAIL_CONTROL_POINTS: ReadonlyArray<[number, number]> = [
  [528, -540],   // East of Downtown edge (x <= 480)
  [528, -220],   // Clean rail corridor west of Cooling Towers (665 / 735)
  [528, 30],     // Glides right past Freight Siding Yard (x = 590..634)
  [525, 340],    // West of East Suburb
  [460, 500],    // South of Downtown slab
  [0, 520],
  [-480, 515],
  [-670, 445],   // South of Football Stadium (-740, 240)
  [-855, 320],   // West of Football Stadium
  [-875, 110],
  [-835, -110],  // Runs beside Railway Terminal (-900, -105)
  [-830, -390],
  [-835, -620],  // Cleanly east of Harbor waterfront warehouses
  [-980, -790],  // Approaches West Bay Bridge cleanly over causeway edge
  [-1120, -885], // West Bay Bridge south approach
  [-1120, -1275],// West Bay Bridge north approach
  [-1240, -1560],
  [-340, -1620],
  [380, -1580],
  [460, -1275],  // Rail Bridge north approach
  [460, -885],   // Rail Bridge south approach
];

export function createRailCurve(): THREE.CatmullRomCurve3 {
  return new THREE.CatmullRomCurve3(
    RAIL_CONTROL_POINTS.map(([x, z]) => new THREE.Vector3(x, 0, z)),
    true,
  );
}

let cachedRailSamples: Array<[number, number]> | null = null;

function getRailSamples(): ReadonlyArray<[number, number]> {
  if (!cachedRailSamples) {
    const curve = createRailCurve();
    const n = 260;
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < n; i++) {
      const p = curve.getPointAt(i / n);
      pts.push([p.x, p.z]);
    }
    cachedRailSamples = pts;
  }
  return cachedRailSamples;
}

/** Returns true if XZ position lies within minDist meters of the railway corridor. */
export function isNearRailway(x: number, z: number, minDist = 28): boolean {
  const samples = getRailSamples();
  const minDistSq = minDist * minDist;
  for (let i = 0; i < samples.length; i++) {
    const dx = x - samples[i][0];
    const dz = z - samples[i][1];
    if (dx * dx + dz * dz < minDistSq) return true;
  }
  return false;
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
    //    Final leg rides the x=-160 / x=140 avenues instead of cutting diagonally
    //    through downtown blocks (survey tile_r04_c05: road through buildings).
    //    Single straight road north from the runway threshold; the castle lane
    //    (Hwy13) branches off it at (-60,1700) — the old design forked two
    //    ribbons at the threshold itself into a crooked Y (user screenshot).
    { pts: [[0, 2150], [-60, 1700], [-180, 1180], [-160, 600], [140, 160], [140, -110]], w: 18 },
    // 2. Allied Motor Pool (-520,1480) -> South Suburbs -> Downtown southwest corner
    { pts: [[-520, 1480], [-360, 1180], [-180, 1180], [-300, 500], [-460, 160]], w: 16 },
    // 3. Downtown (B) -> Harbor Metropolis (A) -> Harbor Quay
    { pts: [[140, -110], [-180, -145], [-520, -165], [-810, -205], [-1050, -220]], w: 19 },
    { pts: [[-1050, -220], [-1038, -460], [-1020, -686]], w: 18 },
    // 4. Harbor Causeway -> Harbor Bridge south ramp foot (deck cz-180, ramp to cz-265;
    //    road must overlap the ramp base at z=-860, never stop short in the grass)
    { pts: [[-520, -165], [-340, -490], [-240, -865]], w: 19 },
    // 5. Harbor Bridge north ramp foot (cz+180 deck end, ramp to cz+265 => z=-815... north side z=-1345) -> Northern City -> Northern Quay
    { pts: [[-240, -1320], [-430, -1610], [-710, -1850]], w: 19 },
    { pts: [[-710, -1850], [-710, -1610], [-710, -1365]], w: 17 },
    // 6. Northern City -> Enemy Depot (460,-1620) -> Enemy Alpha (0,-2300)
    { pts: [[-710, -1850], [-360, -1720], [55, -1620], [460, -1620]], w: 18 },
    { pts: [[460, -1620], [220, -1980], [0, -2300]], w: 18 },
    // 7. Downtown -> Rail Bridge south ramp foot (460,-865). Rides the avenue
    //    grid (x=140 north, z=-580 east) — the old diagonal cut straight
    //    through downtown tower blocks (survey tile_r04_c05).
    { pts: [[140, -110], [140, -580], [420, -580], [460, -865]], w: 19 },
    // 8. Rail Bridge north ramp foot (460,-1320) -> Enemy Depot
    { pts: [[460, -1320], [410, -1430], [460, -1620]], w: 19 },
    // 9. Harbor (A) -> West Bay Bridge south ramp foot (-1120,-865)
    { pts: [[-1050, -220], [-1080, -520], [-1120, -865]], w: 18 },
    // 10. West Bay Bridge north ramp foot (-1120,-1320) -> Northern City
    { pts: [[-1120, -1320], [-900, -1600], [-710, -1850]], w: 18 },
    // 11. Enemy Bravo (2550,-1400) -> Eastern farms -> Enemy Depot
    { pts: [[2550, -1400], [1900, -1550], [1200, -1700], [460, -1620]], w: 17 },
    // 12. Allied Bravo (-2650,1050) -> West Valley Hamlet (-1820,720) -> Harbor
    { pts: [[-2650, 1050], [-2250, 880], [-1820, 720], [-1400, 420], [-1050, -220]], w: 17 },
    // 13. Allied Alpha (0,2150) -> SE Alpine Chalets (1020,1780) & Castle (1480,2380)
    //     Branches off Hwy1 at (-60,1700) instead of forking at the runway
    //     threshold — one clean junction disc there, no crooked Y at spawn.
    { pts: [[-60, 1700], [520, 2000], [1020, 1780], [1280, 2100], [1480, 2380]], w: 15 },
    // 14. Enemy Alpha (0,-2300) -> NW Coastal Village (-1250,-3100) -> Northern City (-710,-1850)
    //     Extra waypoints soften the village hairpin (survey tile_r01_c02:
    //     CatmullRom looped back on itself at the sharp turn).
    { pts: [[0, -2300], [-650, -2750], [-1250, -3100], [-1080, -2820], [-1150, -2450], [-950, -2150], [-710, -1850]], w: 15 },
    // 15. West Coastal Highway: Harbor (-1050,-220) -> West Coast (-2600,-350) -> branch off Hwy12 at (-2250,880)
    { pts: [[-1050, -220], [-1750, -300], [-2550, -280], [-2650, 420], [-2650, 760], [-2400, 840], [-2250, 880]], w: 15 },
    // 16. Harbor Cathedral & Stadium Connector Avenues + South Motor Pool Link.
    //     Stadium bypass runs on the EAST side (x=-620): the old line passed
    //     straight through the stadium bowl at (-740,240) (survey tile_r05_c04).
    { pts: [[-1050, -220], [-920, -260], [-620, -60], [-620, 160], [-460, 160]], w: 15 },
    { pts: [[-1020, -686], [-890, -686], [-620, -580], [-460, -580]], w: 16 },
    // Downtown avenue grid (22 m wide). The z=-340 avenue detours AROUND the
    // Central Park lake (center -240,-340, r=48) on a smooth arc at r=104 so
    // the road is continuous W->E with zero stubs ending in the lawn.
    { pts: [[-460, -580], [420, -580]], w: 22 },
    { pts: [[-460, -340], [-360, -340], [-318, -386], [-240, -444], [-162, -386], [-120, -340], [420, -340]], w: 22 },
    { pts: [[-460, -110], [420, -110]], w: 22 },
    { pts: [[-460, 160], [420, 160]], w: 22 },
    { pts: [[-460, 160], [-460, -580]], w: 22 },
    { pts: [[-160, 160], [-160, -580]], w: 22 },
    { pts: [[140, 160], [140, -580]], w: 22 },
    { pts: [[420, 160], [420, -580]], w: 22 },
  ];

  const dirtRoads: Array<{ pts: Array<[number, number]>; w: number }> = [
    // Downtown (B) -> Crossroads (C, 1120,260) -> Canyon Viaduct west rim (1480,-180)
    { pts: [[140, -110], [560, 60], [1120, 260], [1300, 60], [1480, -180]], w: 14 },
    // Canyon Viaduct east rim (1820,-180) -> East Bay Village (2750,-400) -> Lighthouse (3180,-1720)
    { pts: [[1820, -180], [2280, -320], [2750, -400], [2880, -1100], [3180, -1720]], w: 13 },
    // SW Farmstead Valley -> Windmill Highland Ridge (-2300,1500) -> SW Loop
    { pts: [[-520, 1480], [-1000, 1200], [-1500, 1100], [-1900, 1300], [-2300, 1500], [-2350, 1150], [-2250, 880]], w: 13 },
    // Harbor south suburbs -> SW farm valley
    { pts: [[-1050, -220], [-960, 220], [-1100, 650], [-1500, 1100]], w: 13 },
    // Alpine chalet lane: Crossroads -> Saddle (1020,1780)
    { pts: [[1120, 260], [1050, 1000], [1020, 1780]], w: 12 },
    // NE Farm Belt Loop from Enemy Depot -> Enemy Bravo -> East Bay link
    { pts: [[460, -1620], [900, -1900], [1400, -2150], [2000, -1800], [2550, -1400]], w: 12 },
    // SE farms loop: Crossroads -> eastern fields -> Canyon reservoir dam (1650,320)
    //    Ends at the dam TOE powerhouse apron (1650,272), not in the reservoir:
    //    the old last point (1650,320) sat on open water north of the wall.
    { pts: [[1120, 260], [1400, 500], [1580, 400], [1650, 272]], w: 12 },
  ];

  for (const hwy of pavedHighways) {
    rawGroup.add(buildRibbonRoadMesh(hwy.pts, hwy.w, 8, asphaltMat, 0.50));
  }
  for (const dr of dirtRoads) {
    rawGroup.add(buildRibbonRoadMesh(dr.pts, dr.w, 10, dirtMat, 0.42));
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

  // Junction discs where two ribbons meet at a sharp fork but neither has a
  // centreline node to blend through. The castle lane branches off Hwy1 at
  // (-60,1700) with a clean disc; without it the two ribbon ends leave a
  // grass wedge notch at the fork apex.
  const junctionSpots: Array<[number, number, number]> = [
    [-60, 1700, 16],
    [-2250, 880, 15],
  ];
  for (const [jx, jz, jr] of junctionSpots) {
    const jy = getVisualTerrainHeight(jx, jz);
    const discGeo = new THREE.CircleGeometry(jr, 24);
    // Rescale UVs so asphalt density matches the ribbons (CircleGeometry
    // ships 0..1 UVs — unscaled, the texture stretched over the whole disc).
    const uv = discGeo.getAttribute('uv');
    const uvScale = (jr * 2) / 26;
    for (let vi = 0; vi < uv.count; vi++) {
      uv.setXY(vi, uv.getX(vi) * uvScale, uv.getY(vi) * uvScale);
    }
    const disc = new THREE.Mesh(discGeo, asphaltMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(jx, jy + 0.95, jz);
    disc.receiveShadow = true;
    rawGroup.add(disc);
  }

  // =========================================================================
  // ROADWORKS TERMINI: legitimate road ends (castle lane, dam, canyon rims,
  // lighthouse, observatory spur) dressed as work zones — striped barriers,
  // cones, drums, sandbags and warning signs — so no road simply stops in
  // the grass. Four InstancedMeshes total (zero hot-path cost, no per-frame
  // work); several layout variants cycle per terminus so they never repeat.
  // =========================================================================
  const barrierTex = makeRoadCanvasTex('roadworks_barrier', 128, (ctx, s) => {
    ctx.fillStyle = '#e8e8e8';
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#d63a2a';
    for (let x = -s; x < s * 2; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, s);
      ctx.lineTo(x + 16, s);
      ctx.lineTo(x + 16 + s * 0.5, 0);
      ctx.lineTo(x + s * 0.5, 0);
      ctx.closePath();
      ctx.fill();
    }
  });
  const signTex = makeRoadCanvasTex('roadworks_sign', 128, (ctx, s) => {
    ctx.fillStyle = '#f2f2f2';
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = '#c22e1f';
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, s - 10, s - 10);
    ctx.fillStyle = '#1c1c1c';
    ctx.font = 'bold 30px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('ROAD', s / 2, 48);
    ctx.fillText('WORKS', s / 2, 82);
    ctx.fillStyle = '#c22e1f';
    ctx.fillRect(s / 2 - 34, 94, 68, 10);
  });
  const barrierMat = createToyMaterial({ color: 0xffffff, roughness: 0.7, map: barrierTex });
  const signMat = createToyMaterial({ color: 0xffffff, roughness: 0.6, map: signTex });
  // One shared material for legs/cones/drums/sandbags, tinted per-instance via
  // instanceColor — keeps the world material budget (world_grounding test)
  // flat while adding the whole roadworks set.
  const worksMat = createToyMaterial({ color: 0xffffff, roughness: 0.82 });
  const WORKS_COLORS = {
    leg: new THREE.Color(0x4a4f55),
    cone: new THREE.Color(0xe85d1f),
    drum: new THREE.Color(0xd8d3c8),
    bag: new THREE.Color(0x9a8a68),
  };

  // [x, z, facingYaw(rad, direction road arrives FROM), variant]
  const termini: Array<[number, number, number, number]> = [
    [1480, 2380, Math.atan2(1480 - 1280, 2380 - 2100), 0], // castle lane end (Hwy13)
    [1650, 272, Math.atan2(1650 - 1580, 272 - 400), 1], // dam toe powerhouse apron
    [1480, -180, Math.atan2(1480 - 1300, -180 - 60), 2], // canyon viaduct west rim
    [1820, -180, Math.atan2(1820 - 2280, -180 + 320), 3], // canyon viaduct east rim
    [3180, -1720, Math.atan2(3180 - 2880, -1720 + 1100), 1], // lighthouse lane
    [920, 2860, Math.atan2(920 - 1020, 2860 - 1780), 2], // observatory spur
  ];
  const dummyW = new THREE.Object3D();
  const put = (im: THREE.InstancedMesh, idx: number, x: number, y: number, z: number, yaw: number, sx = 1, sy = 1, sz = 1, rx = 0) => {
    dummyW.position.set(x, y, z);
    dummyW.rotation.set(rx, yaw, 0);
    dummyW.scale.set(sx, sy, sz);
    dummyW.updateMatrix();
    im.setMatrixAt(idx, dummyW.matrix);
  };
  interface TerminusParts {
    boards: Array<[number, number, number, number, number, number, number]>;
    legs: Array<[number, number, number, number]>;
    cones: Array<[number, number, number, number]>;
    drums: Array<[number, number, number]>;
    bags: Array<[number, number, number, number]>;
    signs: Array<[number, number, number, number]>;
  }
  const parts: TerminusParts = { boards: [], legs: [], cones: [], drums: [], bags: [], signs: [] };
  for (const [tx, tz, yaw, variant] of termini) {
    const ty = getVisualTerrainHeight(tx, tz);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const rx2 = fz;
    const rz2 = -fx;
    const at = (along: number, side: number): [number, number] => [tx + fx * along + rx2 * side, tz + fz * along + rz2 * side];
    const groundY = (x: number, z: number) => getVisualTerrainHeight(x, z);
    if (variant === 0) {
      // Full-width striped barrier on two legs + cone taper + drum pair
      const [bx, bz] = at(0, 0);
      parts.boards.push([bx, groundY(bx, bz) + 1.05, bz, yaw + Math.PI / 2, 11, 0.85, 0.18]);
      for (const s of [-4.6, 4.6]) {
        const [lx, lz] = at(0.3, s);
        parts.legs.push([lx, groundY(lx, lz), lz, yaw + Math.PI / 2]);
      }
      for (let i = 0; i < 5; i++) {
        const [cx2, cz2] = at(-2 - i * 3.2, (i % 2 === 0 ? -1 : 1) * (2.2 + i * 0.55));
        parts.cones.push([cx2, groundY(cx2, cz2), cz2, i * 1.7]);
      }
      for (const s of [-6.4, 6.4]) {
        const [dx, dz] = at(0.6, s);
        parts.drums.push([dx, groundY(dx, dz), dz]);
      }
      const [sx3, sz3] = at(-4.5, 6.8);
      parts.signs.push([sx3, groundY(sx3, sz3), sz3, yaw + Math.PI]);
    } else if (variant === 1) {
      // Two half barriers angled inward + sandbag row + sign
      for (const s of [-1, 1]) {
        const [bx, bz] = at(0, s * 3.1);
        parts.boards.push([bx, groundY(bx, bz) + 1.0, bz, yaw + Math.PI / 2 + s * 0.38, 6.4, 0.8, 0.16]);
        for (const off of [-2.4, 2.4]) {
          const [lx, lz] = at(0.3, s * 3.1 + off);
          parts.legs.push([lx, groundY(lx, lz), lz, yaw + Math.PI / 2]);
        }
      }
      for (let i = 0; i < 6; i++) {
        const [gx, gz] = at(1.6, -5 + i * 2);
        parts.bags.push([gx, groundY(gx, gz), gz, i * 0.9]);
      }
      for (let i = 0; i < 3; i++) {
        const [cx2, cz2] = at(-3 - i * 3.4, -3.4 + i * 3.4);
        parts.cones.push([cx2, groundY(cx2, cz2), cz2, i * 2.1]);
      }
      const [sx3, sz3] = at(-3.4, -6.6);
      parts.signs.push([sx3, groundY(sx3, sz3), sz3, yaw + Math.PI]);
    } else if (variant === 2) {
      // Cone funnel closing the road + single barrier + drum cluster
      for (let i = 0; i < 7; i++) {
        const [cx2, cz2] = at(-i * 2.6, (i % 2 === 0 ? -1 : 1) * (1.2 + i * 0.75));
        parts.cones.push([cx2, groundY(cx2, cz2), cz2, i * 1.3]);
      }
      const [bx, bz] = at(0.5, 0);
      parts.boards.push([bx, groundY(bx, bz) + 1.02, bz, yaw + Math.PI / 2, 9, 0.82, 0.17]);
      for (const s of [-3.8, 3.8]) {
        const [lx, lz] = at(0.8, s);
        parts.legs.push([lx, groundY(lx, lz), lz, yaw + Math.PI / 2]);
      }
      for (let i = 0; i < 3; i++) {
        const [dx, dz] = at(1.4, -5.6 + i * 0.4);
        parts.drums.push([dx + (i % 2) * 0.9, groundY(dx, dz), dz + (i === 1 ? 0.9 : 0)]);
      }
      const [sx3, sz3] = at(-5, 5.8);
      parts.signs.push([sx3, groundY(sx3, sz3), sz3, yaw + Math.PI]);
    } else {
      // Zigzag boards + sandbags + drums, no sign (remote rim)
      for (let i = 0; i < 3; i++) {
        const [bx, bz] = at(i * 0.8, -4.4 + i * 4.4);
        parts.boards.push([bx, groundY(bx, bz) + 1.0, bz, yaw + Math.PI / 2 + (i - 1) * 0.3, 5.2, 0.8, 0.16]);
        const [lx, lz] = at(i * 0.8 + 0.3, -4.4 + i * 4.4);
        parts.legs.push([lx, groundY(lx, lz), lz, yaw + Math.PI / 2]);
      }
      for (let i = 0; i < 5; i++) {
        const [gx, gz] = at(2.0, -4 + i * 2);
        parts.bags.push([gx, groundY(gx, gz), gz, i * 1.1]);
      }
      for (const s of [-6.2, 6.2]) {
        const [dx, dz] = at(0.8, s);
        parts.drums.push([dx, groundY(dx, dz), dz]);
      }
      for (let i = 0; i < 3; i++) {
        const [cx2, cz2] = at(-3 - i * 3, 4.6 - i * 4.6);
        parts.cones.push([cx2, groundY(cx2, cz2), cz2, i * 0.8]);
      }
    }
    void ty;
  }
  const mkInst = (geo: THREE.BufferGeometry, mat: THREE.Material, count: number) => {
    const im = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
    im.castShadow = true;
    im.receiveShadow = true;
    im.count = count;
    return im;
  };
  const boardsIM = mkInst(new THREE.BoxGeometry(1, 1, 1), barrierMat, parts.boards.length);
  parts.boards.forEach(([x, y, z, yaw, w, h, d], i) => put(boardsIM, i, x, y, z, yaw, w, h, d));
  const legsIM = mkInst(new THREE.BoxGeometry(0.16, 1.15, 0.16), worksMat, parts.legs.length);
  parts.legs.forEach(([x, y, z, yaw], i) => { put(legsIM, i, x, y + 0.55, z, yaw); legsIM.setColorAt(i, WORKS_COLORS.leg); });
  const conesIM = mkInst(new THREE.ConeGeometry(0.42, 0.95, 10), worksMat, parts.cones.length);
  parts.cones.forEach(([x, y, z, yaw], i) => { put(conesIM, i, x, y + 0.48, z, yaw); conesIM.setColorAt(i, WORKS_COLORS.cone); });
  const drumsIM = mkInst(new THREE.CylinderGeometry(0.55, 0.55, 1.15, 12), worksMat, parts.drums.length);
  parts.drums.forEach(([x, y, z], i) => { put(drumsIM, i, x, y + 0.58, z, i * 0.7); drumsIM.setColorAt(i, WORKS_COLORS.drum); });
  const bagsIM = mkInst(new THREE.BoxGeometry(1.15, 0.42, 0.62), worksMat, parts.bags.length);
  parts.bags.forEach(([x, y, z, yaw], i) => { put(bagsIM, i, x, y + 0.21 + (i % 2) * 0.3, z, yaw); bagsIM.setColorAt(i, WORKS_COLORS.bag); });
  const signsIM = mkInst(new THREE.BoxGeometry(1.7, 1.35, 0.08), signMat, parts.signs.length);
  parts.signs.forEach(([x, y, z, yaw], i) => put(signsIM, i, x, y + 1.55, z, yaw));
  const signPostsIM = mkInst(new THREE.BoxGeometry(0.1, 1.1, 0.1), worksMat, parts.signs.length);
  parts.signs.forEach(([x, y, z, yaw], i) => { put(signPostsIM, i, x, y + 0.55, z, yaw); signPostsIM.setColorAt(i, WORKS_COLORS.leg); });
  for (const im of [boardsIM, legsIM, conesIM, drumsIM, bagsIM, signsIM, signPostsIM]) {
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    rawGroup.add(im);
  }

  return { roadsideLampPositions };
}
