import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FlightState } from '../physics/aerodynamics';
import { clamp, lerp } from '../physics/math';
import { getSharedToyMaterial } from '../render/toonPbrMaterial';

export interface CockpitInteriorRig {
  group: THREE.Group;
  update: (flight: FlightState) => void;
}

let cachedGaugeTex: THREE.CanvasTexture | null = null;

function getGaugePanelTexture(): THREE.CanvasTexture {
  if (cachedGaugeTex) return cachedGaugeTex;
  if (typeof document === 'undefined') {
    cachedGaugeTex = new THREE.Texture() as THREE.CanvasTexture;
    return cachedGaugeTex;
  }

  const w = 512;
  const h = 192;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Matte WWII dark slate-olive steel backing
  ctx.fillStyle = '#20262b';
  ctx.fillRect(0, 0, w, h);

  // Subtle brushed metal highlight + top rivet line
  ctx.fillStyle = '#2a3238';
  ctx.fillRect(10, 10, w - 20, h - 20);
  ctx.strokeStyle = '#14191d';
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, w - 16, h - 16);

  const dials: Array<{ cx: number; cy: number; r: number; label: string; redArc?: boolean }> = [
    { cx: 102, cy: 52, r: 40, label: 'IAS', redArc: true },
    { cx: 256, cy: 52, r: 43, label: 'HORIZ' },
    { cx: 410, cy: 52, r: 40, label: 'ALT' },
    { cx: 102, cy: 140, r: 38, label: 'RPM' },
    { cx: 256, cy: 140, r: 38, label: 'TEMP', redArc: true },
    { cx: 410, cy: 140, r: 38, label: 'FUEL' },
  ];

  for (const d of dials) {
    // Bezel ring
    ctx.beginPath();
    ctx.arc(d.cx, d.cy, d.r + 4, 0, Math.PI * 2);
    ctx.fillStyle = '#121619';
    ctx.fill();

    // Inner dial face
    ctx.beginPath();
    ctx.arc(d.cx, d.cy, d.r, 0, Math.PI * 2);
    if (d.label === 'HORIZ') {
      ctx.fillStyle = '#254c73';
      ctx.fill();
      ctx.save();
      ctx.beginPath();
      ctx.arc(d.cx, d.cy, d.r, 0, Math.PI, false);
      ctx.fillStyle = '#4e3c2b';
      ctx.fill();
      ctx.restore();
    } else {
      ctx.fillStyle = '#171c20';
      ctx.fill();
    }

    // Tick marks
    const tickCount = 12;
    for (let t = 0; t <= tickCount; t++) {
      const a = Math.PI * 0.78 + (t / tickCount) * Math.PI * 1.44;
      const r0 = d.r * (t % 3 === 0 ? 0.72 : 0.82);
      const r1 = d.r * 0.94;
      ctx.beginPath();
      ctx.moveTo(d.cx + Math.cos(a) * r0, d.cy + Math.sin(a) * r0);
      ctx.lineTo(d.cx + Math.cos(a) * r1, d.cy + Math.sin(a) * r1);
      ctx.strokeStyle = d.redArc && t >= 10 ? '#e5534b' : '#dce6ef';
      ctx.lineWidth = t % 3 === 0 ? 2.2 : 1.2;
      ctx.stroke();
    }

    ctx.fillStyle = '#b9c8d6';
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(d.label, d.cx, d.cy + d.r * 0.56);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cachedGaugeTex = tex;
  return tex;
}

function makeColoredBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  hex: number,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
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
  for (const k of Object.keys(g.attributes)) {
    if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
  }
  return g;
}

function makeBeamBetween(
  a: THREE.Vector3,
  b: THREE.Vector3,
  thickness: number,
  hex: number,
  overlap = 0.016,
): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length() + overlap;
  dir.normalize();
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);

  const g = new THREE.BoxGeometry(thickness, len, thickness).toNonIndexed();
  g.applyQuaternion(q);
  g.translate(mid.x, mid.y, mid.z);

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

const WIND_BL = new THREE.Vector3(-0.29, 0.942, -0.265);
const WIND_BR = new THREE.Vector3(0.29, 0.942, -0.265);
const WIND_TL = new THREE.Vector3(-0.252, 1.165, -0.185);
const WIND_TR = new THREE.Vector3(0.252, 1.165, -0.185);

/**
 * Builds an animated first-person Polikarpov I-16 open-cockpit interior mounted cleanly
 * above the upper fuselage saddle so zero exterior shell geometry clips interior parts:
 * - 6-dial WWII instrument panel with live rotating needles & artificial horizon
 * - Center-mounted control stick responding in pitch & roll
 * - Left-sill red-knob throttle quadrant lever
 * - Dual rudder pedals + OP-1 glowing reflector gunsight
 */
export function createCockpitInterior(): CockpitInteriorRig {
  const group = new THREE.Group();
  group.name = 'I16_CockpitInterior';
  group.visible = false;

  const sharedMat = getSharedToyMaterial({
    color: 0xffffff,
    roughness: 0.55,
    metalness: 0.08,
    rimStrength: 0.12,
    vertexColors: true,
  });

  // Static merged interior architecture (tub sills, glare shield hood, consoles, frame, windshield struts)
  const staticGeos: THREE.BufferGeometry[] = [
    // Opaque interior floor & bulkhead baffle sealing bottom gap against see-through fuselage backface
    makeColoredBox(0.72, 0.03, 0.46, 0, 0.725, -0.13, 0x161a1d),
    makeColoredBox(0.68, 0.16, 0.04, 0, 0.775, -0.32, 0x181c20),
    // Dashboard surround & recessed housing tilted comfortably into pilot sightline
    makeColoredBox(0.62, 0.21, 0.048, 0, 0.855, -0.255, 0x2a3136, 0.16, 0, 0),
    // Slim anti-glare upper coaming lip over gauges (keeps all 6 dials cleanly visible!)
    makeColoredBox(0.64, 0.022, 0.072, 0, 0.946, -0.275, 0x1c2125, -0.05, 0, 0),
    // Left & right cockpit upper side consoles / leather coaming sills
    makeColoredBox(0.065, 0.11, 0.62, -0.355, 0.78, -0.01, 0x2e3631),
    makeColoredBox(0.065, 0.11, 0.62, 0.355, 0.78, -0.01, 0x2e3631),
    makeColoredBox(0.055, 0.032, 0.60, -0.36, 0.835, -0.01, 0x4b2f21), // Left leather trim
    makeColoredBox(0.055, 0.032, 0.60, 0.36, 0.835, -0.01, 0x4b2f21), // Right leather trim
    // High slim open-cockpit windshield side pillars & upper bow welded cleanly at shared 3D corners
    makeBeamBetween(WIND_BL, WIND_TL, 0.016, 0x262d33, 0.016),
    makeBeamBetween(WIND_BR, WIND_TR, 0.016, 0x262d33, 0.016),
    makeBeamBetween(WIND_TL, WIND_TR, 0.016, 0x262d33, 0.018),
    // Left throttle quadrant housing
    makeColoredBox(0.055, 0.075, 0.16, -0.275, 0.81, -0.09, 0x1a1e22),
    // Stick rubber dust boot & base bracket on center console
    makeColoredBox(0.085, 0.038, 0.085, 0, 0.765, -0.085, 0x171a1d),
    // Right trim wheel & map box
    makeColoredBox(0.04, 0.075, 0.14, 0.29, 0.805, -0.10, 0x22292e),
    // OP-1 Reflector gunsight pedestal base
    makeColoredBox(0.048, 0.036, 0.068, 0, 0.96, -0.29, 0x1b2025),
    // Twin rudder guide rails
    makeColoredBox(0.38, 0.018, 0.09, 0, 0.745, -0.22, 0x23292e),
  ];

  const mergedStatic = mergeGeometries(staticGeos, false);
  for (const g of staticGeos) g.dispose();
  if (mergedStatic) {
    const m = new THREE.Mesh(mergedStatic, sharedMat);
    m.name = 'cockpit_static_tub';
    m.castShadow = false;
    m.receiveShadow = true;
    group.add(m);
  }

  // Canvas-textured 6-gauge instrument panel plate
  const dialPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(0.56, 0.185),
    new THREE.MeshBasicMaterial({ map: getGaugePanelTexture() }),
  );
  dialPlane.position.set(0, 0.86, -0.228);
  dialPlane.rotation.x = 0.16;
  group.add(dialPlane);

  // Live Gauge Needles (local panel space anchored to dialPlane transform!)
  const panelFrame = new THREE.Group();
  panelFrame.position.copy(dialPlane.position);
  panelFrame.rotation.copy(dialPlane.rotation);
  group.add(panelFrame);

  const needleMat = new THREE.MeshBasicMaterial({ color: 0xffe8a6 });
  const makeNeedle = (cxPx: number, cyPx: number, len: number): THREE.Group => {
    const u = (cxPx / 512 - 0.5) * 0.56;
    const v = (0.5 - cyPx / 192) * 0.185;
    const pivot = new THREE.Group();
    pivot.position.set(u, v, 0.004);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.0038, len, 0.002), needleMat);
    bar.position.y = len * 0.42;
    pivot.add(bar);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.003, 8), needleMat);
    hub.rotation.x = Math.PI / 2;
    pivot.add(hub);
    panelFrame.add(pivot);
    return pivot;
  };

  const iasNeedle = makeNeedle(102, 52, 0.030);
  const altNeedle = makeNeedle(410, 52, 0.030);
  const rpmNeedle = makeNeedle(102, 140, 0.028);
  const tempNeedle = makeNeedle(256, 140, 0.028);
  const fuelNeedle = makeNeedle(410, 140, 0.028);

  // Artificial horizon bar
  const horizPivot = new THREE.Group();
  horizPivot.position.set(0, (0.5 - 52 / 192) * 0.185, 0.004);
  const horizBar = new THREE.Mesh(
    new THREE.BoxGeometry(0.068, 0.0035, 0.002),
    new THREE.MeshBasicMaterial({ color: 0xffd24c }),
  );
  horizPivot.add(horizBar);
  panelFrame.add(horizPivot);

  // Animated Control Stick (РУС / Joystick — raised into crisp lower-center sightline)
  const stickPivot = new THREE.Group();
  stickPivot.position.set(0, 0.765, -0.085);
  const stickParts: THREE.BufferGeometry[] = [
    makeColoredBox(0.022, 0.155, 0.022, 0, 0.078, 0, 0x2f373e), // steel shaft
    makeColoredBox(0.034, 0.058, 0.036, 0, 0.172, 0.004, 0x16181c), // grip
    makeColoredBox(0.016, 0.014, 0.012, 0, 0.20, -0.008, 0xd83b2d), // red trigger button
    makeColoredBox(0.012, 0.022, 0.018, 0, 0.182, -0.020, 0xc79a3b), // brass trigger
  ];
  const mergedStick = mergeGeometries(stickParts, false);
  for (const g of stickParts) g.dispose();
  if (mergedStick) {
    stickPivot.add(new THREE.Mesh(mergedStick, sharedMat));
  }
  group.add(stickPivot);

  // Animated Left-Sill Throttle Lever with Red Ball Knob
  const throttlePivot = new THREE.Group();
  throttlePivot.position.set(-0.255, 0.825, -0.09);
  const thrParts: THREE.BufferGeometry[] = [
    makeColoredBox(0.012, 0.088, 0.014, 0, 0.044, 0, 0x9aa4ae),
    makeColoredBox(0.03, 0.028, 0.028, -0.004, 0.092, 0, 0xd93c32),
  ];
  const mergedThr = mergeGeometries(thrParts, false);
  for (const g of thrParts) g.dispose();
  if (mergedThr) {
    throttlePivot.add(new THREE.Mesh(mergedThr, sharedMat));
  }
  group.add(throttlePivot);

  // Animated Rudder Pedals
  const pedalL = new THREE.Mesh(
    new THREE.BoxGeometry(0.085, 0.055, 0.018),
    getSharedToyMaterial({ color: 0x3b444d, roughness: 0.55 }),
  );
  pedalL.position.set(-0.13, 0.76, -0.22);
  const pedalR = pedalL.clone();
  pedalR.position.x = 0.13;
  group.add(pedalL, pedalR);

  // Sleek crystal-clear curved windscreen glass fitted flush inside the 4 corner vertices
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
  group.add(frontWindGlass);

  const combiner = new THREE.Mesh(
    new THREE.PlaneGeometry(0.068, 0.068),
    new THREE.MeshBasicMaterial({
      color: 0x7fd6ff,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  combiner.position.set(0, 0.99, -0.29);
  combiner.rotation.x = Math.PI * 0.24;
  group.add(combiner);

  const reticleMat = new THREE.MeshBasicMaterial({
    color: 0xffbe3b,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
  });
  const reticleRing = new THREE.Mesh(new THREE.RingGeometry(0.015, 0.0175, 24), reticleMat);
  reticleRing.position.set(0, 0.99, -0.287);
  const reticleDot = new THREE.Mesh(new THREE.CircleGeometry(0.0028, 12), reticleMat);
  reticleDot.position.copy(reticleRing.position);
  group.add(reticleRing, reticleDot);

  // Reused temporaries for horizon extraction
  const qTmp = new THREE.Quaternion();
  const upTmp = new THREE.Vector3();
  const fwdTmp = new THREE.Vector3();

  return {
    group,
    update: (flight: FlightState) => {
      // 1. Control Stick (elevator pitch + aileron roll)
      stickPivot.rotation.x = flight.elevatorDeflect * 0.34;
      stickPivot.rotation.z = -flight.aileronDeflect * 0.36;

      // 2. Left Throttle Lever (tilts aft at 0%, upright ~50%, forward to WEP)
      throttlePivot.rotation.x = lerp(0.56, -0.58, clamp(flight.throttle / 1.1, 0, 1));

      // 3. Rudder Pedals shift forward/back
      pedalL.position.z = -0.22 + flight.rudderDeflect * 0.042;
      pedalR.position.z = -0.22 - flight.rudderDeflect * 0.042;

      // 4. Analog Dial Needles (clockwise sweep mapped from zero-angle top)
      const dialAngle = (norm: number) => 2.25 - clamp(norm, 0, 1) * 4.5;
      iasNeedle.rotation.z = dialAngle(flight.iasKmh / 550);
      altNeedle.rotation.z = dialAngle((flight.pos.y % 2000) / 2000);
      rpmNeedle.rotation.z = dialAngle(flight.rpm);
      tempNeedle.rotation.z = dialAngle((flight.engineTempC - 40) / 110);
      fuelNeedle.rotation.z = dialAngle(flight.fuelSec / Math.max(1, flight.maxFuelSec));

      // 5. Artificial Horizon Roll & Pitch Bar
      qTmp.set(flight.quat.x, flight.quat.y, flight.quat.z, flight.quat.w);
      upTmp.set(0, 1, 0).applyQuaternion(qTmp.clone().invert());
      fwdTmp.set(0, 0, -1).applyQuaternion(qTmp);
      horizPivot.rotation.z = -Math.atan2(upTmp.x, upTmp.y);
      horizBar.position.y = clamp(-fwdTmp.y * 0.022, -0.02, 0.02);
    },
  };
}
