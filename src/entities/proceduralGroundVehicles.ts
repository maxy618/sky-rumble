import * as THREE from 'three';
import { GroundVehicleSpec, GroundProceduralModel } from '../data/vehicleTypes';
import { MatName, ModelBuilder } from './proceduralAircraft';

/**
 * Procedural toy-low-poly Soviet Rank I ground vehicles.
 *
 * Model conventions (shared with GroundVehicleEntity):
 *  - ground contact at y = 0, forward = -Z, up = +Y, right = +X
 *  - `hull` node: everything that does not move on its own (hull, tracks,
 *    fenders, wheels: `road_wheel_<l|r>_<i>`, `return_roller_*`, `sprocket_*`)
 *  - `turret` (main) + `turret_2..N` (secondary turrets): rotating groups
 *    whose origin sits on the turret ring
 *  - `barrel` (main) + `barrel_2..N`: gun cradles pivoting at the trunnion,
 *    muzzle pointing down -Z, positive X rotation = gun up
 *  - GAZ-AAA (4M): `turret` = AA mount pedestal, `barrel` = elevating
 *    cradle carrying four `gun_barrel_*` Maxim barrels
 */

const GROUND_COLORS: Partial<Record<MatName, number>> = {
  Mat_BodyTop: 0x6c8349,
  Mat_BodyBottom: 0x4d5f39,
  Mat_Accent: 0x8e9b60,
  Mat_StarRed: 0xd23a2e,
  Mat_StarBorder: 0xf2ede0,
  Mat_Glass: 0x8fc3e0,
  Mat_Dark: 0x2b323a,
  Mat_Metal: 0x9aa6ad,
  Mat_Tire: 0x22262a,
  Mat_Exhaust: 0x4a3f37,
  Mat_Leather: 0x6b4426,
};

/** Bakes the Soviet olive palette onto the builder's per-instance materials. */
function paintGroundVehicle(root: THREE.Group): THREE.Group {
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const mat = o.material as THREE.MeshStandardMaterial;
    const col = GROUND_COLORS[mat.name as MatName];
    if (col !== undefined && mat.color) mat.color.setHex(col);
    if (mat.name === 'Mat_Metal') {
      mat.roughness = 0.38;
      mat.metalness = 0.3;
    }
    o.castShadow = true;
    o.receiveShadow = true;
  });
  return root;
}

function makeBuilder(model: GroundProceduralModel): ModelBuilder {
  const b = new ModelBuilder();
  b.root.name = `proc_${model}`;
  return b;
}

/** Single wheel (or a dual truck wheel pair) as its own named group. */
function addWheel(
  b: ModelBuilder,
  parent: THREE.Object3D,
  name: string,
  x: number,
  y: number,
  z: number,
  r: number,
  width: number,
  dual = false,
): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  g.position.set(x, y, z);
  parent.add(g);
  const sign = x >= 0 ? 1 : -1;
  const tire = (ox: number, w: number) => {
    b.cylinder(g, 'Mat_Tire', r, r, w, 14, ox, 0, 0, 0, 0, Math.PI / 2);
    b.cylinder(g, 'Mat_Metal', r * 0.42, r * 0.42, w + 0.03, 10, ox, 0, 0, 0, 0, Math.PI / 2);
    b.cylinder(g, 'Mat_Dark', r * 0.15, r * 0.15, w + 0.06, 8, ox, 0, 0, 0, 0, Math.PI / 2);
  };
  if (dual) {
    tire(-sign * width * 0.36, width * 0.62);
    tire(sign * width * 0.36, width * 0.62);
  } else {
    tire(0, width);
  }
  return g;
}

/** Red star mounted flat on a vertical side face (sideSign: -1 left, +1 right). */
function sideStar(
  b: ModelBuilder,
  parent: THREE.Object3D,
  x: number,
  y: number,
  z: number,
  size: number,
  sideSign: number,
): void {
  const outer = size;
  const inner = size * 0.42;
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outer : inner;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) shape.moveTo(px, py);
    else shape.lineTo(px, py);
  }
  shape.closePath();
  const border = new THREE.ShapeGeometry(shape, 1);
  border.scale(1.22, 1.22, 1);
  border.rotateY((sideSign * Math.PI) / 2);
  border.translate(x + sideSign * 0.004, y, z);
  b.addGeo(parent, border, 'Mat_StarBorder');
  const face = new THREE.ShapeGeometry(shape, 1);
  face.rotateY((sideSign * Math.PI) / 2);
  face.translate(x + sideSign * 0.008, y, z);
  b.addGeo(parent, face, 'Mat_StarRed');
}

interface TrackOptions {
  halfTrackWidth: number;
  trackWidth: number;
  length: number;
  height: number;
  clearance: number;
  wheelRadius: number;
  wheelZ: number[];
  wheelY: number;
  returnRollers?: { z: number; r: number; y: number }[];
  sprocket?: { z: number; r: number; y: number };
  idler?: { z: number; r: number; y: number };
  bogiePairs?: { z: number; halfGap: number; beamY: number }[];
}

/** Tank suspension: track slab, fender, road wheels, rollers, sprocket & idler. */
function addTracks(b: ModelBuilder, hull: THREE.Group, o: TrackOptions): void {
  for (const sign of [-1, 1] as const) {
    const side: 'l' | 'r' = sign < 0 ? 'l' : 'r';
    const cx = sign * o.halfTrackWidth;
    const cy = o.clearance + o.height / 2;
    // Track band (solid toy slab with rounded ends)
    b.box(hull, 'Mat_Dark', o.trackWidth, o.height, o.length, cx, cy, 0, 0, 0, 0, 0.07);
    // Slightly proud centre tread strip so the band reads as metal track links
    b.box(
      hull,
      'Mat_Tire',
      o.trackWidth + 0.02,
      o.height * 0.52,
      o.length * 0.9,
      cx,
      cy,
      0,
      0,
      0,
      0,
      0.05,
    );
    // Fender over the track
    b.box(hull, 'Mat_BodyTop', o.trackWidth + 0.12, 0.06, o.length + 0.08, cx, o.clearance + o.height + 0.05, 0, 0, 0, 0, 0.025);

    const wheelX = sign * (o.halfTrackWidth + o.trackWidth / 2 + 0.02);
    o.wheelZ.forEach((z, i) => {
      addWheel(b, hull, `road_wheel_${side}_${i}`, wheelX, o.wheelY, z, o.wheelRadius, 0.12);
    });
    if (o.bogiePairs) {
      o.bogiePairs.forEach((bp, i) => {
        b.box(hull, 'Mat_Dark', 0.07, 0.1, bp.halfGap * 2 + 0.12, sign * (o.halfTrackWidth + o.trackWidth / 2 + 0.035), bp.beamY, bp.z, 0, 0, 0, 0.02);
        void i;
      });
    }
    o.returnRollers?.forEach((rr, i) => {
      addWheel(b, hull, `return_roller_${side}_${i}`, wheelX, rr.y, rr.z, rr.r, 0.09);
    });
    if (o.sprocket) {
      addWheel(b, hull, `sprocket_${side}`, wheelX, o.sprocket.y, o.sprocket.z, o.sprocket.r, 0.14);
    }
    if (o.idler) {
      addWheel(b, hull, `idler_${side}`, wheelX, o.idler.y, o.idler.z, o.idler.r, 0.14);
    }
  }
}

interface TurretOptions {
  name: string;
  barrelName: string;
  x: number;
  y: number;
  z: number;
  rBottom: number;
  rTop: number;
  height: number;
  gunLen: number;
  gunR: number;
  mantlet?: boolean;
  bustle?: { w: number; h: number; d: number; z: number };
  cupola?: { r: number; h: number; x: number; z: number };
  hatch?: { r: number; x: number; z: number };
  stars?: boolean;
  starSize?: number;
  starY?: number;
  coax?: boolean;
  muzzleBrake?: boolean;
  rearBall?: boolean;
}

function addTurret(b: ModelBuilder, parent: THREE.Object3D, o: TurretOptions): { turret: THREE.Group; barrel: THREE.Group } {
  const turret = b.node(o.name, o.x, o.y, o.z);
  parent.remove(turret);
  parent.add(turret);
  // Turret ring + shell
  b.cylinder(turret, 'Mat_Dark', o.rBottom + 0.04, o.rBottom + 0.04, 0.08, 14, 0, 0.04, 0);
  b.cylinder(turret, 'Mat_BodyTop', o.rTop, o.rBottom, o.height, 14, 0, 0.08 + o.height / 2, 0);
  // Roof plate seam
  b.cylinder(turret, 'Mat_BodyBottom', o.rTop * 0.72, o.rTop * 0.86, 0.05, 12, 0, 0.08 + o.height + 0.025, 0);
  if (o.bustle) {
    b.box(
      turret,
      'Mat_BodyTop',
      o.bustle.w,
      o.bustle.h,
      o.bustle.d,
      0,
      0.08 + o.height * 0.55,
      o.bustle.z,
      0,
      0,
      0,
      0.05,
    );
  }
  if (o.cupola) {
    const top = 0.08 + o.height + 0.05;
    b.cylinder(turret, 'Mat_BodyBottom', o.cupola.r, o.cupola.r, o.cupola.h, 10, o.cupola.x, top + o.cupola.h / 2, o.cupola.z);
    b.cylinder(turret, 'Mat_BodyTop', o.cupola.r * 0.82, o.cupola.r * 0.82, 0.035, 10, o.cupola.x, top + o.cupola.h + 0.015, o.cupola.z);
  }
  if (o.hatch) {
    const top = 0.08 + o.height + 0.05;
    b.cylinder(turret, 'Mat_BodyBottom', o.hatch.r, o.hatch.r, 0.045, 10, o.hatch.x, top, o.hatch.z);
    b.box(turret, 'Mat_Dark', o.hatch.r * 0.9, 0.025, 0.05, o.hatch.x, top + 0.035, o.hatch.z, 0, 0, 0, 0);
  }
  if (o.rearBall) {
    b.sphere(turret, 'Mat_Dark', 0.11, 0, 0.08 + o.height * 0.52, o.rBottom + 0.02);
  }
  if (o.stars) {
    const sz = o.starSize ?? 0.15;
    const sy = o.starY ?? 0.08 + o.height * 0.52;
    const sx = o.rBottom * 0.8;
    sideStar(b, turret, sx, sy, 0, sz, 1);
    sideStar(b, turret, -sx, sy, 0, sz, -1);
  }

  // Gun cradle: pivot at the mantlet, +X rotation raises the muzzle
  const trunnionY = 0.08 + o.height * 0.55;
  const trunnionZ = -(o.rBottom + 0.1);
  const barrel = b.node(o.barrelName, 0, trunnionY, trunnionZ);
  turret.remove(barrel);
  turret.add(barrel);
  if (o.mantlet) {
    b.box(barrel, 'Mat_BodyBottom', o.gunR * 6, o.gunR * 4.6, 0.26, 0, 0, 0.02, 0, 0, 0, 0.04);
  }
  b.cylinder(barrel, 'Mat_BodyBottom', o.gunR * 1.5, o.gunR * 1.5, 0.34, 10, 0, 0, -0.24, Math.PI / 2);
  b.cylinder(barrel, 'Mat_Dark', o.gunR, o.gunR * 0.88, o.gunLen, 10, 0, 0, -0.3 - o.gunLen / 2, Math.PI / 2);
  if (o.muzzleBrake) {
    b.cylinder(barrel, 'Mat_Dark', o.gunR * 1.35, o.gunR * 1.35, 0.16, 10, 0, 0, -0.3 - o.gunLen + 0.06, Math.PI / 2);
  }
  if (o.coax) {
    b.cylinder(barrel, 'Mat_Dark', 0.028, 0.028, 0.62, 6, o.gunR * 2 + 0.07, 0.01, -0.5, Math.PI / 2);
  }
  return { turret, barrel };
}

/** Main gun + hull engine deck detailing shared by the tracked vehicles. */
function addEngineDeck(
  b: ModelBuilder,
  hull: THREE.Group,
  width: number,
  y: number,
  z: number,
  depth: number,
  slats = 4,
): void {
  b.box(hull, 'Mat_BodyBottom', width, 0.06, depth, 0, y, z, 0, 0, 0, 0.02);
  for (let i = 0; i < slats; i++) {
    const sz = z - depth * 0.32 + (i / Math.max(1, slats - 1)) * depth * 0.64;
    b.box(hull, 'Mat_Dark', width * 0.72, 0.035, 0.07, 0, y + 0.045, sz, 0, 0, 0, 0);
  }
}

// ============================================================================
// BT-7 — light fast tank (Christie suspension)
// ============================================================================
function buildBt7(spec: GroundVehicleSpec): THREE.Group {
  const b = makeBuilder('bt7');
  const hull = b.node('hull');

  // Christie running gear: four large road wheels per side, no return rollers
  addTracks(b, hull, {
    halfTrackWidth: 1.0,
    trackWidth: 0.3,
    length: 4.7,
    height: 0.72,
    clearance: 0.02,
    wheelRadius: 0.34,
    wheelY: 0.44,
    wheelZ: [-1.62, -0.54, 0.54, 1.62],
    sprocket: { z: -2.04, r: 0.26, y: 0.52 },
    idler: { z: 2.04, r: 0.25, y: 0.5 },
  });

  // Sloped welded hull with boat-shaped front
  b.box(hull, 'Mat_BodyBottom', 1.58, 0.58, 3.95, 0, 0.97, 0.08, 0, 0, 0, 0.07);
  b.box(hull, 'Mat_BodyTop', 1.62, 0.46, 2.55, 0, 1.36, 0.3, 0, 0, 0, 0.06);
  // Sloped glacis + lower nose plate
  b.box(hull, 'Mat_BodyTop', 1.58, 0.2, 1.25, 0, 1.3, -1.68, -0.55, 0, 0, 0.04);
  b.box(hull, 'Mat_BodyBottom', 1.58, 0.18, 0.95, 0, 1.0, -2.18, 0.42, 0, 0, 0.04);
  // Rear engine slope
  b.box(hull, 'Mat_BodyTop', 1.58, 0.2, 0.95, 0, 1.32, 1.78, 0.38, 0, 0, 0.04);
  // Driver hatch on the front glacis and vision block
  b.box(hull, 'Mat_BodyBottom', 0.58, 0.07, 0.5, 0.32, 1.55, -1.42, -0.55, 0, 0, 0.02);
  b.box(hull, 'Mat_Dark', 0.3, 0.06, 0.1, 0.32, 1.6, -1.62, -0.55, 0, 0, 0);
  // Headlight + horn on the nose
  b.cylinder(hull, 'Mat_Metal', 0.11, 0.11, 0.12, 10, 0.55, 1.1, -2.25, Math.PI / 2);
  b.cylinder(hull, 'Mat_Glass', 0.085, 0.085, 0.03, 10, 0.55, 1.1, -2.32, Math.PI / 2);
  // Engine deck louvres, twin exhausts and rear stowage box
  addEngineDeck(b, hull, 1.3, 1.6, 1.2, 1.1, 4);
  b.cylinder(hull, 'Mat_Exhaust', 0.075, 0.075, 0.62, 8, 0.42, 1.52, 2.02, Math.PI / 2);
  b.cylinder(hull, 'Mat_Exhaust', 0.075, 0.075, 0.62, 8, -0.42, 1.52, 2.02, Math.PI / 2);
  // Track guards front & rear
  b.box(hull, 'Mat_BodyTop', 0.34, 0.05, 0.7, 1.0, 0.74, -2.6, 0.42, 0, 0, 0.02);
  b.box(hull, 'Mat_BodyTop', 0.34, 0.05, 0.7, -1.0, 0.74, -2.6, 0.42, 0, 0, 0.02);
  // Towing hooks
  b.box(hull, 'Mat_Metal', 0.1, 0.1, 0.22, 0.46, 0.86, -2.5, 0, 0, 0, 0);
  b.box(hull, 'Mat_Metal', 0.1, 0.1, 0.22, -0.46, 0.86, -2.5, 0, 0, 0, 0);

  // Signature BT-7 conical turret with 45 mm 20-K + coax DT
  const { turret } = addTurret(b, hull, {
    name: 'turret',
    barrelName: 'barrel',
    x: 0,
    y: 1.58,
    z: -0.22,
    rBottom: 0.74,
    rTop: 0.42,
    height: 0.56,
    gunLen: 1.78,
    gunR: 0.055,
    mantlet: true,
    bustle: { w: 0.72, h: 0.34, d: 0.5, z: 0.54 },
    cupola: { r: 0.23, h: 0.1, x: 0.16, z: 0.12 },
    coax: true,
    muzzleBrake: true,
  });
  // Turret side grab rails
  b.box(turret, 'Mat_Dark', 0.05, 0.05, 0.62, 0.56, 0.3, 0.1, 0, 0, 0, 0);
  b.box(turret, 'Mat_Dark', 0.05, 0.05, 0.62, -0.56, 0.3, 0.1, 0, 0, 0, 0);
  b.star(turret, 0, 0.74, 0.05, 0.13, true, 0);

  void spec;
  return b.root;
}

// ============================================================================
// T-28 — medium three-turret infantry tank
// ============================================================================
function buildT28(spec: GroundVehicleSpec): THREE.Group {
  const b = makeBuilder('t28');
  const hull = b.node('hull');

  // 12 small road wheels per side in six bogie pairs + 4 return rollers
  const bogieCenters = [-2.0, -1.2, -0.4, 0.4, 1.2, 2.0];
  const wheelZ: number[] = [];
  const bogiePairs: { z: number; halfGap: number; beamY: number }[] = [];
  for (const cz of bogieCenters) {
    wheelZ.push(cz - 0.18, cz + 0.18);
    bogiePairs.push({ z: cz, halfGap: 0.18, beamY: 0.62 });
  }
  addTracks(b, hull, {
    halfTrackWidth: 1.13,
    trackWidth: 0.36,
    length: 6.1,
    height: 0.8,
    clearance: 0.02,
    wheelRadius: 0.27,
    wheelY: 0.38,
    wheelZ,
    bogiePairs,
    returnRollers: [
      { z: -1.65, r: 0.11, y: 0.68 },
      { z: -0.55, r: 0.11, y: 0.68 },
      { z: 0.55, r: 0.11, y: 0.68 },
      { z: 1.65, r: 0.11, y: 0.68 },
    ],
    sprocket: { z: -2.72, r: 0.34, y: 0.56 },
    idler: { z: 2.72, r: 0.32, y: 0.52 },
  });

  // Two-tier hull: lower tub + wide upper superstructure
  b.box(hull, 'Mat_BodyBottom', 1.86, 0.74, 5.5, 0, 1.03, 0.0, 0, 0, 0, 0.07);
  b.box(hull, 'Mat_BodyTop', 1.9, 0.55, 5.7, 0, 1.66, 0.02, 0, 0, 0, 0.07);
  // Sloped glacis plate + lower front plate
  b.box(hull, 'Mat_BodyTop', 1.86, 0.22, 1.35, 0, 1.56, -2.92, -0.55, 0, 0, 0.04);
  b.box(hull, 'Mat_BodyBottom', 1.86, 0.2, 0.8, 0, 1.02, -2.74, 0.35, 0, 0, 0.04);
  // Driver's protruding hood with vision slit
  b.box(hull, 'Mat_BodyTop', 0.66, 0.34, 0.78, 0.4, 2.03, -2.5, 0, 0, 0, 0.05);
  b.box(hull, 'Mat_Dark', 0.34, 0.07, 0.08, 0.4, 2.08, -2.88, 0, 0, 0, 0);
  // Headlight
  b.cylinder(hull, 'Mat_Metal', 0.11, 0.11, 0.12, 10, -0.55, 1.95, -3.0, Math.PI / 2);
  b.cylinder(hull, 'Mat_Glass', 0.085, 0.085, 0.03, 10, -0.55, 1.95, -3.07, Math.PI / 2);
  // Engine deck with louvres + twin exhausts
  addEngineDeck(b, hull, 1.7, 1.95, 1.95, 1.45, 5);
  b.cylinder(hull, 'Mat_Exhaust', 0.085, 0.085, 1.0, 8, 1.02, 1.78, 2.2, Math.PI / 2);
  b.cylinder(hull, 'Mat_Exhaust', 0.085, 0.085, 1.0, 8, -1.02, 1.78, 2.2, Math.PI / 2);
  // Rear hull plate + stowage boxes over the fenders
  b.box(hull, 'Mat_BodyTop', 1.86, 0.24, 1.0, 0, 1.58, 2.9, 0.36, 0, 0, 0.04);
  for (const s of [-1, 1]) {
    b.box(hull, 'Mat_BodyBottom', 0.34, 0.26, 0.9, s * 1.13, 1.2, 1.6, 0, 0, 0, 0.04);
    b.box(hull, 'Mat_BodyTop', 0.36, 0.04, 0.9, s * 1.13, 0.92, -2.55, 0.35, 0, 0, 0.02);
  }

  // Main cylindrical turret with KT-28 howitzer (short, fat barrel)
  const { turret } = addTurret(b, hull, {
    name: 'turret',
    barrelName: 'barrel',
    x: 0,
    y: 1.95,
    z: -0.35,
    rBottom: 0.84,
    rTop: 0.8,
    height: 0.62,
    gunLen: 1.42,
    gunR: 0.082,
    mantlet: true,
    bustle: { w: 1.28, h: 0.44, d: 0.66, z: 0.78 },
    cupola: { r: 0.27, h: 0.16, x: 0.3, z: 0.12 },
    hatch: { r: 0.24, x: -0.3, z: 0.1 },
    rearBall: true,
    muzzleBrake: true,
    stars: true,
    starSize: 0.16,
    starY: 0.34,
  });
  // Turret front handholds + roof grab rail
  b.box(turret, 'Mat_Dark', 0.05, 0.05, 0.5, 0.62, 0.26, 0.12, 0, 0, 0, 0);
  b.box(turret, 'Mat_Dark', 0.05, 0.05, 0.5, -0.62, 0.26, 0.12, 0, 0, 0, 0);

  // Two forward machine-gun turrets at the hull corners
  for (const [i, sx] of [
    [2, -0.56],
    [3, 0.56],
  ] as const) {
    addTurret(b, hull, {
      name: `turret_${i}`,
      barrelName: `barrel_${i}`,
      x: sx,
      y: 1.95,
      z: -2.08,
      rBottom: 0.42,
      rTop: 0.36,
      height: 0.42,
      gunLen: 0.74,
      gunR: 0.034,
      cupola: { r: 0.15, h: 0.06, x: 0, z: 0.08 },
    });
  }

  void spec;
  return b.root;
}

// ============================================================================
// T-35 — heavy five-turret breakthrough tank
// ============================================================================
function buildT35(spec: GroundVehicleSpec): THREE.Group {
  const b = makeBuilder('t35');
  const hull = b.node('hull');

  // 8 medium road wheels per side in four bogies + 4 return rollers, 9 m hull
  const bogieCenters = [-3.2, -1.1, 1.1, 3.2];
  const wheelZ: number[] = [];
  const bogiePairs: { z: number; halfGap: number; beamY: number }[] = [];
  for (const cz of bogieCenters) {
    wheelZ.push(cz - 0.22, cz + 0.22);
    bogiePairs.push({ z: cz, halfGap: 0.22, beamY: 0.72 });
  }
  addTracks(b, hull, {
    halfTrackWidth: 1.34,
    trackWidth: 0.42,
    length: 9.0,
    height: 0.95,
    clearance: 0.03,
    wheelRadius: 0.34,
    wheelY: 0.45,
    wheelZ,
    bogiePairs,
    returnRollers: [
      { z: -2.2, r: 0.13, y: 0.8 },
      { z: -0.5, r: 0.13, y: 0.8 },
      { z: 0.5, r: 0.13, y: 0.8 },
      { z: 2.2, r: 0.13, y: 0.8 },
    ],
    sprocket: { z: -4.14, r: 0.42, y: 0.62 },
    idler: { z: 4.14, r: 0.4, y: 0.6 },
  });

  // Long two-tier hull
  b.box(hull, 'Mat_BodyBottom', 2.1, 0.72, 8.2, 0, 1.16, 0, 0, 0, 0, 0.08);
  b.box(hull, 'Mat_BodyTop', 2.14, 0.5, 8.4, 0, 1.76, 0, 0, 0, 0, 0.08);
  // Sloped glacis + lower nose plate + rear plate
  b.box(hull, 'Mat_BodyTop', 2.1, 0.24, 1.5, 0, 1.84, -4.25, -0.52, 0, 0, 0.05);
  b.box(hull, 'Mat_BodyBottom', 2.1, 0.22, 0.9, 0, 1.14, -4.02, 0.36, 0, 0, 0.05);
  b.box(hull, 'Mat_BodyTop', 2.1, 0.24, 1.4, 0, 1.78, 4.28, 0.42, 0, 0, 0.05);
  // Driver's cabin with vision slit at the front centre
  b.box(hull, 'Mat_BodyTop', 0.7, 0.36, 0.82, 0.18, 2.13, -3.72, 0, 0, 0, 0.05);
  b.box(hull, 'Mat_Dark', 0.36, 0.07, 0.08, 0.18, 2.18, -4.12, 0, 0, 0, 0);
  // Headlight on the front right
  b.cylinder(hull, 'Mat_Metal', 0.11, 0.11, 0.12, 10, 0.72, 2.08, -4.42, Math.PI / 2);
  b.cylinder(hull, 'Mat_Glass', 0.085, 0.085, 0.03, 10, 0.72, 2.08, -4.49, Math.PI / 2);
  // Side stowage boxes and track guards
  for (const s of [-1, 1]) {
    b.box(hull, 'Mat_BodyBottom', 0.36, 0.34, 1.5, s * 1.34, 1.28, 1.9, 0, 0, 0, 0.05);
    b.box(hull, 'Mat_BodyBottom', 0.36, 0.3, 1.0, s * 1.34, 1.26, -3.2, 0, 0, 0, 0.05);
  }
  // Rear engine deck + louvres
  addEngineDeck(b, hull, 1.5, 2.03, 3.72, 0.9, 4);
  // Towing hooks
  for (const s of [-1, 1]) {
    b.box(hull, 'Mat_Metal', 0.12, 0.12, 0.26, s * 0.58, 1.02, -4.4, 0, 0, 0, 0);
  }

  // Raised central tower carrying the main 76.2 mm KT-28 turret
  b.cylinder(hull, 'Mat_BodyTop', 0.9, 1.04, 0.5, 14, 0, 2.25, 0.0);
  b.cylinder(hull, 'Mat_Dark', 0.94, 0.94, 0.07, 14, 0, 2.52, 0.0);
  const { turret } = addTurret(b, hull, {
    name: 'turret',
    barrelName: 'barrel',
    x: 0,
    y: 2.52,
    z: 0.0,
    rBottom: 0.88,
    rTop: 0.84,
    height: 0.62,
    gunLen: 1.55,
    gunR: 0.082,
    mantlet: true,
    bustle: { w: 1.38, h: 0.46, d: 0.72, z: 0.84 },
    cupola: { r: 0.26, h: 0.16, x: -0.28, z: 0.16 },
    hatch: { r: 0.22, x: 0.32, z: 0.12 },
    rearBall: true,
    muzzleBrake: true,
    stars: true,
    starSize: 0.2,
    starY: 0.36,
  });
  // Handrails around the main turret
  for (const s of [-1, 1]) {
    b.box(turret, 'Mat_Dark', 0.05, 0.05, 0.55, s * 0.68, 0.28, 0.12, 0, 0, 0, 0);
  }

  // Echelon 45 mm turrets: left-front and right-rear of the main turret
  addTurret(b, hull, {
    name: 'turret_2',
    barrelName: 'barrel_2',
    x: -0.68,
    y: 2.02,
    z: -2.32,
    rBottom: 0.46,
    rTop: 0.38,
    height: 0.46,
    gunLen: 1.44,
    gunR: 0.054,
    mantlet: true,
    cupola: { r: 0.17, h: 0.07, x: 0.06, z: 0.08 },
    coax: true,
    muzzleBrake: true,
  });
  addTurret(b, hull, {
    name: 'turret_3',
    barrelName: 'barrel_3',
    x: 0.68,
    y: 2.02,
    z: 2.24,
    rBottom: 0.46,
    rTop: 0.38,
    height: 0.46,
    gunLen: 1.44,
    gunR: 0.054,
    mantlet: true,
    cupola: { r: 0.17, h: 0.07, x: -0.06, z: 0.08 },
    coax: true,
    muzzleBrake: true,
  });
  // Front-right and rear-left machine-gun turrets
  addTurret(b, hull, {
    name: 'turret_4',
    barrelName: 'barrel_4',
    x: 0.66,
    y: 2.02,
    z: -3.0,
    rBottom: 0.34,
    rTop: 0.3,
    height: 0.32,
    gunLen: 0.56,
    gunR: 0.03,
    cupola: { r: 0.12, h: 0.05, x: 0, z: 0.06 },
  });
  addTurret(b, hull, {
    name: 'turret_5',
    barrelName: 'barrel_5',
    x: -0.66,
    y: 2.02,
    z: 2.92,
    rBottom: 0.34,
    rTop: 0.3,
    height: 0.32,
    gunLen: 0.56,
    gunR: 0.03,
    cupola: { r: 0.12, h: 0.05, x: 0, z: 0.06 },
  });

  void spec;
  return b.root;
}

// ============================================================================
// GAZ-AAA (4M) — six-wheel truck with quad Maxim anti-aircraft mount
// ============================================================================
function buildGazAaa4m(spec: GroundVehicleSpec): THREE.Group {
  const b = makeBuilder('gaz_aaa_4m');
  const hull = b.node('hull');

  // Ladder frame
  b.box(hull, 'Mat_Dark', 1.32, 0.16, 5.2, 0, 0.66, 0.05, 0, 0, 0, 0.03);
  // Wheels: front single axle + two rear axles, each rear axle on dual tyres
  const axleZ = [-1.82, 1.14, 1.98];
  for (const sign of [-1, 1] as const) {
    const side: 'l' | 'r' = sign < 0 ? 'l' : 'r';
    axleZ.forEach((z, i) => {
      addWheel(b, hull, `road_wheel_${side}_${i}`, sign * 0.8, 0.42, z, 0.42, i === 0 ? 0.22 : 0.34, i > 0);
    });
    // Axle beams
    b.box(hull, 'Mat_Dark', 1.5, 0.09, 0.09, 0, 0.42, -1.82, 0, 0, 0, 0);
    b.box(hull, 'Mat_Dark', 1.42, 0.1, 0.1, 0, 0.42, 1.14, 0, 0, 0, 0);
    b.box(hull, 'Mat_Dark', 1.42, 0.1, 0.1, 0, 0.42, 1.98, 0, 0, 0, 0);
    // Front fenders + running boards + rear mudguards
    b.box(hull, 'Mat_BodyTop', 0.36, 0.05, 1.0, sign * 0.84, 0.9, -1.82, 0, 0, 0, 0.02);
    b.box(hull, 'Mat_BodyBottom', 0.34, 0.05, 0.6, sign * 0.86, 0.86, -1.15, -0.35, 0, 0, 0.02);
    b.box(hull, 'Mat_BodyBottom', 0.38, 0.05, 1.38, sign * 0.84, 0.92, 1.56, 0, 0, 0, 0.02);
    // Side stowage / fuel tanks under the bed
    b.box(hull, 'Mat_BodyBottom', 0.28, 0.26, 0.72, sign * 0.92, 0.76, 0.1, 0, 0, 0, 0.04);
    // Cab side windows + door handles
    b.box(hull, 'Mat_Glass', 0.03, 0.34, 0.62, sign * 0.79, 1.72, -0.35, 0, 0, 0, 0.01);
    b.box(hull, 'Mat_Dark', 0.04, 0.05, 0.14, sign * 0.8, 1.42, -0.06, 0, 0, 0, 0);
  }

  // Long hood with radiator grille
  b.box(hull, 'Mat_BodyTop', 1.24, 0.62, 1.5, 0, 1.14, -1.58, 0, 0, 0, 0.06);
  b.box(hull, 'Mat_BodyBottom', 1.16, 0.56, 0.1, 0, 1.14, -2.35, 0, 0, 0, 0.02);
  for (let i = 0; i < 6; i++) {
    b.box(hull, 'Mat_Metal', 0.92, 0.045, 0.06, 0, 0.92 + i * 0.085, -2.4, 0, 0, 0, 0);
  }
  // Radiator filler cap + engine side louvres
  b.cylinder(hull, 'Mat_Metal', 0.07, 0.07, 0.09, 8, 0, 1.49, -2.15);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      b.box(hull, 'Mat_Dark', 0.03, 0.045, 0.8, s * 0.63, 1.02 + i * 0.1, -1.5, 0, 0, 0, 0);
    }
  }
  // Front bumper, headlights and fender-mounted marker lights
  b.box(hull, 'Mat_Dark', 1.74, 0.1, 0.09, 0, 0.72, -2.44, 0, 0, 0, 0.02);
  for (const s of [-1, 1]) {
    b.cylinder(hull, 'Mat_Metal', 0.12, 0.12, 0.13, 10, s * 0.62, 1.08, -2.38, Math.PI / 2);
    b.cylinder(hull, 'Mat_Glass', 0.095, 0.095, 0.03, 10, s * 0.62, 1.08, -2.45, Math.PI / 2);
    b.box(hull, 'Mat_Metal', 0.04, 0.3, 0.04, s * 0.62, 0.9, -2.36, 0, 0, 0, 0);
  }

  // Enclosed cab with canvas roof, sloped windshield and doors
  b.box(hull, 'Mat_BodyTop', 1.55, 0.78, 1.15, 0, 1.52, -0.35, 0, 0, 0, 0.07);
  b.box(hull, 'Mat_BodyBottom', 1.64, 0.08, 1.24, 0, 1.95, -0.35, 0, 0, 0, 0.03);
  b.box(hull, 'Mat_Glass', 1.32, 0.36, 0.04, 0, 1.7, -0.94, 0.14, 0, 0, 0.01);
  b.box(hull, 'Mat_BodyBottom', 1.4, 0.34, 0.06, 0, 1.53, -0.92, 0, 0, 0, 0.02);
  // Cab roof visor
  b.box(hull, 'Mat_BodyBottom', 1.5, 0.04, 0.22, 0, 1.93, -1.0, -0.25, 0, 0, 0.01);

  // Cargo bed with drop sides, benches and tailgate
  b.box(hull, 'Mat_BodyBottom', 1.9, 0.1, 2.72, 0, 1.04, 1.15, 0, 0, 0, 0.03);
  b.box(hull, 'Mat_BodyTop', 0.07, 0.44, 2.72, 0.93, 1.3, 1.15, 0, 0, 0, 0.02);
  b.box(hull, 'Mat_BodyTop', 0.07, 0.44, 2.72, -0.93, 1.3, 1.15, 0, 0, 0, 0.02);
  b.box(hull, 'Mat_BodyTop', 1.9, 0.44, 0.07, 0, 1.3, -0.19, 0, 0, 0, 0.02);
  b.box(hull, 'Mat_BodyTop', 1.9, 0.44, 0.07, 0, 1.3, 2.5, 0, 0, 0, 0.02);
  for (const s of [-1, 1]) {
    b.box(hull, 'Mat_Leather', 0.24, 0.07, 2.2, s * 0.76, 1.27, 1.2, 0, 0, 0, 0.02);
    b.box(hull, 'Mat_BodyBottom', 0.06, 0.2, 0.5, s * 0.9, 1.1, 2.3, 0, 0, 0, 0); // side ribs
    b.box(hull, 'Mat_BodyBottom', 0.06, 0.2, 0.5, s * 0.9, 1.1, 0.0, 0, 0, 0, 0);
  }
  // Spare wheel tucked behind the cab
  b.cylinder(hull, 'Mat_Tire', 0.34, 0.34, 0.2, 14, -0.6, 1.32, -0.15, Math.PI / 2);

  // ---- Quad Maxim 4M anti-aircraft mount in the bed ----------------------
  const turret = b.node('turret', 0, 1.1, 0.92);
  hull.remove(turret);
  hull.add(turret);
  // Pedestal, turntable and trunnion brackets
  b.cylinder(turret, 'Mat_BodyBottom', 0.24, 0.3, 0.38, 12, 0, 0.19, 0);
  b.cylinder(turret, 'Mat_Dark', 0.52, 0.52, 0.07, 16, 0, 0.41, 0);
  b.box(turret, 'Mat_BodyBottom', 0.5, 0.26, 0.26, 0, 0.56, 0, 0, 0, 0, 0.03);
  for (const s of [-1, 1]) {
    b.box(turret, 'Mat_Dark', 0.07, 0.42, 0.2, s * 0.26, 0.72, 0, 0, 0, 0, 0.02);
    // Ammunition boxes flanking the mount
    b.box(turret, 'Mat_BodyBottom', 0.28, 0.26, 0.42, s * 0.68, 0.5, 0.1, 0, 0, 0, 0.03);
  }

  // Elevating cradle: gun shield, four water-cooled Maxim barrels, sights, seat
  const cradle = b.node('barrel', 0, 0.78, 0);
  turret.remove(cradle);
  turret.add(cradle);
  // Shield with center notch rows
  b.box(cradle, 'Mat_BodyTop', 1.3, 0.62, 0.045, 0, 0.06, -0.42, -0.1, 0, 0, 0.015);
  b.box(cradle, 'Mat_BodyBottom', 1.34, 0.07, 0.05, 0, 0.38, -0.425, -0.1, 0, 0, 0.015);
  // Cradle tray + rear cocking handles
  b.box(cradle, 'Mat_BodyBottom', 0.52, 0.14, 0.86, 0, -0.04, 0.1, 0, 0, 0, 0.03);
  // Four Maxim barrels in a 2x2 battery
  const offsets: [number, number][] = [
    [-0.1, 0.05],
    [0.1, 0.05],
    [-0.1, -0.075],
    [0.1, -0.075],
  ];
  offsets.forEach(([ox, oy], i) => {
    const gun = new THREE.Group();
    gun.name = `gun_barrel_${i + 1}`;
    gun.position.set(ox, oy, 0);
    cradle.add(gun);
    // Water-cooling jacket
    b.cylinder(gun, 'Mat_BodyBottom', 0.046, 0.046, 0.66, 10, 0, 0, -0.12, Math.PI / 2);
    // Perforated muzzle sleeve + barrel
    b.cylinder(gun, 'Mat_Dark', 0.032, 0.032, 0.55, 8, 0, 0, -0.7, Math.PI / 2);
    b.cylinder(gun, 'Mat_Metal', 0.044, 0.044, 0.12, 8, 0, 0, -0.52, Math.PI / 2);
    // Rear receiver + cocking handle
    b.box(gun, 'Mat_Dark', 0.075, 0.1, 0.26, 0, 0, 0.34, 0, 0, 0, 0.015);
    b.cylinder(gun, 'Mat_Metal', 0.018, 0.018, 0.14, 6, ox < 0 ? -0.06 : 0.06, 0, 0.44, 0, 0, Math.PI / 2);
  });
  // Ring sight mast + gunner seat
  b.box(cradle, 'Mat_Metal', 0.03, 0.34, 0.03, 0.34, 0.3, -0.2, 0, 0, 0, 0);
  b.torus(cradle, 'Mat_Metal', 0.1, 0.018, 0.34, 0.48, -0.2, Math.PI / 2);
  b.cylinder(cradle, 'Mat_Leather', 0.15, 0.15, 0.06, 10, 0, -0.22, 0.6);
  b.box(cradle, 'Mat_Leather', 0.28, 0.26, 0.05, 0, -0.1, 0.74, 0, 0, 0, 0.02);
  b.box(cradle, 'Mat_Dark', 0.06, 0.3, 0.06, 0, -0.32, 0.62, 0, 0, 0, 0);

  void spec;
  return b.root;
}

export function buildProceduralGroundVehicle(spec: GroundVehicleSpec): THREE.Group {
  let root: THREE.Group;
  if (spec.proceduralModel === 'bt7') root = buildBt7(spec);
  else if (spec.proceduralModel === 't28') root = buildT28(spec);
  else if (spec.proceduralModel === 't35') root = buildT35(spec);
  else if (spec.proceduralModel === 'gaz_aaa_4m') root = buildGazAaa4m(spec);
  else throw new Error(`No procedural ground model for spec ${spec.id}`);
  return paintGroundVehicle(root);
}

const groundTemplateCache = new Map<string, THREE.Group>();

/**
 * Cached blueprint for a ground vehicle. Callers must `.clone(true)` before
 * adding it to the scene (GroundVehicleEntity does this for them).
 */
export function getProceduralGroundTemplate(spec: GroundVehicleSpec): THREE.Group | null {
  if (!spec.proceduralModel) return null;
  const key = `${spec.id}:${spec.proceduralModel}`;
  let tpl = groundTemplateCache.get(key);
  if (!tpl) {
    tpl = buildProceduralGroundVehicle(spec);
    groundTemplateCache.set(key, tpl);
  }
  return tpl;
}
