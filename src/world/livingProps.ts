import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { QualityPreset } from '../input/settings';
import { createToyMaterial, getSharedToyMaterial } from '../render/toonPbrMaterial';
import {
  buildToyBarn,
  buildToyHouse,
  buildToySilo,
  createFenceSegmentGeometry,
} from './architecture';
import { ColliderWorld } from './colliderWorld';
import { mergeStaticGroup } from './geometryBatcher';
import {
  WORLD_LANDMARKS,
  computeTankRoadMask,
  getForestDensity,
  getVisualTerrainHeight,
  queryDrivableSurfaceHeight,
} from './islandTerrain';
import { createRailCurve, isNearRailway } from './roadNetwork';
import { buildRoute, pointAtDistance, type BuiltRoute } from './roadGraph';

// ---------------------------------------------------------------------------
// Detailed toy vehicles (vertex-colored merged geometries, ONE shared
// material for every type — body tint comes from instanceColor). Forward
// is +Z, origin at ground centre, matching rotY = atan2(dx, dz).
// ---------------------------------------------------------------------------

const vehicleMat = getSharedToyMaterial({
  color: 0xffffff,
  roughness: 0.55,
  metalness: 0.08,
  rimStrength: 0.12,
  vertexColors: true,
});

function vBox(
  w: number, h: number, d: number,
  x: number, y: number, z: number,
  hex: number,
  ry = 0,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  const c = new THREE.Color(hex);
  const count = g.attributes.position.count;
  const cols = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.deleteAttribute('uv');
  return g;
}

function vCyl(
  rTop: number, rBot: number, h: number, seg: number,
  x: number, y: number, z: number,
  hex: number,
  rx = 0,
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg).toNonIndexed();
  if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  const c = new THREE.Color(hex);
  const count = g.attributes.position.count;
  const cols = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.deleteAttribute('uv');
  return g;
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  return merged ?? parts[0];
}

const GLASS = 0x24333f;
const TIRE = 0x1c1f24;
const CHROME = 0xb9c4cf;
const HEADLIGHT = 0xffe9a8;
const TAILLIGHT = 0xd83b2d;

function wheelParts(wheelR: number, wheelW: number, xs: number[], zs: number[]): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  for (const x of xs) {
    for (const z of zs) {
      parts.push(vBox(wheelW, wheelR * 2, wheelR * 2, x, wheelR, z, TIRE));
      parts.push(vBox(wheelW + 0.04, wheelR * 0.9, wheelR * 0.9, x, wheelR, z, CHROME));
    }
  }
  return parts;
}

function lightParts(halfW: number, y: number, frontZ: number, backZ: number): THREE.BufferGeometry[] {
  return [
    vBox(0.36, 0.16, 0.08, -halfW, y, frontZ, HEADLIGHT),
    vBox(0.36, 0.16, 0.08, halfW, y, frontZ, HEADLIGHT),
    vBox(0.36, 0.16, 0.08, -halfW, y, backZ, TAILLIGHT),
    vBox(0.36, 0.16, 0.08, halfW, y, backZ, TAILLIGHT),
  ];
}

function buildSedanGeo(withSign: boolean): THREE.BufferGeometry {
  const parts = [
    vBox(1.8, 0.55, 4.4, 0, 0.58, 0, 0xffffff), // body (instanceColor tint)
    vBox(1.84, 0.22, 0.25, 0, 0.42, 2.2, CHROME),
    vBox(1.84, 0.22, 0.25, 0, 0.42, -2.2, CHROME),
    vBox(1.6, 0.52, 2.2, 0, 1.08, -0.25, GLASS), // glasshouse
    vBox(1.64, 0.1, 2.3, 0, 1.38, -0.25, 0xffffff), // roof (tinted)
    ...wheelParts(0.31, 0.3, [-0.82, 0.82], [1.45, -1.45]),
    ...lightParts(0.55, 0.66, 2.21, -2.21),
  ];
  if (withSign) {
    parts.push(vBox(0.72, 0.3, 0.42, 0, 1.58, -0.25, 0xf7c948)); // taxi sign
    parts.push(vBox(0.5, 0.12, 0.3, 0, 1.58, -0.25, 0x2b2f36));
  }
  return mergeParts(parts);
}

function buildPickupGeo(): THREE.BufferGeometry {
  const parts = [
    vBox(1.85, 0.62, 4.6, 0, 0.62, 0, 0xffffff),
    vBox(1.7, 0.66, 1.8, 0, 1.22, 0.95, GLASS), // cab glass
    vBox(1.74, 0.1, 1.9, 0, 1.6, 0.95, 0xffffff), // cab roof
    vBox(0.14, 0.52, 2.3, -0.86, 1.12, -1.15, 0xffffff), // bed walls
    vBox(0.14, 0.52, 2.3, 0.86, 1.12, -1.15, 0xffffff),
    vBox(1.85, 0.52, 0.14, 0, 1.12, -2.28, 0xffffff), // tailgate
    vBox(1.2, 0.72, 1.3, 0, 1.22, -1.35, 0xa9743f), // cargo crate
    vBox(0.9, 0.5, 0.9, 0.1, 1.1, -0.55, 0x8a5a33), // spare crate
    ...wheelParts(0.37, 0.34, [-0.85, 0.85], [1.55, -1.55]),
    ...lightParts(0.58, 0.7, 2.31, -2.36),
  ];
  return mergeParts(parts);
}

function buildTruckGeo(): THREE.BufferGeometry {
  const parts = [
    vBox(1.9, 1.5, 1.7, 0, 1.2, 2.35, 0xffffff), // cab
    vBox(1.94, 0.62, 0.1, 0, 1.62, 3.22, GLASS), // windshield
    vBox(2.1, 2.1, 4.6, 0, 1.55, -1.15, 0xffffff), // cargo box (tinted)
    vBox(2.14, 0.18, 4.64, 0, 2.68, -1.15, CHROME), // cargo roof rail
    vBox(1.9, 0.3, 7.2, 0, 0.45, 0, 0x2b2f36), // chassis
    ...wheelParts(0.42, 0.36, [-0.88, 0.88], [2.3, -1.6, -2.7]),
    ...lightParts(0.62, 0.85, 3.21, -3.46),
  ];
  return mergeParts(parts);
}

function buildBusGeo(): THREE.BufferGeometry {
  const parts = [
    vBox(2.2, 2.3, 7.6, 0, 1.5, 0, 0xffffff), // body (tinted)
    vBox(2.26, 0.85, 7.2, 0, 1.95, 0, GLASS), // window band
    vBox(2.24, 0.3, 7.64, 0, 0.62, 0, CHROME), // skirt stripe
    vBox(1.2, 0.4, 0.1, 0, 2.45, 3.82, HEADLIGHT), // route sign
    ...wheelParts(0.45, 0.38, [-0.98, 0.98], [2.4, -2.4]),
    ...lightParts(0.7, 0.95, 3.81, -3.81),
  ];
  return mergeParts(parts);
}

function buildLocoGeo(): THREE.BufferGeometry {
  const parts = [
    vCyl(0.95, 0.95, 5.6, 10, 0, 1.85, 1.4, 0xffffff, Math.PI / 2), // boiler (tinted)
    vBox(2.6, 2.6, 2.4, 0, 1.9, -2.2, 0xffffff), // cab
    vBox(2.7, 0.3, 2.6, 0, 3.35, -2.2, 0x2b2f36), // cab roof
    vBox(2.64, 0.8, 0.12, 0, 2.5, -0.98, GLASS), // cab window
    vCyl(0.42, 0.62, 1.7, 8, 0, 3.3, 3.6, 0x2b2f36), // chimney
    vCyl(0.55, 0.55, 0.8, 8, 0, 2.95, 1.6, 0xc79a3b), // steam dome
    vBox(2.4, 0.5, 9.2, 0, 0.55, 0, 0x2b2f36), // frame
    vBox(2.5, 0.7, 0.5, 0, 1.1, 4.45, 0xd83b2d), // cowcatcher beam
    ...wheelParts(0.62, 0.3, [-1.05, 1.05], [2.8, 0.6, -2.2]),
  ];
  return mergeParts(parts);
}

function buildBoxcarGeo(): THREE.BufferGeometry {
  const parts = [
    vBox(2.7, 2.5, 9.4, 0, 1.95, 0, 0xffffff), // body (tinted)
    vBox(2.8, 0.25, 9.5, 0, 3.3, 0, 0x2b2f36), // roof
    vBox(2.76, 1.6, 2.2, 0, 1.9, 0, 0x000000), // door shade (tinted dark)
    vBox(2.4, 0.5, 9.2, 0, 0.55, 0, 0x2b2f36),
    ...wheelParts(0.55, 0.3, [-1.05, 1.05], [3.2, -3.2]),
  ];
  return mergeParts(parts);
}

function buildTankerGeo(): THREE.BufferGeometry {
  const parts = [
    vCyl(1.25, 1.25, 8.6, 12, 0, 1.95, 0, 0xffffff, Math.PI / 2), // tank (tinted)
    vCyl(0.5, 0.5, 0.7, 8, 0, 3.35, 0, 0x2b2f36), // filler dome
    vBox(1.6, 0.8, 0.5, 0, 0.75, 3.4, 0x2b2f36), // saddles
    vBox(1.6, 0.8, 0.5, 0, 0.75, -3.4, 0x2b2f36),
    vBox(2.4, 0.5, 9.2, 0, 0.55, 0, 0x2b2f36),
    ...wheelParts(0.55, 0.3, [-1.05, 1.05], [3.2, -3.2]),
  ];
  return mergeParts(parts);
}

function buildShipHullGeo(): THREE.BufferGeometry {
  const parts = [
    vBox(11, 5, 30, 0, 2.2, -2, 0xffffff), // hull (tinted)
    vBox(8.5, 4.6, 9, 0, 2.0, 16.5, 0xffffff, Math.PI / 4), // bow wedge
    vBox(11.4, 1.1, 30.4, 0, 4.6, -2, 0x2b2f36), // deck stripe
    vBox(9, 1.2, 8, 0, 5.2, 8, 0x8a5a33), // foredeck cargo hatch
  ];
  return mergeParts(parts);
}

function buildShipSuperGeo(): THREE.BufferGeometry {
  const parts = [
    vBox(8, 3.2, 10, 0, 6.6, -4, 0xf7f5ef), // bridge block
    vBox(8.2, 1.0, 10.2, 0, 8.6, -4, GLASS), // bridge windows
    vCyl(1.5, 1.7, 5.5, 8, 0, 9.5, -9.5, 0xd83b2d), // funnel
    vCyl(1.55, 1.55, 1.2, 8, 0, 11.6, -9.5, 0x2b2f36), // funnel cap
    vBox(0.35, 7, 0.35, 0, 8.5, 6, 0x6b4a2f), // mast
    vBox(3.4, 0.3, 0.3, 0, 11.4, 6, 0x6b4a2f), // mast yard
    vBox(2.2, 1.6, 2.2, -2.6, 5.6, -13, 0xa9743f), // deck crates
    vBox(2.2, 1.6, 2.2, 2.6, 5.6, -13, 0x8a5a33),
    vBox(1.8, 1.3, 1.8, 0, 5.4, -16, 0xa9743f),
  ];
  return mergeParts(parts);
}

function buildPedestrianGeo(): THREE.BufferGeometry {
  const parts = [
    vBox(0.34, 0.62, 0.24, 0, 0.31, 0, 0xffffff), // legs (tinted)
    vBox(0.52, 0.66, 0.3, 0, 0.95, 0, 0xffffff), // torso (tinted)
    vBox(0.34, 0.34, 0.34, 0, 1.48, 0, 0xe8b88a), // head
    vBox(0.4, 0.12, 0.4, 0, 1.7, 0, 0xffffff), // hat (tinted)
  ];
  return mergeParts(parts);
}

export interface LivingPropsRuntime {
  update: (dt: number, nightFactor?: number) => void;
  setQuality: (quality: QualityPreset) => void;
}

interface ShipState {
  index: number;
  centerX: number;
  centerZ: number;
  rx: number;
  rz: number;
  angle: number;
  speed: number;
}

interface RoadVehicleState {
  route: BuiltRoute;
  dist: number;
  dir: 1 | -1;
  speedMs: number;
  lane: number; // right-hand lane offset (m)
  offroad: boolean;
  yaw: number;
  type: number; // index into vehicle IMs
  slot: number; // instance slot within its type IM
}

interface PatrolBoatState {
  centerX: number;
  centerZ: number;
  rx: number;
  rz: number;
  angle: number;
  speed: number;
}

interface FallingBasketState {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Vector3;
  angVel: THREE.Vector3;
  grounded: boolean;
  splashTriggered: boolean;
}

/**
 * Builds a single hollow open-top wicker hot-air balloon basket with top rim lip
 * and 4 corner suspension struts up to an overhead burner frame (~90 tris, 1 draw call).
 */
function createWickerBasketGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const pushBox = (w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, rz = 0) => {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    if (g.attributes.uv) g.deleteAttribute('uv');
    if (rx !== 0) g.rotateX(rx);
    if (rz !== 0) g.rotateZ(rz);
    g.translate(x, y, z);
    parts.push(g);
  };

  // Floor plate (4.2 x 4.2)
  pushBox(4.2, 0.45, 4.2, 0, -2.0, 0);
  // 4 separate slightly flared hollow walls (4.4 m tall)
  const wallH = 4.2;
  const wallT = 0.45;
  pushBox(4.8, wallH, wallT, 0, 0.1, 2.25, 0.12, 0);
  pushBox(4.8, wallH, wallT, 0, 0.1, -2.25, -0.12, 0);
  pushBox(wallT, wallH, 4.8, 2.25, 0.1, 0, 0, -0.12);
  pushBox(wallT, wallH, 4.8, -2.25, 0.1, 0, 0, 0.12);
  // Thick woven top rim lip (open center ~4.1 m!)
  pushBox(5.5, 0.55, 0.65, 0, 2.35, 2.42);
  pushBox(5.5, 0.55, 0.65, 0, 2.35, -2.42);
  pushBox(0.65, 0.55, 4.2, 2.42, 2.35, 0);
  pushBox(0.65, 0.55, 4.2, -2.42, 2.35, 0);
  // 4 corner suspension struts rising to overhead burner frame
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      pushBox(0.24, 5.0, 0.24, sx * 1.85, 4.85, sz * 1.85, -sz * 0.22, sx * 0.22);
    }
  }
  // Overhead burner frame ring
  pushBox(2.6, 0.35, 0.35, 0, 7.1, 1.15);
  pushBox(2.6, 0.35, 0.35, 0, 7.1, -1.15);
  pushBox(0.35, 0.35, 2.0, 1.15, 7.1, 0);
  pushBox(0.35, 0.35, 2.0, -1.15, 7.1, 0);

  return mergeGeometries(parts, false) ?? new THREE.BoxGeometry(4.4, 3.6, 4.4);
}

interface BalloonState {
  id: string;
  index: number;
  colorHex: number;
  baseX: number;
  baseY: number;
  baseZ: number;
  rotY: number;
  phase: number;
  alive: boolean;
  respawnTimer: number;
  fallingBasket: FallingBasketState;
}

export function buildLivingProps(
  scene: THREE.Scene,
  colliders: ColliderWorld,
  onBalloonPop: (worldPos: { x: number; y: number; z: number }, colorHex: number) => void,
  onWaterSplash?: (x: number, z: number) => void,
): LivingPropsRuntime {
  const rawGroup = new THREE.Group();

  const isClearZone = (x: number, z: number): boolean => {
    // 4 airfields (runway + apron footprints)
    if (Math.abs(x) < 250 && z > 2050 && z < 3650) return false; // Allied Alpha
    if (Math.abs(x + 2650) < 230 && z > 950 && z < 2300) return false; // Allied Bravo
    if (Math.abs(x) < 250 && z < -2200 && z > -3750) return false; // Enemy Alpha
    if (Math.abs(x - 2550) < 230 && z < -1300 && z > -2650) return false; // Enemy Bravo
    // Downtown skyline core + industrial district + refinery
    if (Math.abs(x + 40) < 700 && Math.abs(z + 160) < 640) return false;
    if (Math.abs(x - 140) < 460 && Math.abs(z + 110) < 460) return false;
    if (Math.abs(x - 440) < 220 && Math.abs(z - 140) < 220) return false;
    // Harbor metropolis, Northern citadel, suburbs & villages
    if (Math.abs(x + 1050) < 480 && Math.abs(z + 220) < 440) return false;
    if (Math.abs(x + 710) < 340 && Math.abs(z + 1850) < 395) return false;
    if (Math.hypot(x + 180, z - 1180) < 330) return false; // South Hamlet suburb
    if (Math.hypot(x + 1820, z - 720) < 200) return false; // West Valley village
    if (Math.hypot(x - WORLD_LANDMARKS.nwVillage.x, z - WORLD_LANDMARKS.nwVillage.z) < 200) return false;
    if (Math.hypot(x - WORLD_LANDMARKS.eastBayVillage.x, z - WORLD_LANDMARKS.eastBayVillage.z) < 200) return false;
    if (Math.hypot(x + 1520, z + 260) < 210 || Math.hypot(x - 740, z - 320) < 210 || Math.hypot(x + 710, z + 2340) < 210 || Math.hypot(x + 1680, z - 620) < 200) return false;
    if (Math.hypot(x - 1120, z - 260) < 210) return false; // Crossroads village
    if (Math.hypot(x - 1020, z - 1780) < 160) return false; // Alpine chalets
    if (Math.hypot(x + 2300, z - 1500) < 260) return false; // Windmill ridge
    // Landmarks
    if (Math.hypot(x - 3180, z + 1720) < 140) return false;
    if (Math.hypot(x - 1480, z - 2380) < 110) return false;
    if (Math.hypot(x - 920, z - 2860) < 100) return false;
    if (Math.hypot(x - 1650, z + 180) < 230) return false; // Canyon viaduct
    if (Math.abs(x - 1650) < 210 && z > 260 && z < 820) return false; // Dam + reservoir
    if (Math.hypot(x + 240, z + 1080) < 210 || Math.hypot(x - 460, z + 1080) < 210 || Math.hypot(x + 1120, z + 1080) < 210) return false;
    if (Math.hypot(x + 520, z - 1480) < 160 || Math.hypot(x - 460, z + 1620) < 160) return false; // ground spawns
    if (computeTankRoadMask(x, z) > 0.18) return false;
    if (isNearRailway(x, z, 22)) return false;
    return true;
  };

  const hash = (n: number): number => {
    const s = Math.sin(n * 127.1 + 31.7) * 43758.5453;
    return s - Math.floor(s);
  };

  const dummy = new THREE.Object3D();
  const c = new THREE.Color();

  // 1a. Dense Cohesive Forest Groves (open-ended cylinder trunks, lush overlapping canopies!)
  const maxBroadleaf = 5800;
  const trunkGeo = new THREE.CylinderGeometry(0.95, 1.45, 5.2, 5, 1, true);
  const crownGeo = new THREE.IcosahedronGeometry(4.8, 0);
  const trunkMat = createToyMaterial({ color: 0x734a2d, roughness: 0.8 });
  const crownMat = createToyMaterial({ color: 0xffffff, roughness: 0.68 });

  const blTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, maxBroadleaf);
  const blCrowns = new THREE.InstancedMesh(crownGeo, crownMat, maxBroadleaf);
  blTrunks.castShadow = false;
  blCrowns.castShadow = false;
  blCrowns.receiveShadow = true;

  const leafPalette = [0x389e47, 0x4db848, 0x2f8543, 0x67bf45, 0x8cc63f];
  let blIdx = 0;
  // Reserve ~350 broadleaf slots for countryside agricultural hedgerows along field lines (0 extra draw calls)
  for (let i = 0; i < 18000 && blIdx < maxBroadleaf - 350; i++) {
    const rx = (hash(i * 3.7 + 1) - 0.5) * 8800;
    const rz = (hash(i * 5.3 + 2) - 0.5) * 10400;
    if (!isClearZone(rx, rz)) continue;
    const fDens = getForestDensity(rx, rz);
    if (fDens < 0.24) continue;
    const ty = getVisualTerrainHeight(rx, rz);
    if (ty < 4.5 || ty > 76) continue;

    // Plant tight 4-6 tree overlapping groves for lush forest canopy
    const clusterN = 3 + (i % 4);
    for (let k = 0; k < clusterN && blIdx < maxBroadleaf - 350; k++) {
      const cx = rx + (k === 0 ? 0 : (hash(i * 11.3 + k * 7) - 0.5) * 19);
      const cz = rz + (k === 0 ? 0 : (hash(i * 13.7 + k * 9) - 0.5) * 19);
      if (isNearRailway(cx, cz, 20)) continue;
      const cty = k === 0 ? ty : getVisualTerrainHeight(cx, cz);
      if (cty < 4.5 || cty > 78) continue;
      const sc = 1.0 + hash(i * 7.1 + k) * 0.95;

      dummy.position.set(cx, cty + 2.3 * sc, cz);
      dummy.rotation.set(0, hash(i * 4.2 + k) * Math.PI * 2, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      blTrunks.setMatrixAt(blIdx, dummy.matrix);

      dummy.position.set(cx, cty + 6.8 * sc, cz);
      dummy.scale.set(sc * 1.2, sc * 1.25, sc * 1.2);
      dummy.updateMatrix();
      blCrowns.setMatrixAt(blIdx, dummy.matrix);
      blCrowns.setColorAt(blIdx, c.setHex(leafPalette[blIdx % leafPalette.length]));
      blIdx++;
    }
  }
  // Countryside hedgerows framing SW and SE agricultural plots (folded into same blTrunks/blCrowns InstancedMesh!)
  const hedgerowLines: Array<[number, number, number, number, number]> = [
    [-2100, 950, -1350, 950, 22],
    [-1950, 1450, -1100, 1450, 24],
    [-1800, 1850, -1050, 1850, 20],
    [1150, 750, 2050, 750, 24],
    [1150, 1250, 2100, 1250, 24],
  ];
  for (const [ax, az, bx, bz, steps] of hedgerowLines) {
    for (let s = 0; s < steps && blIdx < maxBroadleaf; s++) {
      const u = s / Math.max(1, steps - 1);
      const hx = ax + (bx - ax) * u + (hash(blIdx * 3.1) - 0.5) * 8;
      const hz = az + (bz - az) * u + (hash(blIdx * 4.7) - 0.5) * 8;
      if (!isClearZone(hx, hz)) continue;
      const hy = getVisualTerrainHeight(hx, hz);
      if (hy < 4.5 || hy > 65) continue;
      const sc = 0.8 + hash(blIdx * 2.9) * 0.5;
      dummy.position.set(hx, hy + 1.8 * sc, hz);
      dummy.rotation.set(0, hash(blIdx * 6.3) * Math.PI * 2, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      blTrunks.setMatrixAt(blIdx, dummy.matrix);
      dummy.position.set(hx, hy + 5.2 * sc, hz);
      dummy.scale.set(sc * 1.15, sc * 1.2, sc * 1.15);
      dummy.updateMatrix();
      blCrowns.setMatrixAt(blIdx, dummy.matrix);
      blCrowns.setColorAt(blIdx, c.setHex(leafPalette[blIdx % leafPalette.length]));
      blIdx++;
    }
  }
  blTrunks.count = blIdx;
  blCrowns.count = blIdx;
  blTrunks.instanceMatrix.needsUpdate = true;
  blCrowns.instanceMatrix.needsUpdate = true;
  if (blCrowns.instanceColor) blCrowns.instanceColor.needsUpdate = true;
  rawGroup.add(blTrunks, blCrowns);

  // 1b. Merged 2-tier Alpine Conifers in Highland Taiga & Forest Belts
  const maxPines = 3400;
  const pLowG = new THREE.ConeGeometry(4.0, 7.6, 5, 1, true).toNonIndexed();
  const pTopG = new THREE.ConeGeometry(2.8, 6.0, 5, 1, true).toNonIndexed();
  pTopG.translate(0, 3.8, 0);
  const pineMergedGeo = mergeGeometries([pLowG, pTopG], false) ?? pLowG;
  pLowG.dispose();
  pTopG.dispose();
  const pineMat = createToyMaterial({ color: 0xffffff, roughness: 0.72 });
  const pineTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, maxPines);
  const pineFoliage = new THREE.InstancedMesh(pineMergedGeo, pineMat, maxPines);
  pineFoliage.castShadow = false;
  pineFoliage.receiveShadow = true;
  const pinePalette = [0x246b3b, 0x2d7c46, 0x1e5c34, 0x35874c];

  let pineIdx = 0;
  for (let i = 0; i < 14000 && pineIdx < maxPines; i++) {
    const rx = (hash(i * 9.1 + 11) - 0.5) * 8800;
    const rz = (hash(i * 11.7 + 13) - 0.5) * 10400;
    if (!isClearZone(rx, rz)) continue;
    const ty = getVisualTerrainHeight(rx, rz);
    const inAlpineTaiga = ty >= 32 && ty <= 144;
    const inForestBelt = ty >= 10 && ty <= 144 && getForestDensity(rx, rz) >= 0.34;
    if (!inAlpineTaiga && !inForestBelt) continue;

    const clumps = 2 + (i % 3);
    for (let k = 0; k < clumps && pineIdx < maxPines; k++) {
      const cx = rx + (k === 0 ? 0 : (hash(i * 15.1 + k * 5) - 0.5) * 17);
      const cz = rz + (k === 0 ? 0 : (hash(i * 17.3 + k * 7) - 0.5) * 17);
      const cty = k === 0 ? ty : getVisualTerrainHeight(cx, cz);
      if (cty < 8 || cty > 144) continue;
      const sc = 1.1 + hash(i * 13.3 + k) * 1.0;
      dummy.position.set(cx, cty + 2.2 * sc, cz);
      dummy.rotation.set(0, hash(i * 2.7 + k) * Math.PI * 2, 0);
      dummy.scale.set(sc * 0.9, sc, sc * 0.9);
      dummy.updateMatrix();
      pineTrunks.setMatrixAt(pineIdx, dummy.matrix);

      dummy.position.set(cx, cty + 6.4 * sc, cz);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      pineFoliage.setMatrixAt(pineIdx, dummy.matrix);

      const pCol = c.setHex(pinePalette[pineIdx % pinePalette.length]);
      pineFoliage.setColorAt(pineIdx, pCol);
      pineIdx++;
    }
  }
  pineTrunks.count = pineIdx;
  pineFoliage.count = pineIdx;
  pineTrunks.instanceMatrix.needsUpdate = true;
  pineFoliage.instanceMatrix.needsUpdate = true;
  if (pineFoliage.instanceColor) pineFoliage.instanceColor.needsUpdate = true;
  rawGroup.add(pineTrunks, pineFoliage);

  // 1c. Coastal Palms (420 cohesive shore clusters)
  const maxPalms = 420;
  const palmTrunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.45, 0.7, 7.2, 5, 1, true), trunkMat, maxPalms);
  const palmCrowns = new THREE.InstancedMesh(new THREE.ConeGeometry(3.5, 2.4, 5, 1, true), createToyMaterial({ color: 0x4bc250 }), maxPalms);
  let palmIdx = 0;
  for (let i = 0; i < 6500 && palmIdx < maxPalms; i++) {
    const rx = (hash(i * 31.7 + 17) - 0.5) * 9600;
    const rz = (hash(i * 37.3 + 19) - 0.5) * 10400;
    if (!isClearZone(rx, rz)) continue;
    if (Math.hypot(rx - 3180, rz + 1720) < 280) continue; // Keep rocky lighthouse cliffs bare!
    const ty = getVisualTerrainHeight(rx, rz);
    if (ty < 0.7 || ty > 4.6) continue;

    const sc = 0.88 + hash(i * 4.7) * 0.6;
    dummy.position.set(rx, ty + 3.4 * sc, rz);
    dummy.rotation.set(0.08 * Math.sin(i), hash(i * 3.1) * Math.PI * 2, 0.08 * Math.cos(i));
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    palmTrunks.setMatrixAt(palmIdx, dummy.matrix);

    dummy.position.set(rx, ty + 7.2 * sc, rz);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    palmCrowns.setMatrixAt(palmIdx, dummy.matrix);
    palmIdx++;
  }
  palmTrunks.count = palmIdx;
  palmCrowns.count = palmIdx;
  palmTrunks.instanceMatrix.needsUpdate = true;
  palmCrowns.instanceMatrix.needsUpdate = true;
  rawGroup.add(palmTrunks, palmCrowns);

  // 1c-bis. 360 Mossy Hillside & Coastal Boulders / Rock Outcrops (1 InstancedMesh = 1 draw call!)
  const maxBoulders = 360;
  const boulders = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(3.2, 0),
    createToyMaterial({ color: 0x7c7469, roughness: 0.9 }),
    maxBoulders,
  );
  boulders.receiveShadow = true;
  let bldIdx = 0;
  for (let i = 0; i < 4500 && bldIdx < maxBoulders; i++) {
    const rx = (hash(i * 21.3 + 5) - 0.5) * 8600;
    const rz = (hash(i * 27.9 + 9) - 0.5) * 9800;
    if (!isClearZone(rx, rz)) continue;
    const by = getVisualTerrainHeight(rx, rz);
    if (by < 1.2 || by > 155) continue;
    // Concentrate boulders near hillsides, shorelines & riverbanks
    if (by > 5 && by < 22 && hash(i * 41.1) > 0.28) continue;
    const sx = 0.7 + hash(i * 5.1) * 1.4;
    const sy = 0.45 + hash(i * 7.3) * 0.75;
    const sz = 0.7 + hash(i * 9.7) * 1.3;
    dummy.position.set(rx, by + sy * 0.4, rz);
    dummy.rotation.set(hash(i * 1.3) * 1.2, hash(i * 2.9) * Math.PI * 2, hash(i * 3.7) * 1.2);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    boulders.setMatrixAt(bldIdx++, dummy.matrix);
  }
  boulders.count = bldIdx;
  boulders.instanceMatrix.needsUpdate = true;
  rawGroup.add(boulders);

  // 1d. 12 Agricultural Farmsteads strictly inside SW Agricultural Valley & NE Farm Basin
  const farmWinMat = createToyMaterial({
    color: 0xffe49e,
    emissive: 0xffb347,
    emissiveIntensity: 0.05,
    roughness: 0.25,
    unique: true,
  });
  const barnSpots: Array<[number, number, number]> = [
    // SW agricultural valley (x -2400..-700, z 700..2100)
    [-1500, 1000, 0.25],
    [-1900, 1200, -0.4],
    [-1200, 1500, 0.9],
    [-1700, 1800, -0.2],
    [-2100, 900, 0.45],
    [-1000, 1900, 0.55],
    [-1600, 2050, -0.7],
    [-2200, 1700, 0.3],
    // NE farm basin (x 800..2100, z -2900..-1900)
    [1100, -2200, 1.1],
    [1500, -2500, -0.5],
    [1900, -2100, 0.75],
    [1300, -2700, -0.35],
    // SE farmland (x 900..2300, z 500..1500)
    [1200, 800, 0.6],
    [1700, 1100, -0.9],
    [2100, 700, 0.15],
    [1500, 1400, 1.3],
    // NW farmland & coastal plains
    [-1250, -2550, 0.4],
    [-850, -2950, -0.8],
    [-1500, -2800, 1.0],
    // Southern plains behind Allied Alpha
    [-1250, 2650, -0.35],
    [-850, 3050, 0.55],
    [-1550, 2900, 1.2],
    // Far West & East outskirts
    [-2800, 250, 0.2],
    [2500, 450, -0.5],
  ];
  const barnColors = [0xd94436, 0xe07e2c, 0xc93b32, 0xd46a2e];
  const barnRoofColors = [0x3d4854, 0x4b5866, 0x2f5a44, 0x4a4e5c];
  const cottageColors = [0xf5e5c0, 0xf2c6b6, 0xcbe3ef, 0xd8ecc4];

  barnSpots.forEach(([fx, fz, rotY], idx) => {
    const fy = getVisualTerrainHeight(fx, fz);
    if (fy < 4) return;
    const barn = buildToyBarn(18, 12, 24, barnColors[idx % barnColors.length], barnRoofColors[idx % barnRoofColors.length], farmWinMat);
    barn.position.set(fx, fy, fz);
    barn.rotation.y = rotY;
    rawGroup.add(barn);
    colliders.addBox({
      id: `farm_barn_${idx}`,
      minX: fx - 12.5,
      maxX: fx + 12.5,
      minY: fy - 2,
      maxY: fy + 21,
      minZ: fz - 13.5,
      maxZ: fz + 13.5,
      kind: 'building',
    });

    const sx = fx + Math.cos(rotY) * 16;
    const sz = fz - Math.sin(rotY) * 16;
    const sy = getVisualTerrainHeight(sx, sz);
    const silo = buildToySilo(4.3, 21);
    silo.position.set(sx, sy, sz);
    rawGroup.add(silo);
    colliders.addCylinder(`farm_silo_${idx}`, sx, sz, 4.3, sy - 2, sy + 22, 'building');

    const cx = fx - Math.cos(rotY) * 21;
    const cz = fz + Math.sin(rotY) * 17;
    const cy = getVisualTerrainHeight(cx, cz);
    if (cy > 3.5) {
      const cottage = buildToyHouse(11.5, 10.0, 12.5, cottageColors[idx % cottageColors.length], 0xc84638, farmWinMat, false, true);
      cottage.position.set(cx, cy, cz);
      cottage.rotation.y = rotY + 0.35;
      rawGroup.add(cottage);
      colliders.addBox({
        id: `farm_cottage_${idx}`,
        minX: cx - 6.8,
        maxX: cx + 6.8,
        minY: cy - 2,
        maxY: cy + 16,
        minZ: cz - 6.8,
        maxZ: cz + 6.8,
        kind: 'building',
      });
    }
  });

  // Hay Bales & Fences in Agricultural Valleys (6-sided hay bales save ~1,500 tris)
  const maxBales = 240;
  const baleGeo = new THREE.CylinderGeometry(2.0, 2.0, 2.7, 6);
  baleGeo.rotateZ(Math.PI / 2);
  const bales = new THREE.InstancedMesh(baleGeo, createToyMaterial({ color: 0xe6c14c, roughness: 0.78 }), maxBales);
  bales.receiveShadow = true;
  let baleIdx = 0;
  for (let i = 0; i < 800 && baleIdx < maxBales; i++) {
    const [bx0, bz0] = barnSpots[i % barnSpots.length];
    const ang = hash(i * 6.3 + 2) * Math.PI * 2;
    const rad = 28 + hash(i * 4.9 + 7) * 155;
    const rx = bx0 + Math.cos(ang) * rad;
    const rz = bz0 + Math.sin(ang) * rad;
    if (!isClearZone(rx, rz)) continue;
    const by = getVisualTerrainHeight(rx, rz);
    if (by < 4.5 || by > 58) continue;
    const sc = 0.85 + hash(i * 2.2) * 0.4;
    dummy.position.set(rx, by + 1.75 * sc, rz);
    dummy.rotation.set(0, hash(i * 8.1) * Math.PI, 0);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    bales.setMatrixAt(baleIdx++, dummy.matrix);
  }
  bales.count = baleIdx;
  bales.instanceMatrix.needsUpdate = true;
  rawGroup.add(bales);

  const maxFences = 220;
  const fences = new THREE.InstancedMesh(createFenceSegmentGeometry(), createToyMaterial({ color: 0x99683c, roughness: 0.82 }), maxFences);
  fences.receiveShadow = true;
  let fenceIdx = 0;
  for (let b = 0; b < barnSpots.length && fenceIdx < maxFences; b++) {
    const [bx0, bz0] = barnSpots[b];
    for (let s = 0; s < 10 && fenceIdx < maxFences; s++) {
      const rx = bx0 - 58 + s * 13;
      const rz = bz0 + 44;
      const fy = getVisualTerrainHeight(rx, rz);
      if (fy < 4) continue;
      dummy.position.set(rx, fy - 0.15, rz);
      dummy.rotation.set(0, 0.08, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      fences.setMatrixAt(fenceIdx++, dummy.matrix);
    }
  }
  fences.count = fenceIdx;
  fences.instanceMatrix.needsUpdate = true;
  rawGroup.add(fences);

  // Scenic Railway Loop routed cleanly around downtown core and crossing the Strait strictly via bridges
  const railCurve = createRailCurve();
  const railTrackHeight = (px: number, pz: number): number => {
    // Bridge deck height with SMOOTH ramp blends on both approaches. The old
    // hard switch at |z+1080|=185 made the ballast ribbon float at deck
    // height over open water past the ramp feet (railway leaving the
    // bridge, seen in survey tiles) and step abruptly at the boundary.
    const deckY = Math.abs(px - 460) < 60 ? 22.15 : 26.15;
    const dz = Math.abs(pz + 1080);
    const groundY = Math.max(0.4, getVisualTerrainHeight(px, pz));
    if (dz < 185) return deckY;
    if (dz > 265) return groundY;
    const t = (dz - 185) / 80;
    return deckY + (groundY - deckY) * (t * t * (3 - 2 * t));
  };

  // Continuous crushed-gravel railway ballast embankment + twin metallic steel rails along entire spline (only 2 draw calls!)
  const railSegs = 240;
  const bPos: number[] = [];
  const bIdx: number[] = [];
  const rPos: number[] = [];
  const rIdx: number[] = [];

  for (let i = 0; i <= railSegs; i++) {
    const u = (i % railSegs) / railSegs;
    const p = railCurve.getPointAt(u);
    const tan = railCurve.getTangentAt(u);
    const tLen = Math.hypot(tan.x, tan.z) || 1;
    const rx = -tan.z / tLen;
    const rz = tan.x / tLen;
    const dzRail = Math.abs(p.z + 1080);
    const gy = railTrackHeight(p.x, p.z);
    // Blend bridge-deck profile into the embankment profile across the ramp
    // zone (185..265 m) so crown/skirt never step at the seam, and sample
    // side ground so the gravel bed never dips below side slopes on hills.
    const bfRaw = Math.min(1, Math.max(0, (dzRail - 185) / 80));
    const bf = bfRaw * bfRaw * (3 - 2 * bfRaw);
    const sideY = Math.max(gy, getVisualTerrainHeight(p.x - rx * 2.5, p.z - rz * 2.5), getVisualTerrainHeight(p.x + rx * 2.5, p.z + rz * 2.5));
    const baseY = gy + (sideY - gy) * bf;
    const crownY = baseY + 0.08 + bf * 0.20;
    const skirtY = baseY - 0.02 - bf * 0.53;

    // Ballast 4-vertex trapezoid profile: outerL, topL, topR, outerR
    bPos.push(
      p.x - rx * 3.1, skirtY, p.z - rz * 3.1,
      p.x - rx * 2.0, crownY, p.z - rz * 2.0,
      p.x + rx * 2.0, crownY, p.z + rz * 2.0,
      p.x + rx * 3.1, skirtY, p.z + rz * 3.1,
    );

    // Twin metallic rails (gauge ~2.3 m centered at +/- 1.15 m): 2 rectangular prism profiles per segment = 8 verts
    const railBase = crownY + 0.02;
    const railTop = crownY + 0.30;
    for (const sideOffset of [-1.15, 1.15]) {
      const cx = p.x + rx * sideOffset;
      const cz = p.z + rz * sideOffset;
      const hw = 0.13;
      rPos.push(
        cx - rx * hw, railBase, cz - rz * hw,
        cx - rx * hw, railTop, cz - rz * hw,
        cx + rx * hw, railTop, cz + rz * hw,
        cx + rx * hw, railBase, cz + rz * hw,
      );
    }

    if (i < railSegs) {
      const bb0 = i * 4;
      const bb1 = (i + 1) * 4;
      for (let k = 0; k < 3; k++) {
        bIdx.push(bb0 + k, bb0 + k + 1, bb1 + k, bb0 + k + 1, bb1 + k + 1, bb1 + k);
      }

      for (let side = 0; side < 2; side++) {
        const rb0 = i * 8 + side * 4;
        const rb1 = (i + 1) * 8 + side * 4;
        for (let k = 0; k < 3; k++) {
          rIdx.push(rb0 + k, rb0 + k + 1, rb1 + k, rb0 + k + 1, rb1 + k + 1, rb1 + k);
        }
      }
    }
  }

  const ballastGeo = new THREE.BufferGeometry();
  ballastGeo.setAttribute('position', new THREE.Float32BufferAttribute(bPos, 3));
  ballastGeo.setIndex(bIdx);
  ballastGeo.computeVertexNormals();
  const ballastMesh = new THREE.Mesh(
    ballastGeo,
    createToyMaterial({ color: 0x67625a, roughness: 0.94, rimStrength: 0.02 }),
  );
  ballastMesh.receiveShadow = true;
  rawGroup.add(ballastMesh);

  const railsGeo = new THREE.BufferGeometry();
  railsGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
  railsGeo.setIndex(rIdx);
  railsGeo.computeVertexNormals();
  const railsMesh = new THREE.Mesh(
    railsGeo,
    createToyMaterial({ color: 0xc2ccd6, roughness: 0.26, metalness: 0.72 }),
  );
  rawGroup.add(railsMesh);

  // Dense creosote wooden sleepers sitting cleanly inside gravel bed beneath the steel rails
  const tiesCount = 460;
  const ties = new THREE.InstancedMesh(
    new THREE.BoxGeometry(3.8, 0.22, 0.85),
    createToyMaterial({ color: 0x4a311f, roughness: 0.88 }),
    tiesCount,
  );
  for (let i = 0; i < tiesCount; i++) {
    const p = railCurve.getPointAt(i / tiesCount);
    const tan = railCurve.getTangentAt(i / tiesCount);
    const dzRail = Math.abs(p.z + 1080);
    const gy = railTrackHeight(p.x, p.z);
    const bfRaw = Math.min(1, Math.max(0, (dzRail - 185) / 80));
    const bf = bfRaw * bfRaw * (3 - 2 * bfRaw);
    const tLen = Math.hypot(tan.x, tan.z) || 1;
    const rx = -tan.z / tLen;
    const rz = tan.x / tLen;
    const sideY = Math.max(gy, getVisualTerrainHeight(p.x - rx * 2.0, p.z - rz * 2.0), getVisualTerrainHeight(p.x + rx * 2.0, p.z + rz * 2.0));
    const baseY = gy + (sideY - gy) * bf;
    dummy.position.set(p.x, baseY + 0.04 + bf * 0.18, p.z);
    dummy.rotation.set(0, Math.atan2(tan.x, tan.z), 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    ties.setMatrixAt(i, dummy.matrix);
  }
  ties.instanceMatrix.needsUpdate = true;
  rawGroup.add(ties);

  // Dual Animated Trains: detailed loco + mixed consists (3 InstancedMeshes)
  const locoInst = new THREE.InstancedMesh(buildLocoGeo(), vehicleMat, 2);
  const boxcarInst = new THREE.InstancedMesh(buildBoxcarGeo(), vehicleMat, 6);
  const tankerInst = new THREE.InstancedMesh(buildTankerGeo(), vehicleMat, 4);
  for (const im of [locoInst, boxcarInst, tankerInst]) {
    im.castShadow = true;
    im.frustumCulled = false;
  }
  const locoColors = [0xd93829, 0x2b7de9];
  const freightColors = [0xe08d28, 0x35966a, 0xd9483b, 0x3f8ae2, 0xf2a922, 0x27ae60];
  locoInst.setColorAt(0, c.setHex(locoColors[0]));
  locoInst.setColorAt(1, c.setHex(locoColors[1]));
  for (let i = 0; i < 6; i++) boxcarInst.setColorAt(i, c.setHex(freightColors[i % freightColors.length]));
  for (let i = 0; i < 4; i++) tankerInst.setColorAt(i, c.setHex(0xd8dde3));
  for (const im of [locoInst, boxcarInst, tankerInst]) {
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
  }
  rawGroup.add(locoInst, boxcarInst, tankerInst);

  // 7 Animated Toy Ships cruising open water channels (3 InstancedMeshes:
  // tinted hulls + fixed-color superstructures + wakes)
  const ships: ShipState[] = [];
  const hullColors = [0xd93829, 0x2b7de9, 0x1ca898, 0xe59a24, 0xd9483b, 0x3f8ae2, 0x2ea87e];
  const shipRoutes = [
    { cx: 110, cz: -1080, rx: 900, rz: 45, ang: 0.0, spd: 0.024 },
    { cx: 1650, cz: -320, rx: 28, rz: 420, ang: 1.5, spd: 0.030 },
    { cx: 2600, cz: -900, rx: 300, rz: 600, ang: 2.2, spd: 0.025 },
    { cx: -3200, cz: 200, rx: 340, rz: 620, ang: 5.1, spd: 0.024 },
    { cx: 100, cz: 4200, rx: 1100, rz: 160, ang: 1.1, spd: 0.020 },
    { cx: -120, cz: -4600, rx: 1200, rz: 180, ang: 3.8, spd: 0.022 },
    { cx: -2450, cz: -1120, rx: 120, rz: 90, ang: 0.7, spd: 0.018 },
  ];
  const wakeMat = new THREE.MeshBasicMaterial({ color: 0xe6f8ff, transparent: true, opacity: 0.42 });
  const shipHullInst = new THREE.InstancedMesh(buildShipHullGeo(), vehicleMat, shipRoutes.length);
  const shipSuperInst = new THREE.InstancedMesh(buildShipSuperGeo(), vehicleMat, shipRoutes.length);
  const shipWakeInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(10, 30), wakeMat, shipRoutes.length);
  shipWakeInst.geometry.rotateX(-Math.PI / 2);
  for (const im of [shipHullInst, shipSuperInst, shipWakeInst]) im.frustumCulled = false;
  shipHullInst.castShadow = true;
  shipRoutes.forEach((rt, idx) => {
    shipHullInst.setColorAt(idx, c.setHex(hullColors[idx % hullColors.length]));
    ships.push({ index: idx, centerX: rt.cx, centerZ: rt.cz, rx: rt.rx, rz: rt.rz, angle: rt.ang, speed: rt.spd });
  });
  if (shipHullInst.instanceColor) shipHullInst.instanceColor.needsUpdate = true;
  rawGroup.add(shipHullInst, shipSuperInst, shipWakeInst);

  // 2b. 12 Animated Coastal Patrol & Fishing Boats (2 InstancedMeshes = 2 draw calls!)
  const boatRoutes: PatrolBoatState[] = [
    { centerX: -890, centerZ: -920, rx: 140, rz: 48, angle: 0.2, speed: 0.08 },
    { centerX: -540, centerZ: -1020, rx: 180, rz: 40, angle: 1.4, speed: 0.06 },
    { centerX: -1400, centerZ: -1080, rx: 240, rz: 55, angle: 2.8, speed: 0.05 },
    { centerX: 160, centerZ: -1120, rx: 210, rz: 45, angle: 4.1, speed: 0.07 },
    { centerX: 820, centerZ: -1050, rx: 280, rz: 60, angle: 0.9, speed: 0.05 },
    { centerX: 2950, centerZ: -1350, rx: 160, rz: 220, angle: 1.7, speed: 0.06 },
    { centerX: 2950, centerZ: -450, rx: 140, rz: 190, angle: 3.3, speed: 0.05 },
    { centerX: -2450, centerZ: -1120, rx: 165, rz: 135, angle: 2.1, speed: 0.07 },
    { centerX: -2800, centerZ: -1650, rx: 200, rz: 150, angle: 5.2, speed: 0.05 },
    { centerX: -1250, centerZ: -3500, rx: 320, rz: 110, angle: 0.5, speed: 0.04 },
    { centerX: 2900, centerZ: 1500, rx: 150, rz: 320, angle: 2.4, speed: 0.05 },
    { centerX: -2800, centerZ: 3100, rx: 260, rz: 140, angle: 4.5, speed: 0.05 },
  ];
  const pBoatGeo = (() => {
    const hG = new THREE.BoxGeometry(4.2, 2.2, 12.5).toNonIndexed();
    hG.translate(0, 1.1, 0);
    const cG = new THREE.BoxGeometry(3.0, 2.0, 4.6).toNonIndexed();
    cG.translate(0, 3.0, -1.2);
    if (hG.attributes.uv) hG.deleteAttribute('uv');
    if (cG.attributes.uv) cG.deleteAttribute('uv');
    return mergeGeometries([hG, cG], false) ?? hG;
  })();
  const patrolBoatsInst = new THREE.InstancedMesh(pBoatGeo, createToyMaterial({ color: 0xffffff }), boatRoutes.length);
  const patrolWakesInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(4.0, 11.0), wakeMat, boatRoutes.length);
  patrolWakesInst.geometry.rotateX(-Math.PI / 2);
  patrolBoatsInst.frustumCulled = false;
  patrolWakesInst.frustumCulled = false;
  const boatPalette = [0xf8f6f0, 0x3b9eff, 0xe86b3a, 0x2ea87e, 0xf4b41a];
  for (let i = 0; i < boatRoutes.length; i++) {
    patrolBoatsInst.setColorAt(i, c.setHex(boatPalette[i % boatPalette.length]));
  }
  if (patrolBoatsInst.instanceColor) patrolBoatsInst.instanceColor.needsUpdate = true;
  rawGroup.add(patrolBoatsInst, patrolWakesInst);

  // 3. Detailed traffic on the road GRAPH: sedans, taxis, pickups, box
  //    trucks and buses drive the exact graph centrelines (right-hand
  //    lane), plus off-road pickups roaming the farm valleys. One
  //    InstancedMesh per type, all sharing the vertex-color material.
  const offroadRoute = (wps: Array<[number, number]>, closed: boolean): BuiltRoute => {
    const curve = new THREE.CatmullRomCurve3(wps.map(([x, z]) => new THREE.Vector3(x, 0, z)), closed, 'catmullrom', closed ? 0 : 0.45);
    const len = curve.getLength();
    const n = Math.max(16, Math.ceil(len / 8));
    const points: Array<[number, number]> = [];
    const cumulative: number[] = [0];
    let prev: [number, number] | null = null;
    for (let i = 0; i <= n; i++) {
      const q = curve.getPointAt(i / n);
      const pt: [number, number] = [q.x, q.z];
      if (prev) cumulative.push(cumulative[cumulative.length - 1] + Math.hypot(pt[0] - prev[0], pt[1] - prev[1]));
      points.push(pt);
      prev = pt;
    }
    return { points, cumulative, length: cumulative[cumulative.length - 1], closed };
  };

  interface RouteSpec { route: BuiltRoute; offroad: boolean; lane: number }
  const ROAD_ROUTES: Record<string, RouteSpec> = {
    harborRing: { route: buildRoute(['harbor_ring'], true), offroad: false, lane: 2.4 },
    northRing: { route: buildRoute(['north_ring'], true), offroad: false, lane: 2.2 },
    northOuter: { route: buildRoute(['north_outer_ring'], true), offroad: false, lane: 2.0 },
    downtownLoop: { route: buildRoute(['dt_z160', 'dt_x420', 'dt_z-580', 'dt_x-460'], true), offroad: false, lane: 2.6 },
    hwy1: { route: buildRoute(['hwy1_alpha_downtown']), offroad: false, lane: 2.4 },
    hwy2: { route: buildRoute(['hwy2_motorpool_downtown']), offroad: false, lane: 2.4 },
    harborRun: { route: buildRoute(['hwy3_downtown_harbor', 'harbor_ave_ew']), offroad: false, lane: 2.4 },
    bridgeRun: { route: buildRoute(['hwy4_harbor_bridge_s']), offroad: false, lane: 2.4 },
    northRun: { route: buildRoute(['hwy6_north_depot', 'hwy6b_depot_alpha']), offroad: false, lane: 2.4 },
    eastRun: { route: buildRoute(['hwy11_bravo_depot']), offroad: false, lane: 2.4 },
    westRun: { route: buildRoute(['hwy12_bravo_harbor', 'hwy15_coastal']), offroad: false, lane: 2.4 },
    nwRun: { route: buildRoute(['hwy14_alpha_north']), offroad: false, lane: 2.2 },
    castleRun: { route: buildRoute(['hwy13_castle']), offroad: false, lane: 2.2 },
    canyonDirt: { route: buildRoute(['dirt_crossroads_canyon_w']), offroad: false, lane: 2.0 },
    damDirt: { route: buildRoute(['dirt_se_farms_dam']), offroad: false, lane: 2.0 },
    swFarm: { route: offroadRoute([[-520, 1480], [-1000, 1200], [-1500, 1100], [-1900, 1300], [-2270, 1468], [-2350, 1150], [-2250, 880], [-1820, 720], [-1400, 420]], false), offroad: true, lane: 0 },
    neFarm: { route: offroadRoute([[460, -1620], [900, -1900], [1400, -2150], [2000, -1800], [2550, -1400]], false), offroad: true, lane: 0 },
    coast: { route: offroadRoute([[-1050, -220], [-1750, -300], [-2550, -280], [-2650, 420]], false), offroad: true, lane: 0 },
  };

  const vehicleIMs = [
    new THREE.InstancedMesh(buildSedanGeo(false), vehicleMat, 30), // 0 sedan (+parked)
    new THREE.InstancedMesh(buildSedanGeo(true), vehicleMat, 5), // 1 taxi
    new THREE.InstancedMesh(buildPickupGeo(), vehicleMat, 14), // 2 pickup (road + off-road + parked)
    new THREE.InstancedMesh(buildTruckGeo(), vehicleMat, 7), // 3 box truck
    new THREE.InstancedMesh(buildBusGeo(), vehicleMat, 3), // 4 bus
  ];
  for (const im of vehicleIMs) {
    im.castShadow = true;
    im.frustumCulled = false;
    rawGroup.add(im);
  }
  const typeSlot = [0, 0, 0, 0, 0];
  const carColors = [0xd94436, 0x2f80ed, 0xf2a922, 0x27ae60, 0xe67e22, 0xe8edf2, 0x7b8896, 0x9b59b6];
  const roadVehicles: RoadVehicleState[] = [];
  const addVehicle = (type: number, routeKey: string, speedMs: number, colorHex: number) => {
    const spec = ROAD_ROUTES[routeKey];
    const slot = typeSlot[type]++;
    const dist = ((slot * 0.618 + type * 0.23) % 0.9 + 0.05) * spec.route.length;
    const dir: 1 | -1 = slot % 2 === 0 ? 1 : -1;
    const p0 = pointAtDistance(spec.route, dist);
    roadVehicles.push({
      route: spec.route,
      dist,
      dir,
      speedMs,
      lane: spec.lane,
      offroad: spec.offroad,
      yaw: Math.atan2(p0.dx * dir, p0.dz * dir),
      type,
      slot,
    });
    vehicleIMs[type].setColorAt(slot, c.setHex(colorHex));
  };
  // Sedans: city rings + downtown + highways
  addVehicle(0, 'harborRing', 13, carColors[0]);
  addVehicle(0, 'harborRing', 12, carColors[1]);
  addVehicle(0, 'northRing', 12, carColors[2]);
  addVehicle(0, 'northOuter', 13, carColors[3]);
  addVehicle(0, 'downtownLoop', 11, carColors[4]);
  addVehicle(0, 'downtownLoop', 12, carColors[5]);
  addVehicle(0, 'hwy1', 16, carColors[6]);
  addVehicle(0, 'harborRun', 16, carColors[7]);
  addVehicle(0, 'eastRun', 17, carColors[1]);
  addVehicle(0, 'westRun', 16, carColors[2]);
  // Taxis downtown + harbor
  addVehicle(1, 'downtownLoop', 12, 0xf7c948);
  addVehicle(1, 'downtownLoop', 12, 0xf7c948);
  addVehicle(1, 'harborRing', 12, 0xf7c948);
  addVehicle(1, 'harborRun', 15, 0xf7c948);
  // Pickups: farm dirt + off-road roaming
  addVehicle(2, 'canyonDirt', 11, 0x27ae60);
  addVehicle(2, 'damDirt', 11, 0xe67e22);
  addVehicle(2, 'swFarm', 9, 0xd94436);
  addVehicle(2, 'swFarm', 10, 0x2f80ed);
  addVehicle(2, 'neFarm', 9, 0xf2a922);
  addVehicle(2, 'neFarm', 10, 0xe8edf2);
  addVehicle(2, 'coast', 10, 0x7b8896);
  addVehicle(2, 'nwRun', 13, 0x35966a);
  // Box trucks: freight corridors + bridges
  addVehicle(3, 'bridgeRun', 12, 0xe8edf2);
  addVehicle(3, 'northRun', 13, 0xdfe6ee);
  addVehicle(3, 'harborRun', 12, 0xe8edf2);
  addVehicle(3, 'eastRun', 13, 0xdfe6ee);
  addVehicle(3, 'hwy2', 12, 0xe8edf2);
  // Buses: downtown loop + harbor ring
  addVehicle(4, 'downtownLoop', 10, 0x2b7de9);
  addVehicle(4, 'harborRing', 10, 0xd93829);

  // Parked cars along downtown avenues + harbor ring (static instances in
  // the same IMs — zero extra draw calls, cities feel inhabited).
  const parkDummy = new THREE.Object3D();
  const parkCar = (type: number, x: number, z: number, yaw: number, colorHex: number) => {
    const slot = typeSlot[type]++;
    if (slot >= vehicleIMs[type].count) return;
    const y = Math.max(0, queryDrivableSurfaceHeight(x, z).height);
    parkDummy.position.set(x, y, z);
    parkDummy.rotation.set(0, yaw, 0);
    parkDummy.scale.set(1, 1, 1);
    parkDummy.updateMatrix();
    vehicleIMs[type].setMatrixAt(slot, parkDummy.matrix);
    vehicleIMs[type].setColorAt(slot, c.setHex(colorHex));
  };
  for (let i = 0; i < 5; i++) {
    const z = 90 - i * 62;
    parkCar(0, 140 - 8.6, z, 0, carColors[i % carColors.length]);
    parkCar(0, -160 + 8.6, z - 30, Math.PI, carColors[(i + 3) % carColors.length]);
  }
  for (let i = 0; i < 4; i++) {
    const x = -380 + i * 62;
    parkCar(0, x, -110 + 8.6, Math.PI / 2, carColors[(i + 1) % carColors.length]);
  }
  parkCar(2, 420 - 8.6, -260, 0, 0x27ae60);
  parkCar(2, -460 + 8.6, -420, Math.PI, 0xe67e22);
  for (const im of vehicleIMs) {
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.instanceMatrix.needsUpdate = true;
  }

  // 3b. Pedestrians strolling sidewalk loops (1 InstancedMesh, bobbing).
  interface PedState { cx: number; cz: number; rx: number; rz: number; angle: number; speed: number; phase: number }
  const pedsInst = new THREE.InstancedMesh(buildPedestrianGeo(), vehicleMat, 18);
  pedsInst.frustumCulled = false;
  pedsInst.castShadow = true;
  rawGroup.add(pedsInst);
  const pedColors = [0xd94436, 0x2f80ed, 0xf2a922, 0x27ae60, 0xe67e22, 0x9b59b6, 0xe8edf2, 0x3ec6ff];
  const peds: PedState[] = [
    // Downtown block sidewalks (offset inside the avenue grid)
    { cx: -310, cz: -225, rx: 120, rz: 95, angle: 0.4, speed: 0.055, phase: 0 },
    { cx: -310, cz: -225, rx: 120, rz: 95, angle: 2.9, speed: 0.05, phase: 2 },
    { cx: 280, cz: -225, rx: 105, rz: 95, angle: 1.2, speed: 0.058, phase: 4 },
    { cx: 280, cz: 25, rx: 105, rz: 100, angle: 5.0, speed: 0.052, phase: 1 },
    { cx: -20, cz: 25, rx: 110, rz: 100, angle: 3.4, speed: 0.056, phase: 3 },
    // Harbor plaza + ring sidewalk
    { cx: -1050, cz: -220, rx: 62, rz: 58, angle: 0.9, speed: 0.09, phase: 0 },
    { cx: -1050, cz: -220, rx: 62, rz: 58, angle: 3.8, speed: 0.085, phase: 5 },
    { cx: -1050, cz: -220, rx: 190, rz: 180, angle: 2.1, speed: 0.045, phase: 2 },
    // Northern parade ring
    { cx: -710, cz: -1850, rx: 120, rz: 120, angle: 1.7, speed: 0.05, phase: 1 },
    { cx: -710, cz: -1850, rx: 120, rz: 120, angle: 4.6, speed: 0.047, phase: 4 },
    // Crossroads market + south hamlet + motor pool
    { cx: 1120, cz: 260, rx: 45, rz: 40, angle: 0.2, speed: 0.1, phase: 0 },
    { cx: 1120, cz: 260, rx: 45, rz: 40, angle: 3.0, speed: 0.095, phase: 3 },
    { cx: -180, cz: 1180, rx: 55, rz: 50, angle: 1.1, speed: 0.08, phase: 2 },
    { cx: -520, cz: 1480, rx: 42, rz: 34, angle: 2.4, speed: 0.07, phase: 5 },
    { cx: 460, cz: -1620, rx: 42, rz: 34, angle: 5.2, speed: 0.07, phase: 1 },
    { cx: -240, cz: -340, rx: 70, rz: 62, angle: 0.7, speed: 0.06, phase: 4 },
  ];
  peds.forEach((_ped, i) => {
    pedsInst.setColorAt(i, c.setHex(pedColors[i % pedColors.length]));
  });
  if (pedsInst.instanceColor) pedsInst.instanceColor.needsUpdate = true;

  // 3c. City-life dressing: market stalls, harbor + construction cranes,
  //     container stacks and crate clusters — ONE merged static mesh.
  {
    const parts: THREE.BufferGeometry[] = [];
    const put = (g: THREE.BufferGeometry, x: number, y: number, z: number, ry = 0) => {
      if (ry) g.rotateY(ry);
      g.translate(x, y, z);
      parts.push(g);
    };
    const groundAt = (x: number, z: number) => Math.max(0, getVisualTerrainHeight(x, z));
    // Market stalls around Harbor plaza (canopies in alternating stripes)
    const stallCols = [0xd9483b, 0x2b7de9, 0xf2a922, 0x27ae60, 0xe67e22, 0x9b59b6];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.5;
      const sx = -1050 + Math.cos(a) * 52;
      const sz = -220 + Math.sin(a) * 48;
      const sy = groundAt(sx, sz);
      const ry = -a + Math.PI / 2;
      for (const [ox, oz] of [[-1.6, -1.2], [1.6, -1.2], [-1.6, 1.2], [1.6, 1.2]] as const) {
        put(vBox(0.16, 2.6, 0.16, 0, 1.3, 0, 0x6b4a2f), sx + ox * Math.cos(ry), sy, sz - ox * Math.sin(ry) + oz * Math.cos(ry));
      }
      put(vBox(4.2, 0.18, 3.4, 0, 2.75, 0, stallCols[i % stallCols.length]), sx, sy + 2.75, sz, ry);
      put(vBox(3.6, 0.9, 2.4, 0, 0.9, 0, 0xa9743f), sx, sy + 0.9, sz, ry); // counter crate
      put(vBox(1.1, 0.7, 1.1, 1.1, 1.7, 0.2, 0xf7c948), sx, sy + 1.7, sz, ry); // goods pile
    }
    // Harbor quay crane (lattice mast + jib over the water edge)
    {
      const cx0 = -955;
      const cz0 = -700;
      const cy0 = 6.2;
      put(vBox(3, 26, 3, 0, 13, 0, 0xe08d28), cx0, cy0 + 13, cz0);
      put(vBox(2.2, 2.2, 2.2, 0, 26.5, 0, 0x2b2f36), cx0, cy0 + 26.5, cz0);
      put(vBox(1.2, 1.2, 30, 0, 25.5, -13, 0xe08d28), cx0, cy0 + 25.5, cz0 - 13); // jib toward water (south = -z? quay at -715, water further -z)
      put(vBox(0.18, 16, 0.18, 0, 17, -26, 0x2b2f36), cx0, cy0 + 17, cz0 - 26); // cable
      put(vBox(5, 2.4, 2.4, 0, 8.4, -26, 0x35966a), cx0, cy0 + 8.4, cz0 - 26); // lifted container
      put(vBox(6, 2.6, 2.6, 3, 1.3, 4, 0xd9483b), cx0 + 3, cy0 + 1.3, cz0 + 4); // stacked containers
      put(vBox(6, 2.6, 2.6, 3, 3.9, 4, 0x2b7de9), cx0 + 3, cy0 + 3.9, cz0 + 4);
    }
    // Downtown construction site (tower crane + half-built frame + barriers)
    {
      const cx0 = 285;
      const cz0 = -225;
      const cy0 = groundAt(cx0, cz0);
      put(vBox(2, 34, 2, 0, 17, 0, 0xf2a922), cx0 - 18, cy0 + 17, cz0 - 14);
      put(vBox(1, 1, 26, 0, 33, 8, 0xf2a922), cx0 - 18, cy0 + 33, cz0 - 14 + 8);
      put(vBox(0.15, 12, 0.15, 0, 27, 18, 0x2b2f36), cx0 - 18, cy0 + 27, cz0 - 14 + 18);
      put(vBox(4, 2, 2, 0, 20.5, 18, 0xd8dde3), cx0 - 18, cy0 + 20.5, cz0 - 14 + 18);
      // unfinished concrete frame
      for (const [ox, oz] of [[-6, -5], [6, -5], [-6, 5], [6, 5]] as const) {
        put(vBox(0.8, 11, 0.8, 0, 5.5, 0, 0xb9c0c7), cx0 + ox, cy0 + 5.5, cz0 + oz);
      }
      put(vBox(14, 0.5, 12, 0, 11.2, 0, 0xb9c0c7), cx0, cy0 + 11.2, cz0);
      put(vBox(14, 0.5, 12, 0, 5.6, 0, 0xb9c0c7), cx0, cy0 + 5.6, cz0);
      // striped barriers around the site
      for (let i = 0; i < 6; i++) {
        const bx = cx0 - 20 + i * 8;
        put(vBox(5.5, 0.9, 0.3, 0, 0.9, 0, i % 2 ? 0xe8e8e8 : 0xd63a2a), bx, cy0 + 0.9, cz0 + 16);
      }
    }
    // Crate + barrel clusters at motor pools and the crossroads market
    const clusters: Array<[number, number]> = [
      [-520, 1445], [-485, 1505], [460, -1585], [425, -1655], [1085, 225], [-1010, -660], [-880, -690],
    ];
    clusters.forEach(([px, pz], ci) => {
      const py = groundAt(px, pz);
      put(vBox(2.2, 1.6, 2.2, 0, 0.8, 0, 0xa9743f), px, py + 0.8, pz, ci * 0.7);
      put(vBox(1.8, 1.3, 1.8, 0, 2.2, 0, 0x8a5a33), px + 0.3, py + 2.2, pz, ci * 1.1);
      put(vCyl(0.55, 0.55, 1.3, 8, 1.9, 0.65, 0.6, 0x3b9eff), px, py, pz);
      put(vCyl(0.55, 0.55, 1.3, 8, -1.8, 0.65, -0.5, 0xd9483b), px, py, pz);
    });
    const merged = mergeParts(parts);
    const lifeMesh = new THREE.Mesh(merged, vehicleMat);
    lifeMesh.castShadow = true;
    lifeMesh.receiveShadow = true;
    rawGroup.add(lifeMesh);
  }

  // 4. 14 Shootable Hot-Air Balloons with Burst Shreds & Physically Falling Wooden Baskets!
  const balloons: BalloonState[] = [];
  const balloonPositions: Array<[number, number, number, number]> = [
    [-520, 175, 420, 0xff5a52],
    [280, 195, -540, 0xffc83d],
    [1260, 215, -380, 0x3ec6ff],
    [-920, 220, 380, 0x56d86e],
    [480, 185, 760, 0xff7eb3],
    [-160, 165, -1080, 0xff9f3b],
    [-1120, 210, 1180, 0x9b59b6],
    [680, 245, 1380, 0xff5a52],
    [1320, 195, 420, 0x3ec6ff],
    [440, 295, 2020, 0xffc83d],
    [960, 270, 1780, 0xff5a52],
    [-1620, 190, -1060, 0x56d86e],
    [2900, 200, -1500, 0xff9f3b],
    [-680, 220, -1620, 0xff7eb3],
    [-2600, 230, 900, 0x3ec6ff],
    [2400, 210, -2400, 0xff5a52],
    [-180, 260, 2600, 0x56d86e],
    [900, 240, -900, 0xffc83d],
  ];

  const bCount = balloonPositions.length;
  const balloonEnvelopes = new THREE.InstancedMesh(
    new THREE.SphereGeometry(12.0, 12, 9),
    createToyMaterial({ color: 0xffffff, roughness: 0.48, rimStrength: 0.35 }),
    bCount,
  );
  const balloonStripes = new THREE.InstancedMesh(
    new THREE.SphereGeometry(12.2, 12, 5, 0, Math.PI * 2, Math.PI * 0.35, Math.PI * 0.3),
    createToyMaterial({ color: 0xfaf6ec, roughness: 0.48, rimStrength: 0.3 }),
    bCount,
  );
  const balloonBaskets = new THREE.InstancedMesh(
    createWickerBasketGeometry(),
    createToyMaterial({ color: 0x9e6b3b, roughness: 0.85 }),
    bCount,
  );
  balloonEnvelopes.frustumCulled = false;
  balloonStripes.frustumCulled = false;
  balloonBaskets.frustumCulled = false;
  rawGroup.add(balloonEnvelopes, balloonStripes, balloonBaskets);

  balloonPositions.forEach(([bx, by, bz, colHex], idx) => {
    balloonEnvelopes.setColorAt(idx, c.setHex(colHex));

    const id = `balloon_${idx}`;
    const bState: BalloonState = {
      id,
      index: idx,
      colorHex: colHex,
      baseX: bx,
      baseY: by,
      baseZ: bz,
      rotY: idx * 0.4,
      phase: idx * 1.1,
      alive: true,
      respawnTimer: 0,
      fallingBasket: {
        active: false,
        pos: new THREE.Vector3(bx, by - 20.5, bz),
        vel: new THREE.Vector3(),
        rot: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        grounded: false,
        splashTriggered: false,
      },
    };
    balloons.push(bState);

    colliders.addBalloon(id, { x: bx, y: by, z: bz }, 13.0, () => {
      bState.alive = false;
      bState.respawnTimer = 18;
      const burstY = bState.baseY + Math.sin(t * 0.9 + bState.phase) * 7.5;

      // Detach & launch physical falling wicker basket (immediate downward drop!)
      const fb = bState.fallingBasket;
      fb.active = true;
      fb.grounded = false;
      fb.splashTriggered = false;
      fb.pos.set(bx, burstY - 20.5, bz);
      fb.rot.set(0, bState.rotY, 0);
      fb.vel.set((Math.random() - 0.5) * 6, -3.5, (Math.random() - 0.5) * 6);
      fb.angVel.set((Math.random() - 0.5) * 3.8, (Math.random() - 0.5) * 2.6, (Math.random() - 0.5) * 3.8);

      onBalloonPop({ x: bx, y: burstY, z: bz }, colHex);
    });
  });
  if (balloonEnvelopes.instanceColor) balloonEnvelopes.instanceColor.needsUpdate = true;

  // 5. High-Voltage Steel Power Pylons from Hydro Dam (1650, 320) to Refinery (440, 140) (1 InstancedMesh = 1 draw call!)
  {
    const pParts: THREE.BufferGeometry[] = [];
    const addBeam = (w: number, h: number, d: number, x: number, y: number, z: number, rz = 0) => {
      const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
      if (g.attributes.uv) g.deleteAttribute('uv');
      if (rz !== 0) g.rotateZ(rz);
      g.translate(x, y, z);
      pParts.push(g);
    };
    addBeam(0.9, 28, 0.9, -2.0, 14, 0, -0.09);
    addBeam(0.9, 28, 0.9, 2.0, 14, 0, 0.09);
    addBeam(14, 0.7, 0.8, 0, 21.5, 0);
    addBeam(11, 0.6, 0.8, 0, 26.0, 0);
    const pylonGeo = mergeGeometries(pParts, false) ?? new THREE.BoxGeometry(2, 26, 2);
    const pylonSpots: Array<[number, number]> = [];
    const pylonN = 10;
    for (let i = 0; i < pylonN; i++) {
      const u = (i + 0.5) / pylonN;
      const px = WORLD_LANDMARKS.hydroDam.x * (1 - u) + WORLD_LANDMARKS.refinery.x * u;
      const pz = (WORLD_LANDMARKS.hydroDam.z - 65) * (1 - u) + (WORLD_LANDMARKS.refinery.z - 90) * u;
      if (isClearZone(px, pz) && getVisualTerrainHeight(px, pz) > 4.5) {
        pylonSpots.push([px, pz]);
      }
    }
    if (pylonSpots.length > 0) {
      const pylons = new THREE.InstancedMesh(
        pylonGeo,
        createToyMaterial({ color: 0x62707d, roughness: 0.55, metalness: 0.25 }),
        pylonSpots.length,
      );
      const yaw = Math.atan2(
        WORLD_LANDMARKS.refinery.x - WORLD_LANDMARKS.hydroDam.x,
        WORLD_LANDMARKS.refinery.z - WORLD_LANDMARKS.hydroDam.z,
      );
      pylonSpots.forEach(([px, pz], i) => {
        const py = getVisualTerrainHeight(px, pz);
        dummy.position.set(px, py - 0.5, pz);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        pylons.setMatrixAt(i, dummy.matrix);
      });
      pylons.instanceMatrix.needsUpdate = true;
      rawGroup.add(pylons);
    }
  }

  // 6. 72 Circling Toy Seagulls across Harbor, Lighthouse, East Bay & Carrier Bay (0 extra draw calls)
  const gullGeo = new THREE.BoxGeometry(2.2, 0.25, 0.6);
  const gulls = new THREE.InstancedMesh(gullGeo, createToyMaterial({ color: 0xffffff }), 72);
  gulls.frustumCulled = false;
  rawGroup.add(gulls);

  const batchedProps = mergeStaticGroup(rawGroup, 'living_props_batched');
  scene.add(batchedProps);

  let t = 0;
  let instUploadAccum = 0.05;
  return {
    setQuality(quality: QualityPreset) {
      const isHigh = quality === 'high';
      const treeScale = isHigh ? 1.0 : quality === 'medium' ? 0.45 : 0.18;
      blTrunks.count = Math.round(blIdx * treeScale);
      blCrowns.count = Math.round(blIdx * treeScale);
      pineTrunks.count = Math.round(pineIdx * treeScale);
      pineFoliage.count = Math.round(pineIdx * treeScale);
      palmTrunks.count = Math.round(palmIdx * treeScale);
      palmCrowns.count = Math.round(palmIdx * treeScale);
      boulders.visible = quality !== 'low';
      for (const im of vehicleIMs) im.visible = quality !== 'low';
      pedsInst.visible = quality !== 'low';
      patrolBoatsInst.visible = quality !== 'low';
      patrolWakesInst.visible = quality !== 'low';

      const showMediumProps = isHigh;
      bales.visible = showMediumProps;
      fences.visible = showMediumProps;
      gulls.visible = showMediumProps;
      ties.visible = quality !== 'low';
    },
    update(dt: number, nightFactor = 0) {
      t += dt;
      farmWinMat.emissiveIntensity = 0.04 + nightFactor * 1.45;

      const baseProg = (t * 0.0065) % 1;
      // Consists: [loco, boxcar, tanker, boxcar, boxcar] and mirrored.
      const consists: Array<Array<0 | 1 | 2>> = [
        [0, 1, 2, 1, 1],
        [0, 2, 1, 2, 1],
      ];
      const consistSlot = [0, 0, 0];
      for (let trainIdx = 0; trainIdx < 2; trainIdx++) {
        const offsetU = trainIdx * 0.5;
        for (let cIdx = 0; cIdx < 5; cIdx++) {
          const u = (baseProg + offsetU - cIdx * 0.0024 + 2) % 1;
          const pt = railCurve.getPointAt(u);
          const tan = railCurve.getTangentAt(u);
          const yaw = Math.atan2(tan.x, tan.z) + Math.PI;
          // Ride the same blended track height as the ribbon/sleepers so the
          // train ramps smoothly onto/off bridges instead of stepping at the
          // old hard |z+1080|=185 switch (+0.38 on-deck rail top, +0.58 crown).
          const trainBaseY =
            railTrackHeight(pt.x, pt.z) + (Math.abs(pt.z + 1080) < 185 ? 0.38 : 0.58);
          dummy.position.set(pt.x, trainBaseY + 0.55, pt.z);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          const kind = consists[trainIdx][cIdx];
          const im = kind === 0 ? locoInst : kind === 1 ? boxcarInst : tankerInst;
          im.setMatrixAt(consistSlot[kind]++, dummy.matrix);
        }
      }
      locoInst.instanceMatrix.needsUpdate = true;
      boxcarInst.instanceMatrix.needsUpdate = true;
      tankerInst.instanceMatrix.needsUpdate = true;

      for (const s of ships) {
        s.angle += s.speed * dt;
        const nx = s.centerX + Math.cos(s.angle) * s.rx;
        const nz = s.centerZ + Math.sin(s.angle) * s.rz;
        const dx = -Math.sin(s.angle) * s.rx;
        const dz = Math.cos(s.angle) * s.rz;
        const yaw = Math.atan2(dx, dz) + Math.PI;
        const bobY = Math.sin(t * 1.5 + s.angle) * 0.25;
        dummy.position.set(nx, bobY, nz);
        dummy.rotation.set(Math.sin(t * 0.9 + s.index * 2.1) * 0.012, yaw, Math.sin(t * 1.2 + s.index) * 0.015);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        shipHullInst.setMatrixAt(s.index, dummy.matrix);
        shipSuperInst.setMatrixAt(s.index, dummy.matrix);
        dummy.position.set(nx - Math.sin(yaw) * 24, 0.32, nz - Math.cos(yaw) * 24);
        dummy.rotation.set(0, yaw, 0);
        dummy.updateMatrix();
        shipWakeInst.setMatrixAt(s.index, dummy.matrix);
      }
      shipHullInst.instanceMatrix.needsUpdate = true;
      shipSuperInst.instanceMatrix.needsUpdate = true;
      shipWakeInst.instanceMatrix.needsUpdate = true;

      if (patrolBoatsInst.visible) {
        for (let i = 0; i < boatRoutes.length; i++) {
          const br = boatRoutes[i];
          br.angle += br.speed * dt;
          const bx = br.centerX + Math.cos(br.angle) * br.rx;
          const bz = br.centerZ + Math.sin(br.angle) * br.rz;
          const dx = -Math.sin(br.angle) * br.rx;
          const dz = Math.cos(br.angle) * br.rz;
          const yaw = Math.atan2(dx, dz) + Math.PI;
          dummy.position.set(bx, Math.sin(t * 2.1 + i) * 0.18, bz);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.setScalar(1);
          dummy.updateMatrix();
          patrolBoatsInst.setMatrixAt(i, dummy.matrix);
          dummy.position.set(bx - Math.sin(yaw) * 10.5, 0.28, bz - Math.cos(yaw) * 10.5);
          dummy.updateMatrix();
          patrolWakesInst.setMatrixAt(i, dummy.matrix);
        }
        patrolBoatsInst.instanceMatrix.needsUpdate = true;
        patrolWakesInst.instanceMatrix.needsUpdate = true;
      }

      if (pedsInst.visible) {
        for (let i = 0; i < peds.length; i++) {
          const ped = peds[i];
          ped.angle += ped.speed * dt;
          const px = ped.cx + Math.cos(ped.angle) * ped.rx;
          const pz = ped.cz + Math.sin(ped.angle) * ped.rz;
          const dx = -Math.sin(ped.angle) * ped.rx;
          const dz = Math.cos(ped.angle) * ped.rz;
          const gy = Math.max(0, getVisualTerrainHeight(px, pz));
          const bob = Math.abs(Math.sin(t * 6.5 + ped.phase * 3)) * 0.09;
          dummy.position.set(px, gy + bob, pz);
          dummy.rotation.set(0, Math.atan2(dx, dz), 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          pedsInst.setMatrixAt(i, dummy.matrix);
        }
        pedsInst.instanceMatrix.needsUpdate = true;
      }

      {
        const yawLerp = 1 - Math.exp(-dt * 5);
        for (const v of roadVehicles) {
          v.dist += v.speedMs * v.dir * dt;
          if (v.route.closed) {
            if (v.dist > v.route.length) v.dist -= v.route.length;
            else if (v.dist < 0) v.dist += v.route.length;
          } else if (v.dist > v.route.length) {
            v.dist = v.route.length;
            v.dir = -1;
          } else if (v.dist < 0) {
            v.dist = 0;
            v.dir = 1;
          }
          const p = pointAtDistance(v.route, v.dist);
          const travelYaw = Math.atan2(p.dx * v.dir, p.dz * v.dir);
          let dy = travelYaw - v.yaw;
          while (dy > Math.PI) dy -= Math.PI * 2;
          while (dy < -Math.PI) dy += Math.PI * 2;
          v.yaw += dy * yawLerp;
          // Right-hand lane: right vector of travel = (-dz, dx) * dir.
          const rx = -p.dz * v.dir;
          const rz = p.dx * v.dir;
          const px = p.x + rx * v.lane;
          const pz = p.z + rz * v.lane;
          let gy: number;
          let pitch = 0;
          let roll = 0;
          if (v.offroad) {
            gy = Math.max(0, getVisualTerrainHeight(px, pz)) + 0.15;
            const aheadY = Math.max(0, getVisualTerrainHeight(px + Math.sin(v.yaw) * 3, pz + Math.cos(v.yaw) * 3));
            const behindY = Math.max(0, getVisualTerrainHeight(px - Math.sin(v.yaw) * 3, pz - Math.cos(v.yaw) * 3));
            pitch = Math.atan2(behindY - aheadY, 6) * 0.7;
            roll = Math.sin(t * 6 + v.slot * 1.7) * 0.03;
            gy += Math.abs(Math.sin(t * 7 + v.slot * 2.3)) * 0.07;
          } else {
            gy = Math.max(0, queryDrivableSurfaceHeight(px, pz).height);
          }
          dummy.position.set(px, gy, pz);
          dummy.rotation.set(pitch, v.yaw, roll);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          vehicleIMs[v.type].setMatrixAt(v.slot, dummy.matrix);
        }
        for (const im of vehicleIMs) im.instanceMatrix.needsUpdate = true;
      }

      // Integrate actively falling wicker baskets EVERY frame for crisp high-gravity plummet
      let anyFallingBasket = false;
      for (let i = 0; i < balloons.length; i++) {
        const b = balloons[i];
        const fb = b.fallingBasket;
        if (!b.alive && fb.active && !fb.grounded) {
          anyFallingBasket = true;
          fb.vel.y -= 24.0 * dt;
          fb.vel.multiplyScalar(Math.max(0, 1 - 0.035 * dt));
          fb.pos.addScaledVector(fb.vel, dt);
          fb.rot.x += fb.angVel.x * dt;
          fb.rot.y += fb.angVel.y * dt;
          fb.rot.z += fb.angVel.z * dt;

          const groundY = getVisualTerrainHeight(fb.pos.x, fb.pos.z);
          const floorY = Math.max(0, groundY) + 2.2;
          if (fb.pos.y <= floorY) {
            fb.pos.y = floorY;
            if (groundY <= 0.2 && !fb.splashTriggered) {
              fb.splashTriggered = true;
              onWaterSplash?.(fb.pos.x, fb.pos.z);
            }
            if (Math.abs(fb.vel.y) > 5.5 && groundY > 0.2) {
              fb.vel.y = -fb.vel.y * 0.26;
              fb.vel.x *= 0.5;
              fb.vel.z *= 0.5;
              fb.angVel.multiplyScalar(0.5);
            } else {
              fb.grounded = true;
              fb.vel.set(0, 0, 0);
              fb.rot.set(0.35, b.rotY, 0.22);
            }
          }
          dummy.position.copy(fb.pos);
          dummy.rotation.set(fb.rot.x, fb.rot.y, fb.rot.z);
          dummy.scale.setScalar(1);
          dummy.updateMatrix();
          balloonBaskets.setMatrixAt(i, dummy.matrix);
        }
      }
      if (anyFallingBasket) {
        balloonBaskets.instanceMatrix.needsUpdate = true;
      }

      instUploadAccum += dt;
      const shouldUploadInst = instUploadAccum >= 0.033;
      if (shouldUploadInst) {
        instUploadAccum = 0;
        for (let i = 0; i < balloons.length; i++) {
          const b = balloons[i];
          const fb = b.fallingBasket;
          if (!b.alive) {
            dummy.position.set(b.baseX, -500, b.baseZ);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.setScalar(0.0001);
            dummy.updateMatrix();
            balloonEnvelopes.setMatrixAt(i, dummy.matrix);
            balloonStripes.setMatrixAt(i, dummy.matrix);

            if (!fb.active || fb.grounded) {
              dummy.position.copy(fb.pos);
              dummy.rotation.set(fb.rot.x, fb.rot.y, fb.rot.z);
              dummy.scale.setScalar(1);
              dummy.updateMatrix();
              balloonBaskets.setMatrixAt(i, dummy.matrix);
            }

            b.respawnTimer -= 0.033;
            if (b.respawnTimer <= 0) {
              b.alive = true;
              fb.active = false;
              const cEntry = colliders.dynamicBalloons.find((db) => db.id === b.id);
              if (cEntry) cEntry.alive = true;
            }
            continue;
          }

          const ny = b.baseY + Math.sin(t * 0.9 + b.phase) * 7.5;
          b.rotY += 0.033 * 0.15;
          dummy.position.set(b.baseX, ny, b.baseZ);
          dummy.rotation.set(0, b.rotY, 0);
          dummy.scale.set(1, 1.24, 1);
          dummy.updateMatrix();
          balloonEnvelopes.setMatrixAt(i, dummy.matrix);
          balloonStripes.setMatrixAt(i, dummy.matrix);

          dummy.position.set(b.baseX, ny - 20.5, b.baseZ);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          balloonBaskets.setMatrixAt(i, dummy.matrix);

          const cEntry = colliders.dynamicBalloons.find((db) => db.id === b.id);
          if (cEntry) cEntry.pos.y = ny;
        }
        balloonEnvelopes.instanceMatrix.needsUpdate = true;
        balloonStripes.instanceMatrix.needsUpdate = true;
        balloonBaskets.instanceMatrix.needsUpdate = true;

        if (gulls.visible) {
          for (let i = 0; i < 72; i++) {
            const a = t * 0.45 + (i / 72) * Math.PI * 2;
            const r = 130 + (i % 4) * 75;
            const flock = i % 4;
            const cx = flock === 0 ? -920 : flock === 1 ? WORLD_LANDMARKS.lighthouse.x : flock === 2 ? WORLD_LANDMARKS.eastBayVillage.x : WORLD_LANDMARKS.carrier.x;
            const cz = flock === 0 ? -820 : flock === 1 ? WORLD_LANDMARKS.lighthouse.z : flock === 2 ? WORLD_LANDMARKS.eastBayVillage.z - 220 : WORLD_LANDMARKS.carrier.z;
            const gx = cx + Math.cos(a) * r;
            const gz = cz + Math.sin(a) * r;
            const gy = 54 + Math.sin(t * 3 + i) * 5;
            dummy.position.set(gx, gy, gz);
            dummy.rotation.set(0, -a, Math.sin(t * 8 + i) * 0.25);
            dummy.scale.setScalar(1);
            dummy.updateMatrix();
            gulls.setMatrixAt(i, dummy.matrix);
          }
          gulls.instanceMatrix.needsUpdate = true;
        }
      }
    },
  };
}
