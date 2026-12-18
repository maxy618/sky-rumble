import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AircraftSpec } from '../data/aircraft';
import { LiverySpec } from '../data/liveries';

/**
 * Procedural toy-low-poly Soviet Rank I fighters.
 *
 * The models follow the same blueprint conventions as the I-16 GLB:
 *  - every articulated part is a node named fuselage / wing_l / tail_v / ...
 *  - meshes carry materials whose names select a livery colour
 *  - the propeller exposes prop_blade_1 / prop_blade_-1 / prop_blur
 * so AircraftEntity builds, articulates, detaches and outlines them without
 * any special-casing.
 */

export type MatName =
  | 'Mat_BodyTop'
  | 'Mat_BodyBottom'
  | 'Mat_Accent'
  | 'Mat_StarRed'
  | 'Mat_StarBorder'
  | 'Mat_Dark'
  | 'Mat_Metal'
  | 'Mat_Tire'
  | 'Mat_Glass'
  | 'Mat_Exhaust'
  | 'Mat_Leather'
  | 'Mat_PropTip'
  | 'Mat_NavGreen'
  | 'Mat_NavRed';

const FIXED_COLORS: Partial<Record<MatName, number>> = {
  Mat_Dark: 0x2b323a,
  Mat_Metal: 0x9aa6ad,
  Mat_Tire: 0x22262a,
  Mat_Exhaust: 0x4a3f37,
  Mat_Leather: 0x6b4426,
  Mat_PropTip: 0xe0bb4a,
  Mat_NavGreen: 0x3fbf6a,
  Mat_NavRed: 0xd8433a,
};

function makeLiveryMaterial(name: MatName): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    name,
    color: FIXED_COLORS[name] ?? 0xffffff,
    roughness: name === 'Mat_Metal' ? 0.35 : 0.72,
    metalness: name === 'Mat_Metal' ? 0.35 : 0.04,
  });
  m.flatShading = false;
  return m;
}

export function deform(geo: THREE.BufferGeometry, fn: (p: THREE.Vector3) => void): THREE.BufferGeometry {
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    fn(v);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

export function rounded(w: number, h: number, d: number, r = 0.08): THREE.BufferGeometry {
  return new RoundedBoxGeometry(w, h, d, 2, Math.min(r, Math.min(w, h, d) * 0.45));
}

export class ModelBuilder {
  public readonly root = new THREE.Group();
  private readonly mats = new Map<MatName, THREE.MeshStandardMaterial>();

  public mat(name: MatName): THREE.MeshStandardMaterial {
    let m = this.mats.get(name);
    if (!m) {
      m = makeLiveryMaterial(name);
      this.mats.set(name, m);
    }
    return m;
  }

  public node(name: string, x = 0, y = 0, z = 0): THREE.Group {
    const g = new THREE.Group();
    g.name = name;
    g.position.set(x, y, z);
    this.root.add(g);
    return g;
  }

  public addGeo(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: MatName): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, this.mat(mat));
    parent.add(mesh);
    return mesh;
  }

  public box(
    parent: THREE.Object3D,
    mat: MatName,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    radius = 0.02,
  ): THREE.Mesh {
    const geo = radius > 0 ? rounded(w, h, d, radius) : new THREE.BoxGeometry(w, h, d);
    if (rx) geo.rotateX(rx);
    if (ry) geo.rotateY(ry);
    if (rz) geo.rotateZ(rz);
    geo.translate(x, y, z);
    return this.addGeo(parent, geo, mat);
  }

  public cylinder(
    parent: THREE.Object3D,
    mat: MatName,
    rTop: number,
    rBottom: number,
    height: number,
    segs: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ): THREE.Mesh {
    const geo = new THREE.CylinderGeometry(rTop, rBottom, height, segs);
    if (rx) geo.rotateX(rx);
    if (ry) geo.rotateY(ry);
    if (rz) geo.rotateZ(rz);
    geo.translate(x, y, z);
    return this.addGeo(parent, geo, mat);
  }

  public sphere(
    parent: THREE.Object3D,
    mat: MatName,
    r: number,
    x: number,
    y: number,
    z: number,
    sx = 1,
    sy = 1,
    sz = 1,
  ): THREE.Mesh {
    const geo = new THREE.SphereGeometry(r, 12, 8);
    geo.scale(sx, sy, sz);
    geo.translate(x, y, z);
    return this.addGeo(parent, geo, mat);
  }

  public torus(
    parent: THREE.Object3D,
    mat: MatName,
    radius: number,
    tube: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ): THREE.Mesh {
    const geo = new THREE.TorusGeometry(radius, tube, 6, 16);
    if (rx) geo.rotateX(rx);
    if (ry) geo.rotateY(ry);
    if (rz) geo.rotateZ(rz);
    geo.translate(x, y, z);
    return this.addGeo(parent, geo, mat);
  }

  /**
   * Flip every triangle's winding. A left wing panel maps its span to a
   * negative X delta, which mirrors the geometry: without this the panel is
   * inside-out and backface culling eats its top surface.
   */
  public flipWinding(geo: THREE.BufferGeometry): void {
    const index = geo.index;
    if (index) {
      const arr = index.array;
      for (let i = 0; i < arr.length; i += 3) {
        const tmp = arr[i + 1];
        arr[i + 1] = arr[i + 2];
        arr[i + 2] = tmp;
      }
      index.needsUpdate = true;
      return;
    }
    for (const attr of [geo.attributes.position, geo.attributes.normal]) {
      if (!attr) continue;
      const arr = attr.array;
      for (let i = 0; i + 2 < attr.count; i += 3) {
        for (let k = 0; k < 3; k++) {
          const tmp = arr[(i + 1) * 3 + k];
          arr[(i + 1) * 3 + k] = arr[(i + 2) * 3 + k];
          arr[(i + 2) * 3 + k] = tmp;
        }
      }
      attr.needsUpdate = true;
    }
  }

  /** Tapered, swept, dihedral wing/fin panel with a true flat-shaded box topology. */
  public panel(
    parent: THREE.Object3D,
    mat: MatName,
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    chord0: number,
    chord1: number,
    thick: number,
  ): THREE.Mesh {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    deform(geo, (p) => {
      const u = p.x + 0.5;
      const chord = chord0 + (chord1 - chord0) * u;
      p.set(
        x0 + (x1 - x0) * u,
        y0 + (y1 - y0) * u + p.y * thick,
        z0 + (z1 - z0) * u + p.z * chord,
      );
    });
    if (x1 < x0) {
      this.flipWinding(geo);
      geo.computeVertexNormals();
    }
    return this.addGeo(parent, geo, mat);
  }

  public beam(
    parent: THREE.Object3D,
    mat: MatName,
    a: THREE.Vector3,
    b: THREE.Vector3,
    radius: number,
  ): THREE.Mesh {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    const geo = new THREE.CylinderGeometry(radius, radius, len, 6);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    const m = new THREE.Mesh(geo, this.mat(mat));
    m.quaternion.copy(q);
    m.position.copy(a).addScaledVector(dir, len * 0.5);
    parent.add(m);
    return m;
  }

  public star(
    parent: THREE.Object3D,
    cx: number,
    cy: number,
    cz: number,
    size: number,
    up = true,
    rotY = 0,
  ): void {
    const outer = size;
    const inner = size * 0.42;
    const shape = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 === 0 ? outer : inner;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    }
    shape.closePath();
    const border = new THREE.ShapeGeometry(shape, 1);
    border.scale(1.22, 1.22, 1);
    border.rotateX(up ? -Math.PI / 2 : Math.PI / 2);
    border.rotateY(rotY);
    border.translate(cx, cy + (up ? 0.002 : -0.002), cz);
    this.addGeo(parent, border, 'Mat_StarBorder');
    const face = new THREE.ShapeGeometry(shape, 1);
    face.rotateX(up ? -Math.PI / 2 : Math.PI / 2);
    face.rotateY(rotY);
    face.translate(cx, cy + (up ? 0.004 : -0.004), cz);
    this.addGeo(parent, face, 'Mat_StarRed');
  }

  /** Radial-engine face: ring, crankcase and nine protruding cylinder heads. */
  public radialEngine(x: number, y: number, z: number, radius: number): void {
    this.cylinder(this.root, 'Mat_Dark', radius * 0.72, radius * 0.72, 0.42, 14, x, y, z, Math.PI / 2);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const cx = x + Math.cos(a) * radius * 0.82;
      const cy = y + Math.sin(a) * radius * 0.82;
      this.cylinder(this.root, 'Mat_Metal', 0.105, 0.105, 0.5, 8, cx, cy, z - 0.08, Math.PI / 2);
      this.box(this.root, 'Mat_Dark', 0.12, 0.12, 0.16, cx, cy, z - 0.36, 0, 0, 0, 0.02);
    }
    this.cylinder(this.root, 'Mat_Dark', radius * 0.58, radius * 0.58, 0.06, 14, x, y, z - 0.24, Math.PI / 2);
  }

  public propeller(z: number, y: number, bladeLength: number, hubRadius: number): void {
    const prop = this.node('propeller', 0, y, z);
    const blade = new THREE.Group();
    blade.name = 'prop_blade_1';
    const bladeGeo = new THREE.BoxGeometry(0.085, bladeLength, 0.028);
    bladeGeo.rotateY(0.32); // blade pitch
    bladeGeo.translate(0, bladeLength * 0.5 + 0.07, 0);
    const bm = this.addGeo(blade, bladeGeo, 'Mat_Dark');
    bm.castShadow = false;
    const tipGeo = new THREE.BoxGeometry(0.09, 0.13, 0.032);
    tipGeo.rotateY(0.32);
    tipGeo.translate(0, bladeLength + 0.1, 0);
    this.addGeo(blade, tipGeo, 'Mat_PropTip');
    prop.add(blade);
    const mirror = blade.clone(true);
    mirror.name = 'prop_blade_-1';
    mirror.rotation.z = Math.PI;
    prop.add(mirror);
    this.cylinder(prop, 'Mat_Metal', hubRadius * 0.55, hubRadius * 0.8, 0.24, 12, 0, 0, 0.08, Math.PI / 2);
    const blur = this.node('prop_blur', 0, y, z);
    // Replaced by the shared prop-blur disc in the blueprint builder.
    this.addGeo(blur, new THREE.CircleGeometry(bladeLength + 0.12, 24), 'Mat_Glass');
  }
}

function makeBuilder(spec: AircraftSpec): ModelBuilder {
  const b = new ModelBuilder();
  b.root.name = `proc_${spec.proceduralModel}`;
  return b;
}

/** I-153 "Chaika": gull upper wing, stubby radial nose, open cockpit. */
function buildI153(spec: AircraftSpec): THREE.Group {
  const b = makeBuilder(spec);

  // ---- Fuselage ----------------------------------------------------------
  const fuselage = b.node('fuselage');
  const body = rounded(0.96, 1.02, 4.2, 0.2);
  deform(body, (p) => {
    // taper toward the tail; belly keeps a slight boat-hull curve
    const t = (p.z + 2.1) / 4.2;
    const s = 1 - 0.34 * t * t;
    p.x *= s;
    p.y = p.y * (1 - 0.22 * t * t) + 0.05 * t;
  });
  body.translate(0, 0.02, -0.25);
  b.addGeo(fuselage, body, 'Mat_BodyTop');

  // Tail cone + belly pan
  const tailCone = new THREE.CylinderGeometry(0.16, 0.42, 1.55, 10);
  tailCone.rotateX(Math.PI / 2);
  tailCone.scale(1, 0.92, 1);
  tailCone.translate(0, 0.09, 2.38);
  b.addGeo(fuselage, tailCone, 'Mat_BodyTop');
  b.box(fuselage, 'Mat_BodyBottom', 0.62, 0.18, 0.75, 0, -0.38, 0.55, 0, 0, 0, 0.05);

  // Cowling: barrel, front lip and cooling-gill ring
  const cowl = new THREE.CylinderGeometry(0.63, 0.55, 1.35, 14);
  cowl.rotateX(Math.PI / 2);
  cowl.translate(0, 0.03, -2.33);
  b.addGeo(fuselage, cowl, 'Mat_BodyTop');
  b.torus(fuselage, 'Mat_Accent', 0.615, 0.045, 0, 0.03, -2.99);
  b.torus(fuselage, 'Mat_Metal', 0.52, 0.03, 0, 0.03, -3.04);
  b.radialEngine(0, 0.03, -2.86, 0.63);

  // Exhaust stubs
  for (let i = 0; i < 3; i++) {
    for (const s of [-1, 1]) {
      b.box(fuselage, 'Mat_Exhaust', 0.13, 0.09, 0.34, s * 0.5, -0.28, -2.55 + i * 0.34, 0, 0, 0, 0.02);
    }
  }

  // Cockpit opening, leather coaming and headrest fairing
  b.box(fuselage, 'Mat_Dark', 0.68, 0.1, 0.86, 0, 0.54, 0.38, 0, 0, 0, 0.06);
  b.box(fuselage, 'Mat_Leather', 0.78, 0.09, 0.12, 0, 0.6, 0.78, 0, 0, 0, 0.04);
  b.box(fuselage, 'Mat_Leather', 0.78, 0.09, 0.12, 0, 0.6, -0.03, 0, 0, 0, 0.04);
  b.box(fuselage, 'Mat_Leather', 0.1, 0.09, 0.82, -0.38, 0.6, 0.38, 0, 0, 0, 0.04);
  b.box(fuselage, 'Mat_Leather', 0.1, 0.09, 0.82, 0.38, 0.6, 0.38, 0, 0, 0, 0.04);
  b.box(fuselage, 'Mat_BodyTop', 0.42, 0.24, 0.55, 0, 0.56, 0.98, 0, 0, 0, 0.09);
  // Headrest fairing blending into the turtledeck
  b.box(fuselage, 'Mat_BodyTop', 0.3, 0.16, 0.7, 0, 0.6, 1.38, -0.08, 0, 0, 0.06);

  // Tailwheel strut (fixed)
  const gearTail = b.node('gear_tail', 0, -0.22, 2.62);
  b.beam(gearTail, 'Mat_Metal', new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -0.34, 0.14), 0.035);
  b.cylinder(gearTail, 'Mat_Tire', 0.13, 0.13, 0.09, 10, 0, -0.36, 0.16, 0, 0, Math.PI / 2);

  // ---- Wings -------------------------------------------------------------
  const wingL = b.node('wing_l');
  const wingR = b.node('wing_r');
  for (const [wing, s] of [[wingL, -1], [wingR, 1]] as const) {
    // Upper gull wing: inner panel droops, outer panel lifts toward the tip.
    b.panel(wing, 'Mat_BodyTop', s * 0.42, 0.36, -0.35, s * 1.55, 0.16, -0.32, 1.58, 1.42, 0.15);
    b.panel(wing, 'Mat_BodyTop', s * 1.55, 0.16, -0.32, s * 4.98, 0.36, -0.16, 1.42, 0.92, 0.12);
    // Lower wing
    b.panel(wing, 'Mat_BodyTop', s * 0.34, -0.32, -0.42, s * 3.16, -0.2, -0.3, 1.3, 0.92, 0.13);
    // Wingtip nav light
    b.box(wing, s < 0 ? 'Mat_NavRed' : 'Mat_NavGreen', 0.16, 0.1, 0.22, s * 4.96, 0.37, -0.16, 0, 0, 0, 0.03);
    // Red star on the upper wing
    b.star(wing, s * 2.9, 0.29, -0.42, 0.36, true, s < 0 ? Math.PI : 0);
    // Interplane N-struts. Endpoints sit on the actual wing surfaces (upper
    // y≈0.17 at x=1.9, lower y≈-0.30; z follows the wing chord) and the
    // diagonals make them read as a braced bay instead of floating rods.
    const u1 = new THREE.Vector3(s * 1.9, 0.17, -0.43);
    const l1 = new THREE.Vector3(s * 1.9, -0.30, -0.42);
    const u2 = new THREE.Vector3(s * 3.35, 0.21, -0.40);
    const l2 = new THREE.Vector3(s * 3.35, -0.25, -0.39);
    b.beam(wing, 'Mat_Metal', u1.clone().add(new THREE.Vector3(0, 0.03, 0)), l1.clone().add(new THREE.Vector3(0, -0.03, 0)), 0.036);
    b.beam(wing, 'Mat_Metal', u2.clone().add(new THREE.Vector3(0, 0.03, 0)), l2.clone().add(new THREE.Vector3(0, -0.03, 0)), 0.034);
    b.beam(wing, 'Mat_Metal', u1, l2, 0.024);
    b.beam(wing, 'Mat_Metal', u2, l1, 0.024);
    // Cabane struts: fuselage roof (y≈0.54) to the upper wing centre section.
    b.beam(wing, 'Mat_Metal', new THREE.Vector3(s * 0.55, 0.34, -0.48), new THREE.Vector3(s * 0.55, 0.54, -0.40), 0.036);
    // Rigging wires
    b.beam(wing, 'Mat_Dark', new THREE.Vector3(s * 0.5, 0.3, -1.0), new THREE.Vector3(s * 3.2, 0.3, -0.62), 0.012);
    b.beam(wing, 'Mat_Dark', new THREE.Vector3(s * 0.5, 0.3, 0.25), new THREE.Vector3(s * 3.2, 0.3, -0.35), 0.012);
    // Bomb pylon welded to the lower wing (top flush with its underside)
    b.box(wing, 'Mat_Dark', 0.14, 0.18, 0.44, s * 1.85, -0.38, -0.42, 0, 0, 0, 0.02);
  }

  const aileronL = b.node('aileron_l', -2.9, 0.26, 0.05);
  b.panel(aileronL, 'Mat_BodyTop', 0, 0, 0, -1.9, 0, 0, 0.72, 0.6, 0.08);
  const aileronR = b.node('aileron_r', 2.9, 0.26, 0.05);
  b.panel(aileronR, 'Mat_BodyTop', 0, 0, 0, 1.9, 0, 0, 0.72, 0.6, 0.08);
  const flapL = b.node('flap_l', -1.3, 0.05, 0.42);
  b.panel(flapL, 'Mat_BodyTop', 0, 0, 0, -1.0, 0, 0, 0.55, 0.5, 0.06);
  const flapR = b.node('flap_r', 1.3, 0.05, 0.42);
  b.panel(flapR, 'Mat_BodyTop', 0, 0, 0, 1.0, 0, 0, 0.55, 0.5, 0.06);

  // Move control-surface pivot nodes into the wing part hierarchy so they
  // follow a detached wing instead of floating in place.
  wingL.add(aileronL, flapL);
  wingR.add(aileronR, flapR);
  aileronL.position.set(-2.9, 0.3, 0.06);
  aileronR.position.set(2.9, 0.3, 0.06);
  flapL.position.set(-1.3, 0.12, 0.45);
  flapR.position.set(1.3, 0.12, 0.45);

  // ---- Tail --------------------------------------------------------------
  const tailHL = b.node('tail_h_l');
  b.panel(tailHL, 'Mat_BodyTop', -0.12, 0.14, 2.42, -1.55, 0.22, 2.55, 0.86, 0.6, 0.08);
  b.beam(tailHL, 'Mat_Metal', new THREE.Vector3(-0.5, 0.12, 2.5), new THREE.Vector3(-0.5, -0.22, 2.56), 0.028);
  const tailHR = b.node('tail_h_r');
  b.panel(tailHR, 'Mat_BodyTop', 0.12, 0.14, 2.42, 1.55, 0.22, 2.55, 0.86, 0.6, 0.08);
  b.beam(tailHR, 'Mat_Metal', new THREE.Vector3(0.5, 0.12, 2.5), new THREE.Vector3(0.5, -0.22, 2.56), 0.028);
  const elevatorL = b.node('elevator_l', -0.95, 0.15, 2.92);
  b.panel(elevatorL, 'Mat_BodyTop', 0, 0, 0, -0.62, 0, 0, 0.5, 0.44, 0.06);
  const elevatorR = b.node('elevator_r', 0.95, 0.15, 2.92);
  b.panel(elevatorR, 'Mat_BodyTop', 0, 0, 0, 0.62, 0, 0, 0.5, 0.44, 0.06);
  tailHL.add(elevatorL);
  tailHR.add(elevatorR);

  const tailV = b.node('tail_v');
  const fin = new THREE.Shape();
  fin.moveTo(2.35, 0.18);
  fin.lineTo(2.95, 0.18);
  fin.lineTo(3.06, 1.28);
  fin.lineTo(2.62, 1.36);
  fin.closePath();
  const finGeo = new THREE.ExtrudeGeometry(fin, { depth: 0.08, bevelEnabled: false });
  finGeo.rotateY(0);
  finGeo.translate(0, 0, 0);
  // Shape is authored in (z, y); map to the aircraft's Z/Y plane. The mapping
  // swaps X and Z, so the extruded solid comes out inside-out without a flip.
  deform(finGeo, (p) => {
    const z = p.x;
    const y = p.y;
    p.set(p.z - 0.04 - 0.1, y, z);
  });
  b.flipWinding(finGeo);
  finGeo.computeVertexNormals();
  b.addGeo(tailV, finGeo, 'Mat_BodyTop');
  const rudder = b.node('rudder', 0, 0.55, 3.03);
  const rudGeo = new THREE.BoxGeometry(0.07, 0.78, 0.42);
  rudGeo.translate(0, 0.02, 0.1);
  b.addGeo(rudder, rudGeo, 'Mat_BodyTop');
  tailV.add(rudder);

  // ---- Landing gear ------------------------------------------------------
  // Gear leg starts ON the lower wing (y≈-0.30, z≈-0.42) and reaches the
  // same tyre bottom as groundContact.mainBottomY (-1.33), so wheels never
  // hang in mid-air or bury the wing.
  const gearL = b.node('gear_l', -1.5, -0.30, -0.42);
  b.beam(gearL, 'Mat_Metal', new THREE.Vector3(0, 0, 0), new THREE.Vector3(-0.16, -0.73, 0.06), 0.05);
  b.beam(gearL, 'Mat_Metal', new THREE.Vector3(0.05, 0, -0.18), new THREE.Vector3(-0.12, -0.70, 0.02), 0.035);
  b.cylinder(gearL, 'Mat_Tire', 0.3, 0.3, 0.16, 14, -0.16, -0.73, 0.08, 0, 0, Math.PI / 2);
  b.cylinder(gearL, 'Mat_Metal', 0.11, 0.11, 0.2, 10, -0.16, -0.73, 0.08, 0, 0, Math.PI / 2);
  b.box(gearL, 'Mat_BodyTop', 0.34, 0.4, 0.06, -0.16, -0.56, -0.02, 0, 0, 0, 0.08);
  const gearR = b.node('gear_r', 1.5, -0.30, -0.42);
  b.beam(gearR, 'Mat_Metal', new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.16, -0.73, 0.06), 0.05);
  b.beam(gearR, 'Mat_Metal', new THREE.Vector3(-0.05, 0, -0.18), new THREE.Vector3(0.12, -0.70, 0.02), 0.035);
  b.cylinder(gearR, 'Mat_Tire', 0.3, 0.3, 0.16, 14, 0.16, -0.73, 0.08, 0, 0, Math.PI / 2);
  b.cylinder(gearR, 'Mat_Metal', 0.11, 0.11, 0.2, 10, 0.16, -0.73, 0.08, 0, 0, Math.PI / 2);
  b.box(gearR, 'Mat_BodyTop', 0.34, 0.4, 0.06, 0.16, -0.56, -0.02, 0, 0, 0, 0.08);

  // ---- Pilot & windscreen ------------------------------------------------
  // Seat the pilot slightly inside the open cockpit instead of on the deck.
  const pilot = b.node('pilot', 0, -0.08, 0);
  b.box(pilot, 'Mat_Leather', 0.36, 0.42, 0.3, 0, 0.72, 0.52, 0, 0, 0, 0.1);
  b.sphere(pilot, 'Mat_Leather', 0.17, 0, 0.99, 0.48, 1, 1.05, 0.95);
  b.box(pilot, 'Mat_Dark', 0.28, 0.08, 0.05, 0, 0.99, 0.31, 0, 0, 0, 0.02);
  b.sphere(pilot, 'Mat_Dark', 0.07, -0.07, 1.0, 0.36, 1, 0.8, 0.6);
  b.sphere(pilot, 'Mat_Dark', 0.07, 0.07, 1.0, 0.36, 1, 0.8, 0.6);

  const windscreen = b.node('windscreen');
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xbfe4ef,
    transparent: true,
    opacity: 0.24,
    roughness: 0.12,
    metalness: 0.1,
    side: THREE.DoubleSide,
  });
  // Small sloping I-153 windscreen: a short front pane plus two side cheeks,
  // all inside the cockpit coaming instead of a tall loose square panel.
  const frontPane = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.17), glassMat);
  frontPane.rotation.x = -0.52;
  frontPane.position.set(0, 0.71, -0.11);
  windscreen.add(frontPane);
  for (const sx of [-1, 1]) {
    const cheek = new THREE.Mesh(new THREE.PlaneGeometry(0.13, 0.17), glassMat);
    cheek.rotation.set(-0.52, sx * Math.PI / 2, 0);
    cheek.position.set(sx * 0.235, 0.71, -0.045);
    windscreen.add(cheek);
  }
  b.beam(windscreen, 'Mat_Metal', new THREE.Vector3(-0.25, 0.64, -0.02), new THREE.Vector3(-0.22, 0.79, -0.18), 0.02);
  b.beam(windscreen, 'Mat_Metal', new THREE.Vector3(0.25, 0.64, -0.02), new THREE.Vector3(0.22, 0.79, -0.18), 0.02);
  b.beam(windscreen, 'Mat_Metal', new THREE.Vector3(-0.22, 0.79, -0.18), new THREE.Vector3(0.22, 0.79, -0.18), 0.02);
  b.beam(windscreen, 'Mat_Metal', new THREE.Vector3(-0.25, 0.64, -0.02), new THREE.Vector3(0.25, 0.64, -0.02), 0.018);

  // ---- Propeller ---------------------------------------------------------
  b.propeller(-3.42, 0.03, 1.28, 0.24);
  b.addGeo(b.node('spinner', 0, 0.03, -3.42), new THREE.ConeGeometry(0.24, 0.5, 12), 'Mat_Accent').rotation.x = -Math.PI / 2;

  return b.root;
}

/** LaGG-3 series 11: long inline nose, low wing, enclosed greenhouse canopy. */
function buildLagg3(spec: AircraftSpec): THREE.Group {
  const b = makeBuilder(spec);

  const fuselage = b.node('fuselage');
  const body = rounded(0.92, 0.96, 5.3, 0.2);
  deform(body, (p) => {
    // Clamp: the rounded box has vertices a hair below -2.65, and a fractional
    // power of a tiny negative number is NaN (which poisons the whole geometry).
    const t = Math.min(1, Math.max(0, (p.z + 2.65) / 5.3));
    const s = 1 - 0.5 * Math.pow(t, 1.6);
    p.x *= s;
    p.y = p.y * (1 - 0.3 * Math.pow(t, 1.8)) + 0.04 * t;
  });
  body.translate(0, 0.02, -0.45);
  b.addGeo(fuselage, body, 'Mat_BodyTop');
  // Overlap the aft fuselage by 15 cm so the taper has no visible gap
  // before the stabilizers. The old 2.35 m start left a floating seam.
  const tailCone = new THREE.CylinderGeometry(0.09, 0.34, 1.90, 10);
  tailCone.rotateX(Math.PI / 2);
  tailCone.translate(0, 0.08, 3.0);
  b.addGeo(fuselage, tailCone, 'Mat_BodyTop');

  // Inline engine cowling: a rounded, continuously tapered profile rather
  // than a straight-sided cylinder. The previous primitive read as a pipe
  // sticking out of the fuselage in side/front views.
  const nose = new THREE.LatheGeometry([
    new THREE.Vector2(0, -0.62),
    new THREE.Vector2(0.27, -0.62),
    new THREE.Vector2(0.31, -0.53),
    new THREE.Vector2(0.38, -0.34),
    new THREE.Vector2(0.44, -0.08),
    new THREE.Vector2(0.48, 0.22),
    new THREE.Vector2(0.49, 0.48),
    new THREE.Vector2(0.47, 0.62),
    new THREE.Vector2(0, 0.62),
  ], 20);
  nose.rotateX(Math.PI / 2);
  nose.translate(0, -0.02, -3.55);
  b.addGeo(fuselage, nose, 'Mat_BodyTop');
  b.torus(fuselage, 'Mat_Metal', 0.485, 0.025, 0, -0.02, -2.98);
  b.box(fuselage, 'Mat_Dark', 0.62, 0.22, 0.5, 0, -0.33, -2.95, 0, 0, 0, 0.06);
  b.box(fuselage, 'Mat_Metal', 0.5, 0.1, 0.08, 0, -0.32, -3.2, 0, 0, 0, 0.02);
  for (let i = 0; i < 6; i++) {
    for (const s of [-1, 1]) {
      b.box(fuselage, 'Mat_Exhaust', 0.1, 0.1, 0.26, s * 0.42, 0.16 - i * 0.04, -3.05 + i * 0.27, 0, 0, 0, 0.02);
    }
  }
  // Carburettor intake on top of the nose + oil cooler under the belly
  b.box(fuselage, 'Mat_Dark', 0.3, 0.16, 0.42, 0, 0.5, -2.5, -0.06, 0, 0, 0.05);
  b.box(fuselage, 'Mat_Metal', 0.36, 0.2, 0.7, 0, -0.48, -1.45, 0.04, 0, 0, 0.05);

  // Canopy sill / anti-glare panel
  b.box(fuselage, 'Mat_Dark', 0.62, 0.05, 0.9, 0, 0.5, -1.6, 0, 0, 0, 0.02);
  b.box(fuselage, 'Mat_Dark', 0.7, 0.1, 1.1, 0, 0.52, 0.45, 0, 0, 0, 0.06);

  // Tailwheel
  // Match the visible tire bottom to the tailwheel contact point in
  // aerodynamics.ts: (0, -0.49, 2.52). Previously the wheel sat 0.2 m
  // low and nearly 0.9 m too far aft, visibly burying the rear under ground.
  const gearTail = b.node('gear_tail', 0, 0, 2.38);
  b.beam(gearTail, 'Mat_Metal', new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -0.32, 0.12), 0.04);
  b.cylinder(gearTail, 'Mat_Tire', 0.14, 0.14, 0.09, 10, 0, -0.35, 0.14, 0, 0, Math.PI / 2);

  // ---- Wings -------------------------------------------------------------
  const wingL = b.node('wing_l');
  const wingR = b.node('wing_r');
  for (const [wing, s] of [[wingL, -1], [wingR, 1]] as const) {
    b.panel(wing, 'Mat_BodyTop', s * 0.4, -0.22, -0.55, s * 4.9, 0.04, -0.35, 2.15, 1.08, 0.19);
    // Wingtip light + star
    b.box(wing, s < 0 ? 'Mat_NavRed' : 'Mat_NavGreen', 0.18, 0.1, 0.24, s * 4.85, 0.06, -0.3, 0, 0, 0, 0.03);
    b.star(wing, s * 3.15, 0.09, -0.62, 0.42, true, s < 0 ? Math.PI : 0);
    // Flap/aileron hinge fairing and bomb pylon
    b.box(wing, 'Mat_Dark', 0.5, 0.08, 0.06, s * 2.6, -0.06, 0.42, 0, 0, 0, 0.02);
    b.box(wing, 'Mat_Dark', 0.12, 0.16, 0.46, s * 2.2, -0.52, -0.5, 0, 0, 0, 0.02);
  }

  // Each control surface pivots at its own hinge line in aircraft space.
  // The nodes are then parented to the corresponding wing so they detach with it.
  const aileronL = b.node('aileron_l', -3.9, 0.02, 0.22);
  b.panel(aileronL, 'Mat_BodyTop', 0, 0, 0, -0.95, 0.02, 0.02, 0.72, 0.6, 0.09);
  const aileronR = b.node('aileron_r', 3.9, 0.02, 0.22);
  b.panel(aileronR, 'Mat_BodyTop', 0, 0, 0, 0.95, 0.02, 0.02, 0.72, 0.6, 0.09);
  const flapL = b.node('flap_l', -1.0, -0.08, 0.5);
  b.panel(flapL, 'Mat_BodyTop', 0, 0, 0, -2.2, 0.05, 0.05, 0.66, 0.56, 0.07);
  const flapR = b.node('flap_r', 1.0, -0.08, 0.5);
  b.panel(flapR, 'Mat_BodyTop', 0, 0, 0, 2.2, 0.05, 0.05, 0.66, 0.56, 0.07);
  wingL.add(aileronL, flapL);
  wingR.add(aileronR, flapR);

  // ---- Tail --------------------------------------------------------------
  const tailHL = b.node('tail_h_l');
  b.panel(tailHL, 'Mat_BodyTop', -0.12, 0.16, 2.95, -1.7, 0.24, 3.15, 1.0, 0.66, 0.1);
  const tailHR = b.node('tail_h_r');
  b.panel(tailHR, 'Mat_BodyTop', 0.12, 0.16, 2.95, 1.7, 0.24, 3.15, 1.0, 0.66, 0.1);
  const elevatorL = b.node('elevator_l', -0.9, 0.16, 3.5);
  b.panel(elevatorL, 'Mat_BodyTop', 0, 0, 0, -0.55, 0.06, 0.08, 0.56, 0.44, 0.07);
  const elevatorR = b.node('elevator_r', 0.9, 0.16, 3.5);
  b.panel(elevatorR, 'Mat_BodyTop', 0, 0, 0, 0.55, 0.06, 0.08, 0.56, 0.44, 0.07);
  tailHL.add(elevatorL);
  tailHR.add(elevatorR);

  const tailV = b.node('tail_v');
  const fin = new THREE.Shape();
  fin.moveTo(2.9, 0.2);
  fin.lineTo(3.6, 0.2);
  fin.lineTo(3.72, 1.36);
  fin.lineTo(3.2, 1.44);
  fin.closePath();
  const finGeo = new THREE.ExtrudeGeometry(fin, { depth: 0.08, bevelEnabled: false });
  deform(finGeo, (p) => {
    const z = p.x;
    const y = p.y;
    // Extrude depth is 0..0.08; centre that thickness around X=0.
    // The previous extra -0.2 shifted the entire fin off the fuselage axis.
    p.set(p.z - 0.04, y, z);
  });
  b.flipWinding(finGeo);
  finGeo.computeVertexNormals();
  b.addGeo(tailV, finGeo, 'Mat_BodyTop');
  const rudder = b.node('rudder', 0, 0.78, 3.72);
  const rudGeo = new THREE.BoxGeometry(0.07, 0.95, 0.5);
  b.addGeo(rudder, rudGeo, 'Mat_BodyTop');
  tailV.add(rudder);

  // ---- Landing gear ------------------------------------------------------
  const gearL = b.node('gear_l', -1.55, -0.42, -1.05);
  b.beam(gearL, 'Mat_Metal', new THREE.Vector3(0, 0, 0), new THREE.Vector3(-0.18, -0.6, 0.08), 0.055);
  b.beam(gearL, 'Mat_Metal', new THREE.Vector3(0.08, 0, -0.22), new THREE.Vector3(-0.14, -0.58, 0.04), 0.04);
  b.cylinder(gearL, 'Mat_Tire', 0.34, 0.34, 0.18, 14, -0.18, -0.66, 0.1, 0, 0, Math.PI / 2);
  b.cylinder(gearL, 'Mat_Metal', 0.12, 0.12, 0.22, 10, -0.18, -0.66, 0.1, 0, 0, Math.PI / 2);
  b.box(gearL, 'Mat_BodyTop', 0.4, 0.46, 0.06, -0.18, -0.48, 0, 0, 0, 0, 0.09);
  const gearR = b.node('gear_r', 1.55, -0.42, -1.05);
  b.beam(gearR, 'Mat_Metal', new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.18, -0.6, 0.08), 0.055);
  b.beam(gearR, 'Mat_Metal', new THREE.Vector3(-0.08, 0, -0.22), new THREE.Vector3(0.14, -0.58, 0.04), 0.04);
  b.cylinder(gearR, 'Mat_Tire', 0.34, 0.34, 0.18, 14, 0.18, -0.66, 0.1, 0, 0, Math.PI / 2);
  b.cylinder(gearR, 'Mat_Metal', 0.12, 0.12, 0.22, 10, 0.18, -0.66, 0.1, 0, 0, Math.PI / 2);
  b.box(gearR, 'Mat_BodyTop', 0.4, 0.46, 0.06, 0.18, -0.48, 0, 0, 0, 0, 0.09);

  // ---- Pilot & enclosed canopy ------------------------------------------
  const pilot = b.node('pilot');
  b.box(pilot, 'Mat_Leather', 0.38, 0.44, 0.32, 0, 0.7, 0.95, 0, 0, 0, 0.1);
  b.sphere(pilot, 'Mat_Leather', 0.17, 0, 0.98, 0.9, 1, 1.05, 0.95);
  b.box(pilot, 'Mat_Dark', 0.28, 0.08, 0.05, 0, 0.98, 0.73, 0, 0, 0, 0.02);

  const windscreen = b.node('windscreen');
  const canopyGlass = new THREE.MeshStandardMaterial({
    color: 0xc6e6f0,
    transparent: true,
    opacity: 0.26,
    roughness: 0.08,
    metalness: 0.12,
    side: THREE.DoubleSide,
  });
  // Greenhouse: front windscreen + side/top panes, framed in dark metal.
  const pane = (w: number, h: number, x: number, y: number, z: number, rx: number, ry: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), canopyGlass);
    m.rotation.set(rx, ry, 0);
    m.position.set(x, y, z);
    windscreen.add(m);
  };
  pane(0.52, 0.28, 0, 0.82, -0.32, -0.42, 0);
  pane(0.4, 0.34, -0.38, 0.86, 0.12, -0.05, Math.PI / 2);
  pane(0.4, 0.34, 0.38, 0.86, 0.12, -0.05, Math.PI / 2);
  pane(0.62, 0.42, 0, 1.1, 0.22, -Math.PI / 2 + 0.08, 0);
  for (const x of [-0.28, 0.28]) {
    b.beam(windscreen, 'Mat_Metal', new THREE.Vector3(x, 0.62, -0.32), new THREE.Vector3(x, 0.92, -0.2), 0.022);
    b.beam(windscreen, 'Mat_Metal', new THREE.Vector3(x, 0.92, -0.2), new THREE.Vector3(x, 0.98, 0.75), 0.022);
  }
  b.beam(windscreen, 'Mat_Metal', new THREE.Vector3(-0.28, 0.92, -0.2), new THREE.Vector3(0.28, 0.92, -0.2), 0.022);
  b.beam(windscreen, 'Mat_Metal', new THREE.Vector3(-0.28, 0.98, 0.75), new THREE.Vector3(0.28, 0.98, 0.75), 0.022);

  // The LaGG-3 greenhouse continues aft around the pilot's head and seat.
  // The old canopy stopped at z=0.75 while the pilot's head is centred at
  // z=0.90, making the pilot appear to sit behind the cockpit from side view.
  pane(0.42, 0.34, -0.35, 0.82, 0.88, 0, Math.PI / 2);
  pane(0.42, 0.34, 0.35, 0.82, 0.88, 0, Math.PI / 2);
  pane(0.56, 0.36, 0, 0.82, 1.30, 0, 0);
  pane(0.56, 0.86, 0, 1.095, 0.84, -Math.PI / 2 + 0.12, 0);

  for (const x of [-0.28, 0.28]) {
    b.beam(
      windscreen,
      'Mat_Metal',
      new THREE.Vector3(x, 0.98, 0.75),
      new THREE.Vector3(x * 1.07, 0.80, 1.30),
      0.022,
    );
    b.beam(
      windscreen,
      'Mat_Metal',
      new THREE.Vector3(x * 1.07, 0.80, 1.30),
      new THREE.Vector3(x * 1.07, 0.56, 1.48),
      0.022,
    );
  }
  b.beam(
    windscreen,
    'Mat_Metal',
    new THREE.Vector3(-0.30, 0.56, 1.48),
    new THREE.Vector3(0.30, 0.56, 1.48),
    0.022,
  );

  // ---- Propeller ---------------------------------------------------------
  b.propeller(-4.24, -0.02, 1.55, 0.3);
  b.addGeo(b.node('spinner', 0, -0.02, -4.24), new THREE.ConeGeometry(0.3, 0.62, 12), 'Mat_Accent').rotation.x = -Math.PI / 2;

  return b.root;
}

export function buildProceduralAircraft(spec: AircraftSpec): THREE.Group {
  if (spec.proceduralModel === 'i153') return buildI153(spec);
  if (spec.proceduralModel === 'lagg3') return buildLagg3(spec);
  throw new Error(`No procedural model for ${spec.id}`);
}

/** Cheap box proxy used for distant AI (same silhouette language as the I-16 LOD). */
export function buildProceduralLodGeometry(
  spec: AircraftSpec,
  livery: LiverySpec,
  includeGear: boolean,
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const cTop = new THREE.Color(livery.bodyTopHex);
  const cAcc = new THREE.Color(livery.accentHex);
  const cStar = new THREE.Color(livery.starRedHex);
  const cDark = new THREE.Color(0x28303b);

  const pushBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    col: THREE.Color,
    rz = 0,
  ) => {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    if (rz) g.rotateZ(rz);
    g.translate(x, y, z);
    const count = g.attributes.position.count;
    const cols = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      cols[i * 3] = col.r;
      cols[i * 3 + 1] = col.g;
      cols[i * 3 + 2] = col.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
    }
    parts.push(g);
  };

  if (spec.proceduralModel === 'i153') {
    pushBox(1.0, 1.0, 4.4, 0, 0.02, -0.2, cTop);
    pushBox(1.3, 1.2, 0.8, 0, 0.03, -2.7, cAcc);
    // Biplane silhouette: gull upper wing + shorter lower wing
    pushBox(9.9, 0.2, 1.45, 0, 0.28, -0.3, cTop);
    pushBox(6.2, 0.16, 1.1, 0, -0.3, -0.4, cTop);
    pushBox(1.0, 0.32, 1.0, -3.5, 0.3, -0.3, cStar);
    pushBox(1.0, 0.32, 1.0, 3.5, 0.3, -0.3, cStar);
    pushBox(3.0, 0.14, 0.9, 0, 0.2, 2.65, cTop);
    pushBox(0.16, 1.25, 1.0, 0, 0.72, 2.75, cTop);
    pushBox(0.45, 0.45, 0.55, 0, 0.02, -3.15, cDark);
    if (includeGear) {
      pushBox(0.26, 1.0, 0.34, -1.5, -0.8, -0.9, cDark);
      pushBox(0.26, 1.0, 0.34, 1.5, -0.8, -0.9, cDark);
    }
  } else {
    pushBox(0.92, 0.95, 6.2, 0, 0.02, -0.5, cTop);
    pushBox(0.85, 0.8, 1.1, 0, 0.0, -3.4, cAcc);
    pushBox(9.7, 0.24, 2.0, 0, -0.06, -0.45, cTop);
    pushBox(1.0, 0.26, 1.0, -3.6, -0.02, -0.5, cStar);
    pushBox(1.0, 0.26, 1.0, 3.6, -0.02, -0.5, cStar);
    pushBox(3.3, 0.16, 1.0, 0, 0.2, 3.1, cTop);
    pushBox(0.16, 1.3, 1.05, 0, 0.75, 3.2, cTop);
    pushBox(0.5, 0.5, 0.6, 0, 0.0, -4.2, cDark);
    if (includeGear) {
      pushBox(0.28, 1.1, 0.36, -1.55, -0.8, -1.0, cDark);
      pushBox(0.28, 1.1, 0.36, 1.55, -0.8, -1.0, cDark);
    }
  }

  const merged = mergeGeometries(parts, false) ?? new THREE.BoxGeometry(2, 1, 4);
  for (const p of parts) p.dispose();
  return merged;
}
