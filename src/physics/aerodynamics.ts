import { AircraftSpec, PartId } from '../data/aircraft';
import { DamageEvent, DamageModelState, applyPartDamage, computeCurrentMassKg, triggerFullBreakup } from './damage';
import {
  Quat,
  Vec3,
  airDensityAtAlt,
  clamp,
  lerp,
  qConj,
  qFromYawPitchRoll,
  qInvRotateVec,
  qMul,
  qNorm,
  qRotateVec,
  v3,
  v3Add,
  v3Cross,
  v3Dot,
  v3Len,
  v3Norm,
  v3Scale,
  v3Sub,
} from './math';

export type FlapsStage = 0 | 1 | 2 | 3; // 0: Raised, 1: Combat, 2: Takeoff, 3: Landing

export const FLAPS_LABELS_RU: Record<FlapsStage, string> = {
  0: 'УБРАНЫ',
  1: 'БОЙ',
  2: 'ВЗЛЁТ',
  3: 'ПОСАДКА',
};

export interface FlightControlsInput {
  /** Desired roll command [-1..+1], +1 = roll right */
  roll: number;
  /** Desired pitch command [-1..+1], +1 = nose up */
  pitch: number;
  /** Desired yaw command [-1..+1], +1 = nose right */
  yaw: number;
  /** Throttle [0..1.1], >1.0 is WEP */
  throttle: number;
  /** Gear toggle target (true = down) */
  gearDown: boolean;
  /** Flaps stage */
  flapsStage: FlapsStage;
  /** Wheel brakes [0..1] */
  brake: number;
}

export interface FlightState {
  id: string;
  pos: Vec3;
  vel: Vec3;
  quat: Quat;
  angVel: Vec3; // body space: x=pitch rate (+up), y=yaw rate (-right/+left), z=roll rate (-right/+left)
  throttle: number;
  rpm: number;
  wepTemp: number; // 0..1 overheat gauge
  gearPos: number; // 0=up, 1=down
  flapsPos: number; // 0..1
  flapsStage: FlapsStage;
  gearDown: boolean;
  brake: number;
  aileronDeflect: number;
  elevatorDeflect: number;
  rudderDeflect: number;
  propAngle: number;
  iasKmh: number;
  tasKmh: number;
  aoaDeg: number;
  gLoad: number;
  climbMs: number;
  isStalling: boolean;
  isOverspeed: boolean;
  isOnGround: boolean;
  onRunway: boolean;
  overspeedTimer: number;
  overGTimer: number;
}

export const TAILDRAGGER_PITCH_RAD = 0.285;

export function createFlightState(
  id: string,
  pos: Vec3,
  yawRad: number,
  initialSpeedMs = 0,
  gearDown = true,
): FlightState {
  const pitchRad = initialSpeedMs < 2 && gearDown ? TAILDRAGGER_PITCH_RAD : 0;
  const quat: Quat = qFromYawPitchRoll(yawRad, pitchRad, 0);
  const fwd = qRotateVec(quat, { x: 0, y: 0, z: -1 });
  const vel = v3Scale(fwd, initialSpeedMs);
  return {
    id,
    pos: { ...pos },
    vel,
    quat,
    angVel: v3(0, 0, 0),
    throttle: initialSpeedMs > 5 ? 0.85 : 0.0,
    rpm: initialSpeedMs > 5 ? 0.85 : 0.22,
    wepTemp: 0,
    gearPos: gearDown ? 1 : 0,
    flapsPos: 0,
    flapsStage: 0,
    gearDown,
    brake: 0,
    aileronDeflect: 0,
    elevatorDeflect: 0,
    rudderDeflect: 0,
    propAngle: 0,
    iasKmh: initialSpeedMs * 3.6,
    tasKmh: initialSpeedMs * 3.6,
    aoaDeg: 0,
    gLoad: 1,
    climbMs: 0,
    isStalling: false,
    isOverspeed: false,
    isOnGround: initialSpeedMs < 1,
    onRunway: false,
    overspeedTimer: 0,
    overGTimer: 0,
  };
}

interface AeroPanel {
  partId: PartId;
  pos: Vec3;
  aileronForcePos?: Vec3;
  normal: Vec3; // unit lift direction in body space
  area: number;
  aspectRatio: number;
  cd0: number;
  clZero: number;
  clSlope: number;
  clMax: number;
  stallDeg: number;
  aileronSign: number; // +1 for left wing, -1 for right wing
  flapWeight: number;
  elevatorWeight: number;
  rudderWeight: number;
}

const I16_PANELS: readonly AeroPanel[] = [
  {
    partId: 'fuselage',
    pos: { x: 0, y: -0.05, z: -0.08 },
    normal: { x: 0, y: 1, z: 0 },
    area: 3.4,
    aspectRatio: 3.2,
    cd0: 0.018,
    clZero: 0.14,
    clSlope: 3.1,
    clMax: 1.05,
    stallDeg: 18.0,
    aileronSign: 0,
    flapWeight: 0.35,
    elevatorWeight: 0,
    rudderWeight: 0,
  },
  {
    partId: 'wing_l',
    pos: { x: -2.05, y: -0.05, z: -0.05 },
    aileronForcePos: { x: -3.25, y: -0.05, z: -0.05 },
    normal: { x: 0.06, y: 0.9982, z: 0 }, // 3.4 deg dihedral
    area: 5.57,
    aspectRatio: 5.57,
    cd0: 0.0105,
    clZero: 0.16,
    clSlope: 4.85,
    clMax: 1.42,
    stallDeg: 15.8,
    aileronSign: 1,
    flapWeight: 1,
    elevatorWeight: 0,
    rudderWeight: 0,
  },
  {
    partId: 'wing_r',
    pos: { x: 2.05, y: -0.05, z: -0.05 },
    aileronForcePos: { x: 3.25, y: -0.05, z: -0.05 },
    normal: { x: -0.06, y: 0.9982, z: 0 },
    area: 5.57,
    aspectRatio: 5.57,
    cd0: 0.0105,
    clZero: 0.16,
    clSlope: 4.85,
    clMax: 1.42,
    stallDeg: 15.8,
    aileronSign: -1,
    flapWeight: 1,
    elevatorWeight: 0,
    rudderWeight: 0,
  },
  {
    partId: 'tail_h_l',
    pos: { x: -0.78, y: 0.08, z: 2.65 },
    normal: { x: 0, y: 1, z: 0 },
    area: 1.38,
    aspectRatio: 4.0,
    cd0: 0.009,
    clZero: -0.02,
    clSlope: 4.1,
    clMax: 1.25,
    stallDeg: 17,
    aileronSign: 0,
    flapWeight: 0,
    elevatorWeight: 1,
    rudderWeight: 0,
  },
  {
    partId: 'tail_h_r',
    pos: { x: 0.78, y: 0.08, z: 2.65 },
    normal: { x: 0, y: 1, z: 0 },
    area: 1.38,
    aspectRatio: 4.0,
    cd0: 0.009,
    clZero: -0.02,
    clSlope: 4.1,
    clMax: 1.25,
    stallDeg: 17,
    aileronSign: 0,
    flapWeight: 0,
    elevatorWeight: 1,
    rudderWeight: 0,
  },
  {
    partId: 'tail_v',
    pos: { x: 0, y: 0.58, z: 2.85 },
    normal: { x: 1, y: 0, z: 0 },
    area: 2.85,
    aspectRatio: 2.5,
    cd0: 0.010,
    clZero: 0.0,
    clSlope: 4.8,
    clMax: 1.35,
    stallDeg: 22,
    aileronSign: 0,
    flapWeight: 0,
    elevatorWeight: 0,
    rudderWeight: 1,
  },
];

function computeCl(alphaRad: number, clZero: number, clSlope: number, clMax: number, stallDeg: number): number {
  const stallRad = (stallDeg * Math.PI) / 180;
  const absA = Math.abs(alphaRad);
  const raw = clZero + clSlope * alphaRad;
  if (absA <= stallRad) {
    return clamp(raw, -clMax, clMax);
  }
  // Smooth post-stall blend into flat-plate sin(2*alpha) lift
  const postStall = 1.05 * Math.sin(2.0 * alphaRad);
  const t = clamp((absA - stallRad) / (10 * Math.PI / 180), 0, 1);
  const peak = alphaRad >= 0 ? clMax : -clMax;
  return lerp(peak, postStall, t);
}

export interface TerrainQueryFn {
  (x: number, z: number): { height: number; onRunway: boolean };
}

export function stepFlightPhysics(
  state: FlightState,
  spec: AircraftSpec,
  damage: DamageModelState,
  input: FlightControlsInput,
  dt: number,
  terrainQuery: TerrainQueryFn,
  windTurbulence?: Vec3,
): DamageEvent[] {
  const events: DamageEvent[] = [];
  if (dt <= 0) return events;

  // Smooth actuator rates
  state.throttle = clamp(input.throttle, 0, 1.1);
  state.gearDown = input.gearDown;
  state.flapsStage = input.flapsStage;
  state.brake = clamp(input.brake, 0, 1);

  const gearTarget = state.gearDown ? 1 : 0;
  const gearRate = 1 / 2.6;
  if (Math.abs(state.gearPos - gearTarget) < gearRate * dt) {
    state.gearPos = gearTarget;
  } else {
    state.gearPos += Math.sign(gearTarget - state.gearPos) * gearRate * dt;
  }

  const flapTargets = [0, 0.25, 0.55, 1.0];
  const flapTarget = flapTargets[state.flapsStage];
  state.flapsPos = lerp(state.flapsPos, flapTarget, 1 - Math.exp(-5 * dt));

  // Control surface deflections
  const aileronCmd = clamp(input.roll, -1, 1);
  const elevatorCmd = clamp(input.pitch, -1, 1);
  const rudderCmd = clamp(input.yaw, -1, 1);

  state.aileronDeflect = lerp(state.aileronDeflect, aileronCmd, 1 - Math.exp(-16 * dt));
  state.elevatorDeflect = lerp(state.elevatorDeflect, elevatorCmd, 1 - Math.exp(-14 * dt));
  state.rudderDeflect = lerp(state.rudderDeflect, rudderCmd, 1 - Math.exp(-12 * dt));

  // WEP heat management
  if (state.throttle > 1.01 && !damage.engineDead) {
    state.wepTemp = clamp(state.wepTemp + dt / spec.wepOverheatSec, 0, 1);
  } else {
    state.wepTemp = clamp(state.wepTemp - dt / (spec.wepOverheatSec * 0.7), 0, 1);
  }

  const effectiveThrottle =
    damage.engineDead || damage.parts.propeller.detached
      ? 0
      : state.wepTemp >= 0.99
        ? Math.min(state.throttle, 1.0)
        : state.throttle;

  const targetRpm = damage.engineDead ? 0 : Math.max(0.20, effectiveThrottle);
  state.rpm = lerp(state.rpm, targetRpm, 1 - Math.exp(-4.5 * dt));
  state.propAngle = (state.propAngle + (8 + state.rpm * 62) * dt) % (Math.PI * 2);

  const alt = Math.max(0, state.pos.y);
  const rho = airDensityAtAlt(alt);
  const vBody = qInvRotateVec(state.quat, state.vel);
  const airspeed = v3Len(vBody);
  const forwardSpeed = Math.max(0, -vBody.z);

  state.tasKmh = airspeed * 3.6;
  state.iasKmh = airspeed * Math.sqrt(rho / 1.225) * 3.6;
  state.climbMs = state.vel.y;

  // Compute main wing AoA
  if (airspeed > 3) {
    state.aoaDeg = (Math.atan2(-vBody.y, Math.max(1, -vBody.z)) * 180) / Math.PI;
  } else {
    state.aoaDeg = 0;
  }

  // Accumulate forces & torques in body frame
  let forceBody = v3(0, 0, 0);
  let torqueBody = v3(0, 0, 0);

  // 1. Engine Thrust (M-25V supercharged up to optimalAltM)
  if (!damage.engineDead && !damage.parts.propeller.detached) {
    const hpBase = effectiveThrottle > 1.01 ? spec.wepPowerHp : spec.enginePowerHp * Math.pow(effectiveThrottle, 1.15);
    // Supercharger maintains rated power up to optimalAltM, then falls with density ratio
    const optRho = airDensityAtAlt(spec.optimalAltM);
    const altFactor = alt <= spec.optimalAltM ? 1.0 : rho / optRho;
    const powerWatts = hpBase * 745.7 * altFactor;
    const propEff = spec.propEfficiency * lerp(0.55, 1.0, clamp(forwardSpeed / 55, 0, 1));
    const thrustRaw = (propEff * powerWatts) / Math.max(forwardSpeed, 22);
    const thrustN = Math.min(thrustRaw, spec.maxStaticThrustN * Math.max(0.05, effectiveThrottle));
    forceBody.z -= thrustN; // -Z is forward
  }

  // 2. Per-surface aerodynamic panels (wings, horizontal stabilizers, vertical fin)
  const propwashSpeed = !damage.engineDead ? 16 * state.rpm : 0;
  let intactWingCount = 0;

  for (const panel of I16_PANELS) {
    if (damage.parts[panel.partId].detached) continue;
    if (panel.partId === 'wing_l' || panel.partId === 'wing_r') intactWingCount++;

    // Local velocity of panel relative to air: v_point = v_body + omega x r
    const rotVel = v3Cross(state.angVel, panel.pos);
    const vPoint = v3Add(vBody, rotVel);
    // Relative airflow is opposite point motion (+ propwash on tail/inner surfaces)
    const washBonus = panel.partId === 'fuselage' || panel.elevatorWeight > 0 || panel.rudderWeight > 0 ? propwashSpeed : propwashSpeed * 0.25;
    const vAir = {
      x: -vPoint.x,
      y: -vPoint.y,
      z: -vPoint.z + washBonus,
    };

    const qFlowSpeed = v3Len(vAir);
    if (qFlowSpeed < 0.8) continue;

    const dynPressure = 0.5 * rho * qFlowSpeed * qFlowSpeed;
    const flowDir = v3Scale(vAir, 1 / qFlowSpeed);

    // Component of airflow along panel normal vs chordwise aft (+Z)
    const vn = v3Dot(flowDir, panel.normal);
    const va = Math.max(0.15, flowDir.z); // airflow along +Z (nose->tail)
    let alpha = Math.atan2(vn, va);

    // Control surface camber / effective angle shifts
    let aileronAlphaShift = 0;
    if (panel.aileronSign !== 0) {
      // Roll right (+1) -> left wing gets +lift, right wing gets -lift (aileron covers ~22% of wing)
      aileronAlphaShift = panel.aileronSign * state.aileronDeflect * 0.145 * spec.rollAuthority;
      alpha += aileronAlphaShift;
    }
    if (panel.flapWeight > 0) {
      alpha += state.flapsPos * 0.145 * panel.flapWeight;
    }
    if (panel.elevatorWeight > 0) {
      // Pitch up (+1) -> tail pushes DOWN (-Y), so negative alpha shift on horizontal tail
      alpha -= state.elevatorDeflect * 0.36 * spec.pitchAuthority;
    }
    if (panel.rudderWeight > 0) {
      // Yaw right (+1) -> tail pushes LEFT (-X), negative alpha shift on +X normal
      alpha -= state.rudderDeflect * 0.28 * spec.yawAuthority;
    }

    const clMaxPanel =
      panel.flapWeight > 0
        ? lerp(panel.clMax, spec.clMaxFlapsLanding, state.flapsPos)
        : panel.clMax;
    const cl = computeCl(alpha, panel.clZero, panel.clSlope, clMaxPanel, panel.stallDeg);
    const cdInduced = (cl * cl) / (Math.PI * panel.aspectRatio * spec.oswaldEfficiency);
    const flapDrag = panel.flapWeight > 0 ? state.flapsPos * spec.cdFlapsMax * 0.5 : 0;
    const cd = panel.cd0 + cdInduced + flapDrag;

    // Lift is along panel.normal projected perpendicular to flowDir; Drag is along flowDir
    const liftMag = dynPressure * panel.area * cl;
    const dragMag = dynPressure * panel.area * cd;

    // Orthogonalize lift vector relative to airflow direction
    const nDotF = v3Dot(panel.normal, flowDir);
    const liftDirRaw = {
      x: panel.normal.x - nDotF * flowDir.x,
      y: panel.normal.y - nDotF * flowDir.y,
      z: panel.normal.z - nDotF * flowDir.z,
    };
    const liftLen = v3Len(liftDirRaw);
    const liftDir = liftLen > 1e-4 ? v3Scale(liftDirRaw, 1 / liftLen) : panel.normal;

    const panelForce = v3Add(v3Scale(liftDir, liftMag), v3Scale(flowDir, dragMag));
    forceBody = v3Add(forceBody, panelForce);
    // Apply outboard aileron portion at actual aileron lever arm (~3.35 m) for realistic roll authority
    if (panel.aileronForcePos && Math.abs(aileronAlphaShift) > 1e-4) {
      const baseCl = computeCl(alpha - aileronAlphaShift, panel.clZero, panel.clSlope, clMaxPanel, panel.stallDeg);
      const baseLift = dynPressure * panel.area * baseCl;
      const ailLift = liftMag - baseLift;
      const baseVec = v3Add(v3Scale(liftDir, baseLift), v3Scale(flowDir, dragMag));
      const ailVec = v3Scale(liftDir, ailLift);
      torqueBody = v3Add(torqueBody, v3Cross(panel.pos, baseVec));
      torqueBody = v3Add(torqueBody, v3Cross(panel.aileronForcePos, ailVec));
    } else {
      torqueBody = v3Add(torqueBody, v3Cross(panel.pos, panelForce));
    }
  }

  // 3. Fuselage parasite drag + side-force + residual root-stub lift + landing gear drag
  if (airspeed > 0.5) {
    const dynP = 0.5 * rho * airspeed * airspeed;
    const gearDragArea =
      (damage.parts.gear_l.detached ? 0.04 : state.gearPos * 0.16) +
      (damage.parts.gear_r.detached ? 0.04 : state.gearPos * 0.16);
    const fuseDragCdA = 0.13 + gearDragArea + (damage.parts.fuselage.hp < damage.parts.fuselage.maxHp * 0.5 ? 0.08 : 0);
    const flowDir = v3Scale(vBody, -1 / airspeed);
    forceBody = v3Add(forceBody, v3Scale(flowDir, dynP * fuseDragCdA));
    // Strong fuselage aerodynamic keel side-force eliminates lateral car-like drift in turns
    forceBody.x += -vBody.x * (rho * Math.max(20, airspeed) * 4.2 + Math.abs(vBody.x) * rho * 1.6);
    forceBody.y += -vBody.y * Math.abs(vBody.y) * rho * 0.65;
  }

  // Nimble War Thunder fighter angular damping (pitch / yaw / roll)
  const dampScale = (rho / 1.225) * Math.max(20, airspeed);
  torqueBody.x += -state.angVel.x * dampScale * 10.5;
  torqueBody.y += -state.angVel.y * dampScale * 19.0;
  torqueBody.z += -state.angVel.z * dampScale * (intactWingCount === 2 ? 12.0 : intactWingCount === 1 ? 7.5 : 3.0);

  // Stall detection (only airborne with meaningful forward flow)
  const effectiveStallDeg = lerp(spec.stallAngleDeg, spec.stallAngleDeg + 2.5, state.flapsPos);
  state.isStalling = !state.isOnGround && airspeed > 12 && Math.abs(state.aoaDeg) > effectiveStallDeg;
  if (state.isStalling) {
    // Realistic wing-drop asymmetry in deep stall
    const dropDir = damage.parts.wing_l.detached ? -1 : damage.parts.wing_r.detached ? 1 : Math.sin(state.pos.x * 0.7 + state.propAngle) >= 0 ? 1 : -1;
    torqueBody.z += dropDir * 520;
  }

  // Convert body aero force to world space & compute G-load BEFORE gravity/ground
  const massKg = computeCurrentMassKg(spec, damage);
  const liftYBody = forceBody.y;
  state.gLoad = liftYBody / (massKg * 9.81);

  const forceWorld = qRotateVec(state.quat, forceBody);
  // Gravity in world space
  forceWorld.y -= massKg * 9.81;

  // Optional weather turbulence gusts when airborne
  if (windTurbulence && !state.isOnGround && airspeed > 18) {
    forceWorld.x += windTurbulence.x * 160;
    forceWorld.y += windTurbulence.y * 190;
    forceWorld.z += windTurbulence.z * 120;
    torqueBody.z += windTurbulence.y * 95;
    torqueBody.x += windTurbulence.x * 35;
  }

  // 4. Full 3D Blender Hull & Tire Contact Physics (zero wheel/fuselage/hill sinking!)
  state.isOnGround = false;
  state.onRunway = false;

  // Exact wheel bottoms from build_i16.py (-1.46 / -0.45) + 4cm static gear strut preload so visual tires sit flush on tarmac
  const groundGearH = -1.50;
  const tailWheelH = -0.49;
  const contactPoints: Array<{ localPos: Vec3; partId: PartId; springK: number; dampC: number; isWheel: boolean }> = [
    // Lower & aft belly
    { localPos: { x: 0, y: -0.78, z: -0.45 }, partId: 'fuselage', springK: 115000, dampC: 24000, isWheel: false },
    { localPos: { x: 0, y: -0.42, z: 2.15 }, partId: 'fuselage', springK: 85000, dampC: 19000, isWheel: false },
    // Nose cowling bottom/top & spinner tip
    { localPos: { x: 0, y: -0.66, z: -2.15 }, partId: 'fuselage', springK: 115000, dampC: 24000, isWheel: false },
    { localPos: { x: 0, y: 0.66, z: -2.15 }, partId: 'fuselage', springK: 115000, dampC: 24000, isWheel: false },
    { localPos: { x: 0, y: 0, z: -2.65 }, partId: 'propeller', springK: 115000, dampC: 24000, isWheel: false },
    // Dorsal canopy & upper spine (prevents inverted fuselage from sinking!)
    { localPos: { x: 0, y: 0.82, z: -0.15 }, partId: 'fuselage', springK: 115000, dampC: 24000, isWheel: false },
    { localPos: { x: 0, y: 0.58, z: 1.45 }, partId: 'fuselage', springK: 95000, dampC: 21000, isWheel: false },
  ];

  if (!damage.parts.tail_v.detached) {
    contactPoints.push({ localPos: { x: 0, y: 1.25, z: 2.45 }, partId: 'tail_v', springK: 75000, dampC: 18000, isWheel: false });
  }
  if (!damage.parts.gear_l.detached && state.gearPos > 0.65) {
    contactPoints.push({ localPos: { x: -1.52, y: groundGearH * state.gearPos, z: -0.92 }, partId: 'gear_l', springK: 145000, dampC: 19500, isWheel: true });
  }
  if (!damage.parts.gear_r.detached && state.gearPos > 0.65) {
    contactPoints.push({ localPos: { x: 1.52, y: groundGearH * state.gearPos, z: -0.92 }, partId: 'gear_r', springK: 145000, dampC: 19500, isWheel: true });
  }
  if (state.gearPos > 0.65) {
    contactPoints.push({ localPos: { x: 0, y: tailWheelH, z: 2.52 }, partId: 'fuselage', springK: 115000, dampC: 16000, isWheel: true });
  }
  if (!damage.parts.wing_l.detached) {
    contactPoints.push({ localPos: { x: -2.15, y: -0.18, z: -0.35 }, partId: 'wing_l', springK: 95000, dampC: 20000, isWheel: false });
    contactPoints.push({ localPos: { x: -4.25, y: 0.0, z: -0.15 }, partId: 'wing_l', springK: 80000, dampC: 18000, isWheel: false });
  }
  if (!damage.parts.wing_r.detached) {
    contactPoints.push({ localPos: { x: 2.15, y: -0.18, z: -0.35 }, partId: 'wing_r', springK: 95000, dampC: 20000, isWheel: false });
    contactPoints.push({ localPos: { x: 4.25, y: 0.0, z: -0.15 }, partId: 'wing_r', springK: 80000, dampC: 18000, isWheel: false });
  }

  const sampleTerrainNormal = (x: number, z: number, onRunway: boolean): Vec3 => {
    if (onRunway) return { x: 0, y: 1, z: 0 };
    const eps = 0.8;
    const hL = terrainQuery(x - eps, z).height;
    const hR = terrainQuery(x + eps, z).height;
    const hU = terrainQuery(x, z - eps).height;
    const hD = terrainQuery(x, z + eps).height;
    return v3Norm({ x: hL - hR, y: 2 * eps, z: hU - hD });
  };

  let fatalCrashImpact = false;

  for (const cp of contactPoints) {
    const worldOffset = qRotateVec(state.quat, cp.localPos);
    const wp = v3Add(state.pos, worldOffset);
    const tq = terrainQuery(wp.x, wp.z);
    const pen = tq.height - wp.y;
    if (pen > 0) {
      state.isOnGround = true;
      if (tq.onRunway) state.onRunway = true;

      const surfaceNormal = sampleTerrainNormal(wp.x, wp.z, tq.onRunway);
      const angWorld = qRotateVec(state.quat, state.angVel);
      const pointVel = v3Add(state.vel, v3Cross(angWorld, worldOffset));
      const sinkSpeed = -v3Dot(pointVel, surfaceNormal);

      // Real structural impact damage (no rubber-ball bouncing!)
      if (!cp.isWheel) {
        if (cp.partId === 'wing_l' || cp.partId === 'wing_r') {
          if (airspeed > 14 || sinkSpeed > 3.0) {
            events.push(
              ...applyPartDamage(state.id, spec, damage, cp.partId, 160, state.pos, state.quat, state.vel, 'collision'),
            );
            torqueBody.z += cp.partId === 'wing_l' ? -4500 : 4500;
          }
        } else if (cp.partId === 'tail_v') {
          if (airspeed > 14 || sinkSpeed > 3.0) {
            events.push(
              ...applyPartDamage(state.id, spec, damage, 'tail_v', 130, state.pos, state.quat, state.vel, 'collision'),
            );
          }
        } else if (cp.partId === 'propeller') {
          if (airspeed > 8 || sinkSpeed > 2.0) {
            events.push(
              ...applyPartDamage(state.id, spec, damage, 'propeller', 90, state.pos, state.quat, state.vel, 'collision'),
            );
          }
        } else if (cp.partId === 'fuselage') {
          const steepNoseHit = airspeed > 30 && (sinkSpeed > 8.5 || -pointVel.y > 10.5);
          if (steepNoseHit && !damage.destroyed) {
            fatalCrashImpact = true;
          }
        }
      } else if (sinkSpeed > 12.5) {
        events.push(
          ...applyPartDamage(state.id, spec, damage, cp.partId, (sinkSpeed - 11) * 20, state.pos, state.quat, state.vel, 'collision'),
        );
      }

      const normalForce = Math.max(0, pen * cp.springK + sinkSpeed * cp.dampC);
      const normalVec = v3Scale(surfaceNormal, normalForce);

      // High-grip rubber tires & high-friction belly skids aligned to local ground slope tangent
      const vTan = v3Sub(pointVel, v3Scale(surfaceNormal, v3Dot(pointVel, surfaceNormal)));
      const fwdWorld = qRotateVec(state.quat, { x: 0, y: 0, z: -1 });
      const rightWorld = qRotateVec(state.quat, { x: 1, y: 0, z: 0 });
      const fwdProj = v3Sub(fwdWorld, v3Scale(surfaceNormal, v3Dot(fwdWorld, surfaceNormal)));
      const fwdTan = v3Len(fwdProj) > 0.05 ? v3Norm(fwdProj) : fwdWorld;
      const rightCross = v3Cross(fwdTan, surfaceNormal);
      const rightTan = v3Len(rightCross) > 0.05 ? v3Norm(rightCross) : rightWorld;

      const vFwd = v3Dot(vTan, fwdTan);
      const vSide = v3Dot(vTan, rightTan);

      const muFwd = cp.isWheel ? 0.022 + state.brake * 0.65 : 0.78;
      const muSide = cp.isWheel ? 1.65 : 1.35;

      const fFwd = -clamp(vFwd * (cp.isWheel ? 2200 : 4800), -normalForce * muFwd, normalForce * muFwd);
      const fSide = -clamp(vSide * 15000, -normalForce * muSide, normalForce * muSide);

      const totalCpForce = {
        x: normalVec.x + fwdTan.x * fFwd + rightTan.x * fSide,
        y: normalVec.y + fwdTan.y * fFwd + rightTan.y * fSide,
        z: normalVec.z + fwdTan.z * fFwd + rightTan.z * fSide,
      };

      forceWorld.x += totalCpForce.x;
      forceWorld.y += totalCpForce.y;
      forceWorld.z += totalCpForce.z;

      const localCpForce = qInvRotateVec(state.quat, totalCpForce);
      torqueBody = v3Add(torqueBody, v3Cross(cp.localPos, localCpForce));

      if (cp.isWheel && cp.localPos.z > 1.5 && airspeed < 38) {
        torqueBody.y += -state.rudderDeflect * Math.min(airspeed, 22) * 140;
      }
    }
  }

  // Hard fuselage crash: kill upward bounce and break into scattered chunks!
  if (fatalCrashImpact && !damage.destroyed) {
    if (state.vel.y < 0) state.vel.y = 0;
    state.vel.x *= 0.35;
    state.vel.z *= 0.35;
    forceWorld.y = Math.min(forceWorld.y, massKg * 9.81 * 0.2);
    events.push(
      ...triggerFullBreakup(state.id, spec, damage, state.pos, state.quat, state.vel, 'collision'),
    );
  }

  // Zero-creep static parking lock when idle on ground
  if (state.isOnGround && state.throttle < 0.05 && airspeed < 1.8) {
    const damp = Math.exp(-12 * dt);
    state.vel.x *= damp;
    state.vel.z *= damp;
    if (airspeed < 0.25) {
      state.vel.x = 0;
      state.vel.z = 0;
    }
  }

  // 5. Structural Overspeed & Over-G checks
  state.isOverspeed = state.iasKmh > spec.vneKmh;
  if (state.isOverspeed) {
    state.overspeedTimer += dt;
    if (state.overspeedTimer > 1.2) {
      const targetWing: PartId = Math.random() < 0.5 ? 'wing_l' : 'wing_r';
      events.push(
        ...applyPartDamage(state.id, spec, damage, targetWing, 180 * dt, state.pos, state.quat, state.vel, 'overspeed'),
      );
    }
  } else {
    state.overspeedTimer = Math.max(0, state.overspeedTimer - dt);
  }

  if (state.gLoad > spec.maxGLimit * 1.18 || state.gLoad < spec.minGLimit * 1.25) {
    state.overGTimer += dt;
    if (state.overGTimer > 0.65) {
      const targetWing: PartId = state.aileronDeflect >= 0 ? 'wing_r' : 'wing_l';
      events.push(
        ...applyPartDamage(state.id, spec, damage, targetWing, 220 * dt, state.pos, state.quat, state.vel, 'overg'),
      );
    }
  } else {
    state.overGTimer = Math.max(0, state.overGTimer - dt);
  }

  // 6. Semi-implicit Euler integration
  const accelWorld = v3Scale(forceWorld, 1 / massKg);
  state.vel = v3Add(state.vel, v3Scale(accelWorld, dt));
  state.pos = v3Add(state.pos, v3Scale(state.vel, dt));

  const [ix, iy, iz] = spec.inertiaDiag;
  const angAccel = {
    x: torqueBody.x / ix,
    y: torqueBody.y / iy,
    z: torqueBody.z / iz,
  };
  state.angVel = {
    x: clamp(state.angVel.x + angAccel.x * dt, -6, 6),
    y: clamp(state.angVel.y + angAccel.y * dt, -6, 6),
    z: clamp(state.angVel.z + angAccel.z * dt, -10, 10),
  };

  // Quaternion derivative: dq = 0.5 * q * (angVel, 0) * dt
  const omegaQuat: Quat = { x: state.angVel.x, y: state.angVel.y, z: state.angVel.z, w: 0 };
  const dq = qMul(state.quat, omegaQuat);
  state.quat = qNorm({
    x: state.quat.x + 0.5 * dq.x * dt,
    y: state.quat.y + 0.5 * dq.y * dt,
    z: state.quat.z + 0.5 * dq.z * dt,
    w: state.quat.w + 0.5 * dq.w * dt,
  });

  // 7. Post-integration strict non-penetration projection (hull/wings/canopy NEVER sink underground!)
  const centerTq = terrainQuery(state.pos.x, state.pos.z);
  let maxRequiredLift = Math.max(0, centerTq.height + 0.78 - state.pos.y);
  for (const cp of contactPoints) {
    const wp = v3Add(state.pos, qRotateVec(state.quat, cp.localPos));
    const tq = terrainQuery(wp.x, wp.z);
    const req = cp.isWheel
      ? Math.max(0, tq.height - (wp.y + 0.055))
      : Math.max(0, tq.height - (wp.y - 0.04));
    if (req > maxRequiredLift) {
      maxRequiredLift = req;
    }
  }

  if (maxRequiredLift > 0) {
    state.pos.y += maxRequiredLift;
    state.isOnGround = true;
    if (centerTq.onRunway) state.onRunway = true;

    const surfaceNormal = sampleTerrainNormal(state.pos.x, state.pos.z, centerTq.onRunway);
    const vn = v3Dot(state.vel, surfaceNormal);
    if (vn < 0) {
      state.vel = v3Sub(state.vel, v3Scale(surfaceNormal, vn));
    }

    if (damage.destroyed) {
      const wreckDamp = Math.exp(-6.0 * dt);
      state.vel.x *= wreckDamp;
      state.vel.z *= wreckDamp;
      state.angVel = v3Scale(state.angVel, wreckDamp);
    }
  }

  // Safety orientation helper for ground nose-up attitude
  void qConj;
  return events;
}
