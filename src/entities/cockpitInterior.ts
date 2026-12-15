import * as THREE from 'three';



import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';



import { FlightState } from '../physics/aerodynamics';



import { clamp, lerp } from '../physics/math';



import { getSharedToyMaterial } from '../render/toonPbrMaterial';







export interface CockpitInteriorRig {



  group: THREE.Group;



  update: (flight: FlightState, dt?: number, engineDead?: boolean) => void;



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

      ctx.closePath();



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



    makeColoredBox(0.68, 0.07, 0.04, 0, 0.70, -0.34, 0x181c20),



    // Dashboard surround removed from static merge: housing now lives in the tilted panel group below



    // Slim anti-glare upper coaming lip over gauges (keeps all 6 dials cleanly visible!)



    makeColoredBox(0.64, 0.014, 0.06, 0, 1.07, -0.29, 0x1c2125, -0.05, 0, 0),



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



    // Stick rubber dust boot & base bracket on center console (low, between the knees)



    makeColoredBox(0.085, 0.038, 0.085, 0, 0.737, -0.20, 0x171a1d),



    // Right trim wheel & map box



    makeColoredBox(0.04, 0.075, 0.14, 0.29, 0.805, -0.10, 0x22292e),



    // OP-1 Reflector gunsight pedestal base (bore-aligned to eye (0, 1.045, 0.06))



    makeColoredBox(0.048, 0.052, 0.068, 0, 0.972, -0.29, 0x1b2025),



    // Twin rudder guide rails



    makeColoredBox(0.38, 0.018, 0.09, 0, 0.745, -0.22, 0x3a434c),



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







  // Instrument panel as ONE tilted group (Yak-style: face leans slightly AWAY,



  // top edge forward) — housing, dial plate, needles and warning lamps share



  // the transform so they can never drift apart.



  const panelGroup = new THREE.Group();



  panelGroup.position.set(0, 0.88, -0.262);



  panelGroup.rotation.x = -0.1;



  group.add(panelGroup);







  const housing = new THREE.Mesh(



    new THREE.BoxGeometry(0.62, 0.21, 0.048),



    getSharedToyMaterial({ color: 0x2a3136, roughness: 0.6 }),



  );



  panelGroup.add(housing);







  // Canvas-textured 6-gauge instrument panel plate (proud of the housing face)



  const dialPlane = new THREE.Mesh(



    new THREE.PlaneGeometry(0.56, 0.185),



    new THREE.MeshBasicMaterial({ map: getGaugePanelTexture() }),



  );



  dialPlane.position.set(0, 0, 0.026);



  panelGroup.add(dialPlane);







  // Live Gauge Needles (panel-local space)



  const panelFrame = panelGroup;







  const needleMat = new THREE.MeshBasicMaterial({ color: 0xffe8a6 });



  const makeNeedle = (cxPx: number, cyPx: number, len: number): THREE.Group => {



    const u = (cxPx / 512 - 0.5) * 0.56;



    const v = (0.5 - cyPx / 192) * 0.185;



    const pivot = new THREE.Group();



    pivot.position.set(u, v, 0.030);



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



  horizPivot.position.set(0, (0.5 - 52 / 192) * 0.185, 0.030);



  const horizBar = new THREE.Mesh(



    new THREE.BoxGeometry(0.068, 0.0035, 0.002),



    new THREE.MeshBasicMaterial({ color: 0xffd24c }),



  );



  horizPivot.add(horizBar);



  panelFrame.add(horizPivot);







  // Warning lamps (Yak-9 had real gear indicator lamps; unlabeled jewels).



  // Vertical column on the right edge of the panel — clear of the stick swing.
  // Top→bottom: WEP (red), GEAR (green), FLAPS (red combat / yellow landing).



  const lampGeo = new THREE.CircleGeometry(0.0075, 12);



  const makeLamp = (x: number, y: number): THREE.MeshBasicMaterial => {



    const mat = new THREE.MeshBasicMaterial({ color: 0x14181c, toneMapped: false });



    const lamp = new THREE.Mesh(lampGeo, mat);



    lamp.position.set(x, y, 0.028);



    panelGroup.add(lamp);



    const rim = new THREE.Mesh(new THREE.RingGeometry(0.0075, 0.0095, 12), needleMat);



    rim.position.set(x, y, 0.027);



    panelGroup.add(rim);



    return mat;



  };



  const wepLampMat = makeLamp(0.24, 0.045);



  const gearLampMat = makeLamp(0.24, 0);



  const flapLampMat = makeLamp(0.24, -0.045);







  // Animated Control Stick (РУС / Joystick — low between the knees, big travel)



  const stickPivot = new THREE.Group();



  stickPivot.position.set(0, 0.69, -0.19);



  const stickParts: THREE.BufferGeometry[] = [



    makeColoredBox(0.032, 0.09, 0.032, 0, 0.045, 0, 0x9aa6b4), // steel shaft (short/low: grip stays well below the sight line)



    makeColoredBox(0.046, 0.055, 0.05, 0, 0.105, 0.004, 0x565e68), // grip



    makeColoredBox(0.02, 0.018, 0.014, 0, 0.132, -0.008, 0xd83b2d), // red trigger button



    makeColoredBox(0.014, 0.024, 0.02, 0, 0.112, -0.022, 0xc79a3b), // brass trigger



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







  // Animated Rudder Pedals — arms + ribbed pads in the footwell



  const pedalMat = getSharedToyMaterial({ color: 0xe8f0f8, roughness: 0.4 });

  const ribMat = getSharedToyMaterial({ color: 0x2c333b, roughness: 0.6 });



  const armMat = getSharedToyMaterial({ color: 0x39414a, roughness: 0.55 });



  const makePedal = (side: 1 | -1): THREE.Group => {



    const pedal = new THREE.Group();



    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.022, 0.16), armMat);



    arm.position.set(0, -0.045, 0.09);



    pedal.add(arm);



    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.09, 0.02), pedalMat);



    pedal.add(pad);



    for (let r = 0; r < 3; r++) {



      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.014, 0.012), ribMat);



      rib.position.set(0, -0.022 + r * 0.022, 0.013);



      pedal.add(rib);



    }



    pedal.position.set(side * 0.125, 0.77, -0.27); // above floor plate (0.725) but below panel bottom edge — never covers gauges



    pedal.rotation.x = 0.5; // pad face tilted up toward the pilot's boots



    group.add(pedal);



    return pedal;



  };



  const pedalL = makePedal(-1);



  const pedalR = makePedal(1);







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







  // 4 short collimator tick bars matching optical sight center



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







  // Reused temporaries & low-pass smoothing state so stick/pedals move fluidly without Instructor twitching



  const qTmp = new THREE.Quaternion();



  const upTmp = new THREE.Vector3();



  const fwdTmp = new THREE.Vector3();



  let smoothPitch = 0;



  let smoothRoll = 0;



  let smoothThr = 0;



  let smoothRud = 0;







  return {



    group,



    update: (flight: FlightState, dt = 1 / 60, engineDead = false) => {



      const a = 1 - Math.exp(-7.2 * Math.min(0.05, Math.max(0.001, dt)));



      const dead = (v: number) => (Math.abs(v) < 0.03 ? 0 : v);



      smoothPitch = lerp(smoothPitch, dead(flight.elevatorDeflect), a);



      smoothRoll = lerp(smoothRoll, dead(flight.aileronDeflect), a);



      smoothRud = lerp(smoothRud, dead(flight.rudderDeflect), a);



      smoothThr = lerp(smoothThr, clamp(flight.throttle / 1.1, 0, 1), a * 1.4);







      // 1. Control Stick (smoothly damped elevator pitch + aileron roll)



      // Fore-aft throw is along the view axis (foreshortened), so it needs a



      // larger angle than roll to read clearly from the pilot seat. Pivot



      // sits aft of the panel; at full push the grip stops well short of it.



      stickPivot.rotation.x = smoothPitch > 0 ? smoothPitch * 0.48 : smoothPitch * 0.34;



      stickPivot.rotation.z = -smoothRoll * 0.55;







      // 2. Left Throttle Lever (tilts aft at 0%, upright ~50%, forward to WEP)



      throttlePivot.rotation.x = lerp(0.56, -0.58, smoothThr);







      // 3. Rudder Pedals shift forward/back



      // Rudder pedals: travel + tilt so rudder input reads at a glance



      // (yaw right -> right pedal forward/down, left pedal back/up).



      pedalL.position.z = -0.27 + smoothRud * 0.05;



      pedalR.position.z = -0.27 - smoothRud * 0.05;



      pedalL.rotation.x = 0.5 - smoothRud * 0.18;



      pedalR.rotation.x = 0.5 + smoothRud * 0.18;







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







      // 6. Warning lamps: WEP red, gear green, flaps red/yellow/off



      const engTemp = flight.engineTempC;
      // Engine state lamp (user spec): WEP on = green; overheating = blinking
      // YELLOW at the gear-transit rate; engine dead for any reason (killed,
      // propeller gone, fuel exhausted) = solid red.
      const engineDeadLamp = engineDead || flight.fuelSec <= 0;
      wepLampMat.color.setHex(
        engineDeadLamp
          ? 0xff3b2d
          : engTemp >= 118
            ? Math.sin(performance.now() * 0.03) > 0
              ? 0xffc93d
              : 0x2a1e05
            : flight.throttle > 1.01
              ? 0x3dff7a
              : 0x0e2a18,
      );



      gearLampMat.color.setHex(
        flight.gearDown && flight.gearPos > 0.9
          ? 0x3dff7a // fully down and locked = green
          : flight.gearPos > 0.08 && flight.gearPos < 0.98
            ? Math.sin(performance.now() * 0.012) > 0
              ? 0xffc93d // in transit (extending or retracting) = blinking amber
              : 0x2a1e05
            : 0x0e2a18, // fully up = off
      );



      flapLampMat.color.setHex(flight.flapsStage === 2 ? 0x4cc3ff : flight.flapsStage === 1 ? 0x3dff7a : 0x14181c); // combat = green, landing = blue (user spec)



    },



  };



}



