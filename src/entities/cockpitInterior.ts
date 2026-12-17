import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CockpitLayoutSpec } from '../data/aircraft';
import { FlightState } from '../physics/aerodynamics';
import { clamp, lerp } from '../physics/math';
import { getSharedToyMaterial } from '../render/toonPbrMaterial';

export interface CockpitInteriorRig {
  group: THREE.Group;
  update: (flight: FlightState, dt?: number, engineDead?: boolean) => void;
}

// Instrument plate: 512 x 192 canvas mapped onto 0.56 x 0.185 m.
// Six dials form a tight 3x2 grid on the left; to their right sit the
// WEP/GEAR/FLAPS lamps with matching labels and a small switch column.
const TEX_W = 512;
const TEX_H = 192;
const PLATE_W = 0.56;
const PLATE_H = 0.185;

const DIALS: Array<{ cx: number; cy: number; r: number; label: string; redArc?: boolean }> = [
  { cx: 76, cy: 54, r: 38, label: 'IAS', redArc: true },
  { cx: 176, cy: 54, r: 40, label: 'HORIZ' },
  { cx: 276, cy: 54, r: 38, label: 'ALT' },
  { cx: 76, cy: 142, r: 36, label: 'RPM' },
  { cx: 176, cy: 142, r: 36, label: 'TEMP', redArc: true },
  { cx: 276, cy: 142, r: 36, label: 'FUEL' },
];

const LAMPS: Array<{ cx: number; cy: number; text: string }> = [
  { cx: 340, cy: 54, text: 'WEP' },
  { cx: 340, cy: 98, text: 'GEAR' },
  { cx: 340, cy: 142, text: 'FLAPS' },
];

const SWITCH_X_PX = 462;

function texToLocal(cx: number, cy: number): { x: number; y: number } {
  return { x: (cx / TEX_W - 0.5) * PLATE_W, y: (0.5 - cy / TEX_H) * PLATE_H };
}

const gaugeTexByPlacard = new Map<string, THREE.CanvasTexture>();
let cachedLabelTex: THREE.CanvasTexture | null = null;

function getGaugePanelTexture(placard: string): THREE.CanvasTexture {
  const cached = gaugeTexByPlacard.get(placard);
  if (cached) return cached;
  if (typeof document === 'undefined') {
    const placeholder = new THREE.Texture() as THREE.CanvasTexture;
    gaugeTexByPlacard.set(placard, placeholder);
    return placeholder;
  }

  const w = TEX_W;
  const h = TEX_H;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Layered metal backing panel with soft bevel and corner rivets.
  ctx.fillStyle = '#333c42';
  ctx.fillRect(0, 0, w, h);
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#2b343a');
  bg.addColorStop(1, '#1a2025');
  ctx.fillStyle = bg;
  ctx.fillRect(8, 8, w - 16, h - 16);
  ctx.strokeStyle = '#0e1316';
  ctx.lineWidth = 4;
  ctx.strokeRect(7, 7, w - 14, h - 14);
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(11, 11, w - 22, h - 22);
  const rivets: Array<[number, number]> = [[21, 21], [w - 21, 21], [21, h - 21], [w - 21, h - 21]];
  for (const [rx, ry] of rivets) {
    ctx.beginPath();
    ctx.arc(rx, ry, 3.4, 0, Math.PI * 2);
    ctx.fillStyle = '#4e5a61';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(rx - 0.6, ry - 0.6, 1.3, 0, Math.PI * 2);
    ctx.fillStyle = '#20272c';
    ctx.fill();
  }

  for (const d of DIALS) {
    // Chunky bezel ring + dial face.
    ctx.beginPath();
    ctx.arc(d.cx, d.cy, d.r + 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#0b0f12';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(d.cx, d.cy, d.r + 2.6, 0, Math.PI * 2);
    ctx.strokeStyle = '#6d7a82';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.arc(d.cx, d.cy, d.r, 0, Math.PI * 2);
    ctx.clip();
    if (d.label === 'HORIZ') {
      const sky = ctx.createLinearGradient(0, d.cy - d.r, 0, d.cy);
      sky.addColorStop(0, '#2f6ca3');
      sky.addColorStop(1, '#7bb6de');
      ctx.fillStyle = sky;
      ctx.fillRect(d.cx - d.r, d.cy - d.r, d.r * 2, d.r);
      const earth = ctx.createLinearGradient(0, d.cy, 0, d.cy + d.r);
      earth.addColorStop(0, '#7a5a3c');
      earth.addColorStop(1, '#3e2c1d');
      ctx.fillStyle = earth;
      ctx.fillRect(d.cx - d.r, d.cy, d.r * 2, d.r);
      ctx.strokeStyle = 'rgba(255, 246, 224, 0.9)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(d.cx - d.r, d.cy);
      ctx.lineTo(d.cx + d.r, d.cy);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
      ctx.lineWidth = 1.1;
      for (const off of [-13, 13]) {
        ctx.beginPath();
        ctx.moveTo(d.cx - 12, d.cy + off);
        ctx.lineTo(d.cx + 12, d.cy + off);
        ctx.stroke();
      }
    } else {
      const face = ctx.createRadialGradient(
        d.cx - d.r * 0.25, d.cy - d.r * 0.3, d.r * 0.1,
        d.cx, d.cy, d.r * 1.05,
      );
      face.addColorStop(0, '#283238');
      face.addColorStop(0.65, '#171d21');
      face.addColorStop(1, '#0e1316');
      ctx.fillStyle = face;
      ctx.fillRect(d.cx - d.r, d.cy - d.r, d.r * 2, d.r * 2);
    }
    ctx.restore();

    // Tick marks (same sweep as the live needles).
    const tickCount = 12;
    for (let t = 0; t <= tickCount; t++) {
      const a = Math.PI * 0.78 + (t / tickCount) * Math.PI * 1.44;
      const r0 = d.r * (t % 3 === 0 ? 0.70 : 0.82);
      const r1 = d.r * 0.94;
      ctx.beginPath();
      ctx.moveTo(d.cx + Math.cos(a) * r0, d.cy + Math.sin(a) * r0);
      ctx.lineTo(d.cx + Math.cos(a) * r1, d.cy + Math.sin(a) * r1);
      ctx.strokeStyle = d.redArc && t >= 10 ? '#ef5b4e' : '#e6edf2';
      ctx.lineWidth = t % 3 === 0 ? 2.2 : 1.2;
      ctx.stroke();
    }
    // Dial labels are NOT painted on this base plate: they live only on the
    // transparent label overlay in front of the 3D needles (drawing them on
    // both planes produced a ghosted/double image from parallax).
  }

  // Warning-lamp sockets only; lamp labels live on the overlay plane too.
  for (const lr of LAMPS) {
    ctx.beginPath();
    ctx.arc(lr.cx, lr.cy, 12.5, 0, Math.PI * 2);
    ctx.fillStyle = '#090d10';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(lr.cx, lr.cy, 11.2, 0, Math.PI * 2);
    ctx.strokeStyle = '#7d8990';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(lr.cx, lr.cy, 8.2, 0, Math.PI * 2);
    ctx.fillStyle = '#12171b';
    ctx.fill();
  }

  // Switch seat rings on the right side of the plate.
  for (let i = 0; i < 3; i++) {
    const sy = [54, 98, 142][i];
    ctx.beginPath();
    ctx.arc(SWITCH_X_PX, sy, 8.5, 0, Math.PI * 2);
    ctx.fillStyle = '#0c1013';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(SWITCH_X_PX, sy, 7.2, 0, Math.PI * 2);
    ctx.strokeStyle = '#5d6970';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  // Small brass maker's plate in the bottom-right corner.
  ctx.fillStyle = '#9b7a3d';
  ctx.fillRect(424, 158, 72, 20);
  ctx.strokeStyle = '#4a3819';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(424, 158, 72, 20);
  ctx.fillStyle = '#2a2113';
  ctx.font = 'bold 8px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(placard, 460, 168.5);
  ctx.textBaseline = 'alphabetic';

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  gaugeTexByPlacard.set(placard, tex);
  return tex;
}

// Transparent overlay with just the dial + lamp labels, drawn on a plane
// slightly in front of the needles so numbers stay readable at every needle
// position (the needles would otherwise cross the text at 0 / full scale).
function getGaugeLabelTexture(): THREE.CanvasTexture {
  if (cachedLabelTex) return cachedLabelTex;
  if (typeof document === 'undefined') {
    cachedLabelTex = new THREE.Texture() as THREE.CanvasTexture;
    return cachedLabelTex;
  }
  const canvas = document.createElement('canvas');
  canvas.width = TEX_W;
  canvas.height = TEX_H;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, TEX_W, TEX_H);
  for (const d of DIALS) {
    ctx.fillStyle = d.label === 'HORIZ' ? '#f7efdf' : '#dbe6ee';
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(d.label, d.cx, d.cy + d.r * 0.56);
  }
  for (const lr of LAMPS) {
    ctx.fillStyle = '#dbe6ee';
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(lr.text, 360, lr.cy + 0.5);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  cachedLabelTex = tex;
  return tex;
}

// ---------------------------------------------------------------------------
// Geometry helpers — all merged static geometry carries vertex colours and
// the exact attribute layout { position, normal, color }.
// ---------------------------------------------------------------------------
function paint(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  const c = new THREE.Color(hex);
  const count = g.attributes.position.count;
  const cols = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  for (const k of Object.keys(g.attributes)) {
    if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
  }
  return g;
}

function makeColoredBox(
  w: number, h: number, d: number,
  x: number, y: number, z: number,
  hex: number, rx = 0, ry = 0, rz = 0,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  return paint(g, hex);
}

function makeCylinder(
  rTop: number, rBot: number, height: number, radialSegs: number,
  x: number, y: number, z: number,
  hex: number, rx = 0, ry = 0, rz = 0,
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rTop, rBot, height, radialSegs);
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  return paint(g, hex);
}

function makeTorus(
  radius: number, tube: number,
  x: number, y: number, z: number,
  hex: number, rx = 0, ry = 0, rz = 0,
): THREE.BufferGeometry {
  const g = new THREE.TorusGeometry(radius, tube, 6, 14);
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  return paint(g, hex);
}

function makeSphere(
  radius: number,
  x: number, y: number, z: number,
  hex: number, sx = 1, sy = 1, sz = 1,
): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(radius, 12, 8);
  if (sx !== 1 || sy !== 1 || sz !== 1) g.scale(sx, sy, sz);
  g.translate(x, y, z);
  return paint(g, hex);
}

function makeBeamBetween(
  a: THREE.Vector3, b: THREE.Vector3, thickness: number, hex: number, overlap = 0.016,
): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length() + overlap;
  dir.normalize();
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  const g = new THREE.BoxGeometry(thickness, len, thickness);
  g.applyQuaternion(q);
  g.translate(mid.x, mid.y, mid.z);
  return paint(g, hex);
}

const WIND_BL = new THREE.Vector3(-0.29, 0.942, -0.265);
const WIND_BR = new THREE.Vector3(0.29, 0.942, -0.265);
const WIND_TL = new THREE.Vector3(-0.252, 1.165, -0.185);
const WIND_TR = new THREE.Vector3(0.252, 1.165, -0.185);

// Stylised Soviet cockpit palette: warm grey-green metal, brown leather,
// gunmetal, brass accents and signal red. Kept light enough to read in shade.
const COL = {
  tub: 0x77827c,
  tubLight: 0x8b968f,
  tubDark: 0x5b6661,
  floor: 0x67716c,
  tread: 0x4d5753,
  console: 0x707b75,
  consoleTop: 0x88938c,
  leather: 0x80512f,
  leatherDark: 0x5e3a22,
  leatherLight: 0x9a6843,
  metal: 0x3d464d,
  metalLight: 0xb6c2cc,
  panelOuter: 0x808b85,
  panelBezel: 0x262d32,
  brass: 0xb88a3f,
  red: 0xd13f31,
  rubber: 0x272c30,
  frame: 0x3c454c,
  seat: 0x74492c,
};

export function createCockpitInterior(layout?: CockpitLayoutSpec): CockpitInteriorRig {
  const variant = layout?.variant ?? 'i16';
  const group = new THREE.Group();
  group.name = `CockpitInterior_${variant}`;
  group.visible = false;

  const sharedMat = getSharedToyMaterial({
    color: 0xffffff,
    roughness: 0.62,
    metalness: 0.06,
    rimStrength: 0.14,
    vertexColors: true,
  });

  // -------------------------------------------------------------------------
  // Static cockpit shell: sealed grey-green tub, padded leather coaming,
  // consoles, sealed footwell, throttle quadrant housing, stick base/gaiter,
  // windscreen frame (side pillars + top bow only — nothing across the glass).
  // -------------------------------------------------------------------------
  const staticGeos: THREE.BufferGeometry[] = [];

  // Opaque floor, side walls and front/rear bulkheads: a closed tub so no
  // exterior surface can ever show through from any look-down angle.
  staticGeos.push(makeColoredBox(0.76, 0.045, 0.89, 0, 0.7175, -0.005, COL.floor));
  staticGeos.push(makeColoredBox(0.05, 0.26, 0.89, -0.375, 0.83, -0.005, COL.tub));
  staticGeos.push(makeColoredBox(0.05, 0.26, 0.89, 0.375, 0.83, -0.005, COL.tub));
  // Front bulkhead stops flush with the windscreen sill (y = 0.9425): anything
  // taller would show as a dark beam across the glass behind the gunsight.
  staticGeos.push(makeColoredBox(0.76, 0.225, 0.05, 0, 0.830, -0.425, COL.tub));
  staticGeos.push(makeColoredBox(0.76, 0.36, 0.05, 0, 0.86, 0.435, COL.tubDark));

  // Footwell plates + low central tunnel + rudder guide rails.
  staticGeos.push(makeColoredBox(0.135, 0.006, 0.22, -0.105, 0.742, -0.19, COL.tread));
  staticGeos.push(makeColoredBox(0.135, 0.006, 0.22, 0.105, 0.742, -0.19, COL.tread));
  staticGeos.push(makeColoredBox(0.115, 0.022, 0.30, 0, 0.749, -0.18, COL.tubDark));
  staticGeos.push(makeColoredBox(0.090, 0.008, 0.27, 0, 0.762, -0.18, COL.console));
  for (const side of [-1, 1] as const) {
    staticGeos.push(makeColoredBox(0.056, 0.010, 0.215, side * 0.105, 0.746, -0.175, COL.metal));
    staticGeos.push(makeColoredBox(0.012, 0.006, 0.200, side * 0.105 - 0.022, 0.752, -0.175, COL.metalLight));
    staticGeos.push(makeColoredBox(0.012, 0.006, 0.200, side * 0.105 + 0.022, 0.752, -0.175, COL.metalLight));
  }

  // Side consoles with lighter top plates and rounded brown leather coaming.
  for (const side of [-1, 1] as const) {
    staticGeos.push(makeColoredBox(0.075, 0.10, 0.58, side * 0.3325, 0.775, 0.03, COL.console));
    staticGeos.push(makeColoredBox(0.080, 0.014, 0.58, side * 0.3325, 0.832, 0.03, COL.consoleTop));
    staticGeos.push(makeCylinder(0.031, 0.031, 0.56, 10, side * 0.332, 0.872, 0.03, COL.leather, Math.PI / 2, 0, 0));
    // rounded leather end caps on the coaming roll
    staticGeos.push(makeSphere(0.031, side * 0.332, 0.872, -0.25, COL.leather));
    staticGeos.push(makeSphere(0.031, side * 0.332, 0.872, 0.31, COL.leather));
    // stitched leather straps wrapped around the coaming roll
    for (let i = 0; i < 5; i++) {
      const bz = -0.20 + i * 0.115;
      staticGeos.push(makeTorus(0.0316, 0.0022, side * 0.332, 0.872, bz, COL.leatherDark));
    }
    // subtle flush rivets along the tub side wall
    for (let i = 0; i < 4; i++) {
      staticGeos.push(makeSphere(0.0032, side * 0.3496, 0.922, -0.24 + i * 0.16, COL.tubDark));
    }
  }

  // Windscreen: standard side pillars + top bow only (no beam across glass).
  staticGeos.push(makeBeamBetween(WIND_BL, WIND_TL, 0.018, COL.frame, 0.018));
  staticGeos.push(makeBeamBetween(WIND_BR, WIND_TR, 0.018, COL.frame, 0.018));
  // The I-153 flies with an open cockpit: its tiny screen has no top rail.
  if (variant !== 'i153') {
    staticGeos.push(makeBeamBetween(WIND_TL, WIND_TR, 0.018, COL.frame, 0.020));
  }
  // LaGG-3 series 11 is enclosed: add the canopy side rails and rear arch so
  // the first-person view reads as a greenhouse, not an open tub.
  if (variant === 'lagg3') {
    for (const side of [-1, 1] as const) {
      const topX = side * 0.252;
      staticGeos.push(
        makeBeamBetween(
          new THREE.Vector3(topX, 1.165, -0.185),
          new THREE.Vector3(topX + side * 0.012, 1.20, 0.36),
          0.016,
          COL.frame,
          0.018,
        ),
      );
      staticGeos.push(
        makeBeamBetween(
          new THREE.Vector3(topX + side * 0.012, 1.20, 0.36),
          new THREE.Vector3(side * 0.30, 1.11, 0.46),
          0.016,
          COL.frame,
          0.018,
        ),
      );
    }
    staticGeos.push(
      makeBeamBetween(
        new THREE.Vector3(-0.264, 1.20, 0.36),
        new THREE.Vector3(0.264, 1.20, 0.36),
        0.016,
        COL.frame,
        0.020,
      ),
    );
  }
  // I-153: open-cockpit padded rim along the rear of the opening.
  if (variant === 'i153') {
    staticGeos.push(makeCylinder(0.024, 0.024, 0.56, 10, 0, 0.955, 0.44, COL.leather, 0, 0, Math.PI / 2));
    staticGeos.push(makeCylinder(0.020, 0.020, 0.30, 8, -0.28, 0.945, 0.20, COL.leatherDark, 0, 0, Math.PI / 2));
    staticGeos.push(makeCylinder(0.020, 0.020, 0.30, 8, 0.28, 0.945, 0.20, COL.leatherDark, 0, 0, Math.PI / 2));
  }
  staticGeos.push(makeSphere(0.014, WIND_TL.x, WIND_TL.y, WIND_TL.z, COL.frame));
  staticGeos.push(makeSphere(0.014, WIND_TR.x, WIND_TR.y, WIND_TR.z, COL.frame));
  staticGeos.push(makeCylinder(0.014, 0.016, 0.016, 10, WIND_BL.x, WIND_BL.y + 0.004, WIND_BL.z, COL.frame));
  staticGeos.push(makeCylinder(0.014, 0.016, 0.016, 10, WIND_BR.x, WIND_BR.y + 0.004, WIND_BR.z, COL.frame));

  // Left throttle quadrant: pedestal, open-top slot housing (no plates across
  // the lever path), cheeks and end caps.
  staticGeos.push(makeColoredBox(0.058, 0.070, 0.155, -0.27, 0.775, -0.09, COL.console));
  staticGeos.push(makeColoredBox(0.012, 0.065, 0.160, -0.296, 0.8375, -0.09, COL.consoleTop));
  staticGeos.push(makeColoredBox(0.012, 0.065, 0.160, -0.244, 0.8375, -0.09, COL.consoleTop));
  staticGeos.push(makeColoredBox(0.046, 0.022, 0.012, -0.27, 0.816, -0.164, COL.consoleTop));
  staticGeos.push(makeColoredBox(0.046, 0.022, 0.012, -0.27, 0.816, -0.016, COL.consoleTop));
  staticGeos.push(makeColoredBox(0.003, 0.010, 0.100, -0.3025, 0.850, -0.09, COL.brass));

  // Control-stick base: chunky pedestal, metal ring, brass trim and a fixed
  // bellows gaiter that seals the opening around the tilting shaft.
  staticGeos.push(makeColoredBox(0.105, 0.024, 0.130, 0, 0.752, -0.05, COL.consoleTop));
  staticGeos.push(makeCylinder(0.044, 0.046, 0.012, 14, 0, 0.768, -0.05, COL.metal));
  staticGeos.push(makeTorus(0.041, 0.0022, 0, 0.7735, -0.05, COL.brass, Math.PI / 2));
  staticGeos.push(makeCylinder(0.019, 0.034, 0.050, 12, 0, 0.795, -0.05, COL.rubber));
  staticGeos.push(makeTorus(0.0290, 0.0032, 0, 0.780, -0.05, 0x363c41, Math.PI / 2));
  staticGeos.push(makeTorus(0.0240, 0.0028, 0, 0.795, -0.05, 0x363c41, Math.PI / 2));
  staticGeos.push(makeTorus(0.0195, 0.0024, 0, 0.810, -0.05, 0x363c41, Math.PI / 2));

  // Right console: spoked brass trim wheel and a strapped leather map pouch.
  const twX = 0.299, twY = 0.866, twZ = -0.095;
  staticGeos.push(makeCylinder(0.023, 0.023, 0.009, 12, twX + 0.004, twY, twZ, COL.metal, 0, 0, Math.PI / 2));
  staticGeos.push(makeTorus(0.0245, 0.0028, twX, twY, twZ, COL.brass, 0, Math.PI / 2, 0));
  for (const a of [0, Math.PI / 3, (Math.PI * 2) / 3]) {
    staticGeos.push(makeColoredBox(0.0036, 0.046, 0.0055, twX - 0.0005, twY, twZ, COL.brass, a, 0, 0));
  }
  staticGeos.push(makeCylinder(0.0062, 0.0062, 0.016, 8, twX, twY, twZ, COL.brass, 0, 0, Math.PI / 2));
  staticGeos.push(makeColoredBox(0.026, 0.090, 0.155, 0.336, 0.936, 0.075, COL.leatherDark));
  staticGeos.push(makeColoredBox(0.030, 0.032, 0.155, 0.334, 0.962, 0.075, COL.leather));
  for (const pz of [0.032, 0.118]) {
    staticGeos.push(makeColoredBox(0.032, 0.094, 0.013, 0.335, 0.935, pz, COL.leatherDark));
  }
  staticGeos.push(makeSphere(0.0055, 0.317, 0.940, 0.075, COL.brass));

  // Rear bulkhead padded seat back (visible when looking back).
  staticGeos.push(makeColoredBox(0.36, 0.235, 0.036, 0, 0.875, 0.390, COL.seat));
  for (let i = 0; i < 4; i++) {
    staticGeos.push(makeColoredBox(0.335, 0.034, 0.026, 0, 0.790 + i * 0.054, 0.368, COL.leather));
  }
  staticGeos.push(makeColoredBox(0.17, 0.085, 0.032, 0, 1.008, 0.388, COL.seat));

  // Gunsight pedestal under the collimator glass.
  staticGeos.push(makeColoredBox(0.050, 0.054, 0.070, 0, 0.970, -0.292, COL.panelBezel));
  staticGeos.push(makeTorus(0.020, 0.003, 0, 0.997, -0.292, COL.brass, 0));

  // Aircraft-specific details: the I-16's compact early-war panel,
  // the exposed/open I-153 cockpit, and the LaGG-3's enclosed radio bay
  // should read as three different machines even at close first-person range.
  if (variant === 'i16') {
    // Compact magnetic-compass housing on the left console.
    staticGeos.push(makeCylinder(0.028, 0.030, 0.026, 12, -0.285, 0.861, 0.18, COL.metal));
    staticGeos.push(makeTorus(0.026, 0.003, -0.285, 0.876, 0.18, COL.brass));
    staticGeos.push(makeColoredBox(0.060, 0.012, 0.085, -0.285, 0.849, 0.18, COL.panelBezel));
  } else if (variant === 'i153') {
    // Exposed tubular cockpit braces and a broader leather coaming emphasize
    // the open biplane cockpit rather than the later enclosed fighter style.
    staticGeos.push(makeBeamBetween(
      new THREE.Vector3(-0.355, 0.85, -0.10),
      new THREE.Vector3(-0.355, 1.03, 0.34),
      0.014,
      COL.metal,
      0.02,
    ));
    staticGeos.push(makeBeamBetween(
      new THREE.Vector3(0.355, 0.85, -0.10),
      new THREE.Vector3(0.355, 1.03, 0.34),
      0.014,
      COL.metal,
      0.02,
    ));
    staticGeos.push(makeCylinder(0.035, 0.035, 0.62, 10, 0, 0.892, 0.42, COL.leather, Math.PI / 2));
  } else {
    // LaGG-3 enclosed cockpit: a raised centre canopy bow and a compact radio
    // set behind the right console distinguish its greenhouse arrangement.
    staticGeos.push(makeBeamBetween(
      new THREE.Vector3(0, 1.165, -0.185),
      new THREE.Vector3(0, 1.20, 0.36),
      0.014,
      COL.frame,
      0.02,
    ));
    staticGeos.push(makeColoredBox(0.105, 0.105, 0.145, 0.245, 0.86, 0.265, COL.metal));
    staticGeos.push(makeColoredBox(0.084, 0.064, 0.012, 0.245, 0.865, 0.188, COL.panelBezel));
    staticGeos.push(makeCylinder(0.011, 0.011, 0.014, 10, 0.245, 0.862, 0.179, COL.brass));
    for (let i = 0; i < 3; i++) {
      staticGeos.push(makeColoredBox(0.052, 0.006, 0.008, 0.245, 0.842 + i * 0.018, 0.178, COL.metalLight));
    }
  }

  const mergedStatic = mergeGeometries(staticGeos, false);
  for (const g of staticGeos) g.dispose();
  if (mergedStatic) {
    const m = new THREE.Mesh(mergedStatic, sharedMat);
    m.name = 'cockpit_static_tub';
    m.castShadow = false;
    m.receiveShadow = true;
    group.add(m);
  }

  // -------------------------------------------------------------------------
  // Instrument panel (one tilted group: housing, textured plate, needles,
  // horizon bar, warning lamps and switches all locked together).
  // -------------------------------------------------------------------------
  const panelGroup = new THREE.Group();
  panelGroup.position.set(0, 0.88, -0.262);
  panelGroup.rotation.x = -0.1;
  group.add(panelGroup);

  const panelGeos: THREE.BufferGeometry[] = [];
  const panelVariantColor =
    variant === 'i16' ? 0x626e68 : variant === 'i153' ? 0x877d66 : 0x53626b;
  panelGeos.push(makeColoredBox(0.604, 0.202, 0.046, 0, 0, -0.005, panelVariantColor));
  panelGeos.push(makeColoredBox(0.58, 0.18, 0.020, 0, 0, -0.036, COL.tubDark));
  // Chunky dark bezel frame around the dial plate.
  panelGeos.push(makeColoredBox(0.602, 0.015, 0.016, 0, 0.0955, 0.024, COL.panelBezel));
  panelGeos.push(makeColoredBox(0.602, 0.015, 0.016, 0, -0.0955, 0.024, COL.panelBezel));
  panelGeos.push(makeColoredBox(0.016, 0.176, 0.016, -0.2865, 0, 0.024, COL.panelBezel));
  panelGeos.push(makeColoredBox(0.016, 0.176, 0.016, 0.2865, 0, 0.024, COL.panelBezel));
  // Corner screws.
  for (const sx of [-1, 1] as const) {
    for (const sy of [-1, 1] as const) {
      panelGeos.push(makeCylinder(0.0036, 0.0036, 0.004, 8, sx * 0.2865, sy * 0.0955, 0.0325, COL.brass, Math.PI / 2));
    }
  }
  // Three chrome toggle switches on the right side of the plate.
  for (let i = 0; i < 3; i++) {
    const cy = [54, 98, 142][i];
    const p = texToLocal(SWITCH_X_PX, cy);
    panelGeos.push(makeCylinder(0.0065, 0.0065, 0.004, 10, p.x, p.y, 0.0215, COL.metal, Math.PI / 2));
    panelGeos.push(makeCylinder(0.0017, 0.0029, 0.017, 8, p.x, p.y + 0.004, 0.0290, COL.metalLight, Math.PI / 2 - 0.5));
    panelGeos.push(makeSphere(0.0030, p.x, p.y + 0.008, 0.0358, COL.metalLight));
  }
  const mergedPanel = mergeGeometries(panelGeos, false);
  for (const g of panelGeos) g.dispose();
  if (mergedPanel) {
    const m = new THREE.Mesh(mergedPanel, sharedMat);
    m.name = 'cockpit_panel_housing';
    m.castShadow = false;
    m.receiveShadow = true;
    panelGroup.add(m);
  }

  const dialPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(PLATE_W, PLATE_H),
    new THREE.MeshBasicMaterial({
      map: getGaugePanelTexture(layout?.placard ?? 'I-16 TYPE 10'),
    }),
  );
  dialPlane.position.set(0, 0, 0.020);
  dialPlane.name = 'cockpit_dial_plate';
  panelGroup.add(dialPlane);

  const labelPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(PLATE_W, PLATE_H),
    new THREE.MeshBasicMaterial({
      map: getGaugeLabelTexture(),
      transparent: true,
      depthWrite: false,
    }),
  );
  labelPlane.position.set(0, 0, 0.0274);
  labelPlane.renderOrder = 3;
  labelPlane.name = 'cockpit_dial_labels';
  panelGroup.add(labelPlane);

  // Live needles.
  const needleMat = new THREE.MeshBasicMaterial({ color: 0xffe9b8 });
  const hubMat = new THREE.MeshBasicMaterial({ color: 0x8d7a4a });
  const makeNeedle = (cxPx: number, cyPx: number, len: number): THREE.Group => {
    const p = texToLocal(cxPx, cyPx);
    const pivot = new THREE.Group();
    pivot.position.set(p.x, p.y, 0.0255);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.0032, len, 0.0014), needleMat);
    bar.position.y = len * 0.40;
    pivot.add(bar);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.0028, len * 0.16, 0.0014), needleMat);
    tail.position.y = -len * 0.13;
    pivot.add(tail);
    const hubGeo = new THREE.CylinderGeometry(0.0042, 0.0042, 0.0026, 10);
    hubGeo.rotateX(Math.PI / 2);
    const hub = new THREE.Mesh(hubGeo, hubMat);
    pivot.add(hub);
    panelGroup.add(pivot);
    return pivot;
  };
  const iasNeedle = makeNeedle(76, 54, 0.033);
  const altNeedle = makeNeedle(276, 54, 0.033);
  const rpmNeedle = makeNeedle(76, 142, 0.030);
  const tempNeedle = makeNeedle(176, 142, 0.030);
  const fuelNeedle = makeNeedle(276, 142, 0.030);

  // Artificial-horizon bar: centred exactly on the HORIZ dial; its length and
  // pitch clamp keep every corner strictly inside the round dial face.
  const horizCenter = texToLocal(176, 54);
  const horizPivot = new THREE.Group();
  horizPivot.position.set(horizCenter.x, horizCenter.y, 0.0255);
  const horizBar = new THREE.Mesh(
    new THREE.BoxGeometry(0.052, 0.003, 0.0014),
    new THREE.MeshBasicMaterial({ color: 0xffd24c }),
  );
  horizPivot.add(horizBar);
  panelGroup.add(horizPivot);
  const horizHubGeo = new THREE.CylinderGeometry(0.0034, 0.0034, 0.0028, 8);
  horizHubGeo.rotateX(Math.PI / 2);
  const horizHub = new THREE.Mesh(horizHubGeo, hubMat);
  horizHub.position.set(horizCenter.x, horizCenter.y, 0.0255);
  panelGroup.add(horizHub);

  // Warning-lamp lenses seated exactly on the painted sockets.
  const lampGeo = new THREE.CircleGeometry(0.0078, 16);
  const rimGeo = new THREE.RingGeometry(0.0078, 0.0100, 16);
  const lampRimMat = new THREE.MeshBasicMaterial({ color: 0xb9c4ca });
  const makeLamp = (cxPx: number, cyPx: number): THREE.MeshBasicMaterial => {
    const p = texToLocal(cxPx, cyPx);
    const mat = new THREE.MeshBasicMaterial({ color: 0x14181c, toneMapped: false });
    const lens = new THREE.Mesh(lampGeo, mat);
    lens.position.set(p.x, p.y, 0.0236);
    panelGroup.add(lens);
    const rim = new THREE.Mesh(rimGeo, lampRimMat);
    rim.position.set(p.x, p.y, 0.0229);
    panelGroup.add(rim);
    return mat;
  };
  const wepLampMat = makeLamp(340, 54);
  const gearLampMat = makeLamp(340, 98);
  const flapLampMat = makeLamp(340, 142);

  // -------------------------------------------------------------------------
  // Control stick: centred at x = 0, close to the pilot, see-through grip so
  // TEMP/FUEL stay readable through it at every deflection. A dark rubber
  // sleeve follows the shaft out of the fixed bellows gaiter.
  // -------------------------------------------------------------------------
  const stickPivot = new THREE.Group();
  stickPivot.position.set(0, 0.752, -0.05);

  const sleeveParts: THREE.BufferGeometry[] = [
    makeCylinder(0.019, 0.023, 0.050, 12, 0, 0.045, 0, COL.rubber),
    makeTorus(0.020, 0.0030, 0, 0.066, 0, 0x363c41, Math.PI / 2),
  ];
  const mergedSleeve = mergeGeometries(sleeveParts, false);
  for (const g of sleeveParts) g.dispose();
  if (mergedSleeve) {
    const m = new THREE.Mesh(mergedSleeve, sharedMat);
    m.name = 'cockpit_stick_sleeve';
    m.castShadow = false;
    stickPivot.add(m);
  }

  const stickParts: THREE.BufferGeometry[] = [
    makeCylinder(0.0105, 0.0125, 0.066, 10, 0, 0.033, 0, 0x9db3c4),
    makeCylinder(0.024, 0.026, 0.010, 12, 0, 0.060, 0, 0x3f4d59),
    makeCylinder(0.022, 0.0235, 0.040, 12, 0, 0.084, 0, 0x62788a),
    makeSphere(0.022, 0, 0.105, 0, 0x748c9e, 1, 0.55, 1),
    makeColoredBox(0.012, 0.010, 0.010, 0, 0.090, -0.024, 0xd8402f),
    makeColoredBox(0.016, 0.018, 0.012, 0, 0.075, -0.022, COL.brass),
  ];
  const mergedStick = mergeGeometries(stickParts, false);
  for (const g of stickParts) g.dispose();
  if (mergedStick) {
    const stickGlassMat = sharedMat.clone();
    stickGlassMat.transparent = true;
    stickGlassMat.opacity = 0.4;
    stickGlassMat.depthWrite = false;
    const m = new THREE.Mesh(mergedStick, stickGlassMat);
    m.name = 'cockpit_stick_grip';
    m.castShadow = false;
    stickPivot.add(m);
  }
  group.add(stickPivot);

  // -------------------------------------------------------------------------
  // Throttle lever: lower & longer than before, pivoting inside the open-top
  // quadrant housing; never reaches the wall or the panel at idle or WEP.
  // -------------------------------------------------------------------------
  const throttlePivot = new THREE.Group();
  throttlePivot.position.set(-0.27, 0.772, -0.09);
  const thrParts: THREE.BufferGeometry[] = [
    makeColoredBox(0.013, 0.142, 0.015, 0, 0.071, 0, COL.metalLight),
    makeColoredBox(0.017, 0.020, 0.021, 0, 0.008, 0, COL.metal),
    makeCylinder(0.011, 0.013, 0.012, 10, 0, 0.128, 0, COL.brass),
    makeSphere(0.018, 0, 0.142, 0, COL.red, 1, 0.95, 1),
    makeSphere(0.0035, 0, 0.160, 0, 0x9b2b22),
  ];
  const mergedThr = mergeGeometries(thrParts, false);
  for (const g of thrParts) g.dispose();
  if (mergedThr) {
    const m = new THREE.Mesh(mergedThr, sharedMat);
    m.name = 'cockpit_throttle_lever';
    m.castShadow = false;
    throttlePivot.add(m);
  }
  group.add(throttlePivot);

  // -------------------------------------------------------------------------
  // Rudder pedals: compact ribbed pads close to the pilot, ribs on the
  // pilot-facing (+Z local) side, low in the footwell clear of every wall,
  // the side consoles, the rails and the front bulkhead through full travel.
  // -------------------------------------------------------------------------
  const makePedal = (side: 1 | -1): THREE.Group => {
    const pedal = new THREE.Group();
    const parts: THREE.BufferGeometry[] = [
      makeColoredBox(0.074, 0.046, 0.012, 0, 0, 0, 0x8896a2),
      // rolled top/bottom lips
      makeCylinder(0.0065, 0.0065, 0.074, 8, 0, 0.023, 0, 0x5c6771, 0, 0, Math.PI / 2),
      makeCylinder(0.0065, 0.0065, 0.074, 8, 0, -0.023, 0, 0x5c6771, 0, 0, Math.PI / 2),
      // grip ribs on the pilot-facing side (+Z)
      makeColoredBox(0.060, 0.009, 0.008, 0, -0.014, 0.0095, 0x232a30),
      makeColoredBox(0.060, 0.009, 0.008, 0, 0.0, 0.0095, 0x232a30),
      makeColoredBox(0.060, 0.009, 0.008, 0, 0.014, 0.0095, 0x232a30),
      // linkage bracket descending into the guide rail
      makeColoredBox(0.020, 0.040, 0.022, 0, -0.033, -0.002, COL.metal),
      makeColoredBox(0.028, 0.012, 0.026, 0, -0.050, -0.002, COL.metal),
    ];
    const merged = mergeGeometries(parts, false);
    for (const g of parts) g.dispose();
    if (merged) {
      const m = new THREE.Mesh(merged, sharedMat);
      m.name = side > 0 ? 'cockpit_pedal_right' : 'cockpit_pedal_left';
      m.castShadow = false;
      pedal.add(m);
    }
    pedal.position.set(side * 0.105, 0.778, -0.118);
    pedal.rotation.x = -0.42;
    group.add(pedal);
    return pedal;
  };
  const pedalL = makePedal(-1);
  const pedalR = makePedal(1);

  // -------------------------------------------------------------------------
  // Windscreen glass, OP-1 collimator glass and reticle (positions unchanged).
  // -------------------------------------------------------------------------
  const glassGeo = new THREE.BufferGeometry();
  glassGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(
      new Float32Array([
        WIND_BL.x, WIND_BL.y, WIND_BL.z,
        WIND_BR.x, WIND_BR.y, WIND_BR.z,
        WIND_TR.x, WIND_TR.y, WIND_TR.z,
        WIND_BL.x, WIND_BL.y, WIND_BL.z,
        WIND_TR.x, WIND_TR.y, WIND_TR.z,
        WIND_TL.x, WIND_TL.y, WIND_TL.z,
      ]),
      3,
    ),
  );
  glassGeo.computeVertexNormals();
  const frontWindGlass = new THREE.Mesh(
    glassGeo,
    new THREE.MeshBasicMaterial({
      color: 0xaadfff,
      transparent: true,
      opacity: 0.06,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  frontWindGlass.renderOrder = 2;
  frontWindGlass.name = 'cockpit_windscreen_glass';
  group.add(frontWindGlass);

  const combiner = new THREE.Mesh(
    new THREE.PlaneGeometry(0.072, 0.072),
    new THREE.MeshBasicMaterial({
      color: 0x7fd6ff,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  combiner.position.set(0, 1.014, -0.29);
  combiner.renderOrder = 10;
  combiner.rotation.x = Math.PI * 0.24;
  combiner.name = 'cockpit_collimator_glass';
  group.add(combiner);

  const reticleMat = new THREE.MeshBasicMaterial({
    color: 0xffd24c,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
  });
  const reticleRing = new THREE.Mesh(new THREE.RingGeometry(0.017, 0.020, 28), reticleMat);
  reticleRing.position.set(0, 1.014, -0.287);
  const reticleDot = new THREE.Mesh(new THREE.CircleGeometry(0.0028, 12), reticleMat);
  reticleDot.position.copy(reticleRing.position);
  reticleRing.renderOrder = 10;
  reticleDot.renderOrder = 10;
  group.add(reticleRing, reticleDot);

  const tickGeoH = new THREE.PlaneGeometry(0.008, 0.0022);
  const tickGeoV = new THREE.PlaneGeometry(0.0022, 0.008);
  const tickOffsets: Array<[THREE.PlaneGeometry, number, number]> = [
    [tickGeoH, -0.023, 0],
    [tickGeoH, 0.023, 0],
    [tickGeoV, 0, 0.023],
    [tickGeoV, 0, -0.023],
  ];
  for (const [geo, ox, oy] of tickOffsets) {
    const tk = new THREE.Mesh(geo, reticleMat);
    tk.position.set(ox, 1.014 + oy, -0.287);
    tk.renderOrder = 10;
    group.add(tk);
  }

  // Per-aircraft seating: the whole rig (tub, panel, gunsight) shifts and
  // scales together so the camera eye stays on the gunsight ring axis.
  if (layout) {
    group.position.set(layout.offset[0], layout.offset[1], layout.offset[2]);
    const s = layout.scale ?? 1;
    if (s !== 1) group.scale.setScalar(s);
  }

  // Animation state.
  const qTmp = new THREE.Quaternion();
  const upTmp = new THREE.Vector3();
  const fwdTmp = new THREE.Vector3();
  const qInvTmp = new THREE.Quaternion();
  let smoothPitch = 0;
  let smoothRoll = 0;
  let smoothThr = 0;
  let smoothRud = 0;

  return {
    group,
    update: (flight: FlightState, dt = 1 / 60, engineDead = false) => {
      const step = Math.min(0.05, Math.max(0.001, dt));
      const a = 1 - Math.exp(-7.2 * step);
      const dead = (v: number) => (Math.abs(v) < 0.03 ? 0 : v);
      smoothPitch = lerp(smoothPitch, dead(flight.elevatorDeflect), a);
      smoothRoll = lerp(smoothRoll, dead(flight.aileronDeflect), a);
      smoothRud = lerp(smoothRud, dead(flight.rudderDeflect), a);
      smoothThr = lerp(smoothThr, clamp(flight.throttle / 1.1, 0, 1), a * 1.4);

      // Control stick: pitch fore/aft, roll side-to-side.
      stickPivot.rotation.x = smoothPitch > 0 ? smoothPitch * 0.48 : smoothPitch * 0.34;
      stickPivot.rotation.z = -smoothRoll * 0.55;

      // Throttle: tilts aft at idle, upright mid, forward at WEP.
      throttlePivot.rotation.x = lerp(0.50, -0.52, smoothThr);

      // Rudder pedals: yaw right -> right pedal forward/down, left back/up.
      pedalL.position.set(-0.105, 0.778 + smoothRud * 0.004, -0.118 + smoothRud * 0.028);
      pedalR.position.set(0.105, 0.778 - smoothRud * 0.004, -0.118 - smoothRud * 0.028);
      pedalL.rotation.x = -0.42 + smoothRud * 0.14;
      pedalR.rotation.x = -0.42 - smoothRud * 0.14;

      // Analog needles (clockwise sweep mapped from zero-angle bottom-left).
      const dialAngle = (norm: number) => 2.25 - clamp(norm, 0, 1) * 4.5;
      iasNeedle.rotation.z = dialAngle(flight.iasKmh / 550);
      altNeedle.rotation.z = dialAngle((flight.pos.y % 2000) / 2000);
      rpmNeedle.rotation.z = dialAngle(flight.rpm);
      tempNeedle.rotation.z = dialAngle((flight.engineTempC - 40) / 110);
      fuelNeedle.rotation.z = dialAngle(flight.fuelSec / Math.max(1, flight.maxFuelSec));

      // Artificial horizon: bar stays strictly inside the HORIZ dial.
      qTmp.set(flight.quat.x, flight.quat.y, flight.quat.z, flight.quat.w);
      qInvTmp.copy(qTmp).invert();
      upTmp.set(0, 1, 0).applyQuaternion(qInvTmp);
      fwdTmp.set(0, 0, -1).applyQuaternion(qTmp);
      horizPivot.rotation.z = -Math.atan2(upTmp.x, upTmp.y);
      horizBar.position.y = clamp(-fwdTmp.y * 0.022, -0.020, 0.020);

      // Warning lamps: WEP/engine = green normally, yellow blinking on
      // overheat, solid red when dead; GEAR = green down, amber transit;
      // FLAPS = green combat, blue landing.
      const now = performance.now();
      const engTemp = flight.engineTempC;
      const engineDeadLamp = engineDead || flight.fuelSec <= 0;
      wepLampMat.color.setHex(
        engineDeadLamp
          ? 0xff3b2d
          : engTemp >= 118
            ? Math.sin(now * 0.03) > 0
              ? 0xffc93d
              : 0x2a1e05
            : flight.throttle > 1.01
              ? 0x3dff7a
              : 0x2b1512,
      );
      gearLampMat.color.setHex(
        flight.gearDown && flight.gearPos > 0.9
          ? 0x3dff7a
          : flight.gearPos > 0.08 && flight.gearPos < 0.98
            ? Math.sin(now * 0.012) > 0
              ? 0xffc93d
              : 0x2a1e05
            : 0x10271a,
      );
      flapLampMat.color.setHex(
        flight.flapsStage === 2 ? 0x4cc3ff : flight.flapsStage === 1 ? 0x3dff7a : 0x121a24,
      );
    },
  };
}
