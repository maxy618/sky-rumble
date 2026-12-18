import { AircraftSpec, PartId } from '../data/aircraft';
import { getGroundPose } from './groundContact';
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
  smoothstep,
  v3,
  v3Add,
  v3Cross,
  v3Dot,
  v3Len,
  v3Norm,
  v3Scale,
  v3Sub,
} from './math';

export type FlapsStage = 0 | 1 | 2; // 0: Raised, 1: Combat, 2: Takeoff / Landing

export const FLAPS_LABELS_RU: Record<FlapsStage, string> = {
  0: 'RAISED',
  1: 'COMBAT',
  2: 'LANDING',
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
  prevPos: Vec3;
  vel: Vec3;
  quat: Quat;
  prevQuat: Quat;
  angVel: Vec3; // body space: x=pitch rate (+up), y=yaw rate (-right/+left), z=roll rate (-right/+left)
  throttle: number;
  rpm: number;
  wepTemp: number; // 0..1 overheat gauge
  engineTempC: number;
  oilTempC: number;
  fuelSec: number;
  maxFuelSec: number;
  gBlackout: number; // -1 redout .. 0 clear .. +1 blackout
  gStamina: number; // 0 exhausted .. 1 fresh pilot G-tolerance reserve
  gLocActive: boolean;
  /** Seconds spent pinned at full blackout (|gBlackout| >= 0.96). True
   *  unconsciousness (G-LOC) only triggers after a sustained exposure, so
   *  a brief loop-entry blackout peak never kills the controls. */
  gLocTimer: number;
  gearPos: number; // 0=up, 1=down
  flapsPos: number; // 0..1
  flapsStage: FlapsStage;
  flapsDamaged: boolean;
  flapsJustRipped: boolean;
  gearOverspeedWarn: boolean;
  gearStress: number; // 0..1 progressive structural load (1 = ripped off)
  flapsOverspeedWarn: boolean;
  flapsStress: number; // 0..1 progressive structural load (1 = ripped off)
  gearDown: boolean;
  brake: number;
  bellyScraping: boolean;
  bellyScrapeIntensity: number;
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

type AirportGroundSpec = Pick<AircraftSpec, 'groundContact'>;

export function createFlightState(
  id: string,
  pos: Vec3,
  yawRad: number,
  initialSpeedMs = 0,
  gearDown = true,
  spec?: AirportGroundSpec,
): FlightState {
  const pitchRad =
    initialSpeedMs < 2 && gearDown
      ? spec
        ? getGroundPose(spec).pitchRad
        : TAILDRAGGER_PITCH_RAD
      : 0;
  const quat: Quat = qFromYawPitchRoll(yawRad, pitchRad, 0);
  const fwd = qRotateVec(quat, { x: 0, y: 0, z: -1 });
  const vel = v3Scale(fwd, initialSpeedMs);
  return {
    id,
    pos: { ...pos },
    prevPos: { ...pos },
    vel,
    quat,
    prevQuat: { ...quat },
    angVel: v3(0, 0, 0),
    throttle: initialSpeedMs > 5 ? 0.85 : 0.0,
    rpm: initialSpeedMs > 5 ? 0.85 : 0.22,
    wepTemp: 0,
    engineTempC: 74,
    oilTempC: 62,
    fuelSec: 1200,
    maxFuelSec: 1200,
    gBlackout: 0,
    gStamina: 1.0,
    gLocActive: false,
    gLocTimer: 0,
    gearPos: gearDown ? 1 : 0,
    flapsPos: 0,
    flapsStage: 0,
    flapsDamaged: false,
    flapsJustRipped: false,
    gearOverspeedWarn: false,
    gearStress: 0,
    flapsOverspeedWarn: false,
    flapsStress: 0,
    gearDown,
    brake: 0,
    bellyScraping: false,
    bellyScrapeIntensity: 0,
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
    pos: { x: -2.05, y: -0.05, z: 0.02 },
    aileronForcePos: { x: -3.25, y: -0.05, z: 0.02 },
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
    pos: { x: 2.05, y: -0.05, z: 0.02 },
    aileronForcePos: { x: 3.25, y: -0.05, z: 0.02 },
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

  // Save previous transform for 144+ Hz frame interpolation
  state.prevPos = { ...state.pos };
  state.prevQuat = { ...state.quat };
  state.flapsJustRipped = false;
  state.bellyScraping = false;
  state.bellyScrapeIntensity = 0;

  // Smooth actuator rates
  const gearBothRipped = damage.parts.gear_l.detached && damage.parts.gear_r.detached;
  state.throttle = clamp(input.throttle, 0, 1.1);
  state.gearDown = gearBothRipped ? false : input.gearDown;
  state.flapsStage = state.flapsDamaged ? 0 : input.flapsStage;
  const rawBrake = clamp(input.brake, 0, 1);
  state.brake = state.isOnGround ? rawBrake : 0;

  const gearTarget = state.gearDown ? 1 : 0;
  const gearRate = 1 / 2.6;
  if (gearBothRipped) {
    state.gearPos = 0;
    state.gearOverspeedWarn = false;
    state.gearStress = 0;
  } else if (Math.abs(state.gearPos - gearTarget) < gearRate * dt) {
    state.gearPos = gearTarget;
  } else {
    state.gearPos += Math.sign(gearTarget - state.gearPos) * gearRate * dt;
  }

  const flapTargets = [0, 0.48, 1.0];
  const flapTarget = state.flapsDamaged ? 0 : flapTargets[state.flapsStage] ?? 0;
  // Actuator travel ~1.6s to full deflection (exponential approach, no instant snap)
  state.flapsPos = state.flapsDamaged ? 0 : lerp(state.flapsPos, flapTarget, 1 - Math.exp(-2.2 * dt));

  // Control surface deflections
  const aileronCmd = clamp(input.roll, -1, 1);
  const elevatorCmd = clamp(input.pitch, -1, 1);
  const rudderCmd = clamp(input.yaw, -1, 1);

  state.aileronDeflect = lerp(state.aileronDeflect, aileronCmd, 1 - Math.exp(-16 * dt));
  state.elevatorDeflect = lerp(state.elevatorDeflect, elevatorCmd, 1 - Math.exp(-13 * dt));
  state.rudderDeflect = lerp(state.rudderDeflect, rudderCmd, 1 - Math.exp(-12 * dt));

  // WEP, Fuel Burn & Engine/Oil Thermal Management
  const hasFuel = state.fuelSec > 0;
  if (state.throttle > 1.01 && !damage.engineDead && hasFuel) {
    state.wepTemp = clamp(state.wepTemp + dt / spec.wepOverheatSec, 0, 1);
  } else {
    state.wepTemp = clamp(state.wepTemp - dt / (spec.wepOverheatSec * 0.7), 0, 1);
  }

  const tempPowerScale = state.engineTempC > 124 ? 0.92 : 1.0;
  const effectiveThrottle =
    damage.engineDead || damage.parts.propeller.detached || !hasFuel
      ? 0
      : state.wepTemp >= 0.99
        ? Math.min(state.throttle, 1.0)
        : state.throttle;

  if (state.fuelSec > 0) {
    const engineBurn =
      !damage.engineDead && !damage.parts.propeller.detached
        ? 0.18 + effectiveThrottle * 0.88 + (effectiveThrottle > 1.01 ? 0.48 : 0)
        : 0;
    const totalBurn = engineBurn + damage.fuelLeakRate;
    state.fuelSec = Math.max(0, state.fuelSec - totalBurn * dt);
  }

  const targetTemp =
    damage.engineDead || damage.parts.propeller.detached || state.fuelSec <= 0
      ? 24
      : state.throttle > 1.01
        ? 138
        : state.throttle > 0.94
          ? 102
          : 74 + effectiveThrottle * 20;
  // Direct °C/s approach toward target (frame-rate independent at any physics
  // substep rate): WEP heats ~0.9°C/s so sustained boost cooks the engine in
  // ~60-90 s, normal throttle settles warm, idle cools slowly.
  const tempDelta = targetTemp - state.engineTempC;
  const tempRate = tempDelta > 0 ? (state.throttle > 1.01 ? 1.4 : 0.35) : 0.9; // chop-throttle cooldown clears overheat in ~30-45s (playtest: 0.5 felt frozen)
  state.engineTempC += clamp(tempDelta, -tempRate * dt, tempRate * dt);

  const damagedEngineHeat =
    (damage.parts.fuselage.hp < damage.parts.fuselage.maxHp * 0.6 ? 14 : 0) + damage.oilLeakRate * 28;
  const targetOil =
    damage.engineDead || damage.parts.propeller.detached || state.fuelSec <= 0
      ? 26
      : 58 + (state.engineTempC - 68) * 0.82 + damagedEngineHeat;
  const oilRate = (targetOil > state.oilTempC ? 0.14 : 0.18) * (damage.oilLeakRate > 0 ? 2.2 : 1.0); // oil tracks coolant within ~10-20s, both ways
  state.oilTempC = lerp(state.oilTempC, targetOil, 1 - Math.exp(-oilRate * dt * 2.0));

  // Overheat damage is progressive with excess temperature: hovering just
  // past the limit cooks slowly (and chopping throttle saves the engine),
  // only a deep excursion toward 150C kills quickly. Was a flat 2.2/s that
  // executed the engine ~40s after the first 135C touch even at idle.
  const overheatExcess = Math.max(0, state.engineTempC - 135, (state.oilTempC - 118) * 1.4);
  if (overheatExcess > 0 && !damage.engineDead && !damage.destroyed) {
    const overheatDmg = (0.25 + overheatExcess * overheatExcess * 0.06) * dt;
    events.push(
      ...applyPartDamage(state.id, spec, damage, 'engine', overheatDmg, state.pos, state.quat, state.vel, 'overheat'),
    );
  }

  const targetRpm =
    damage.engineDead || state.fuelSec <= 0 ? 0 : 0.08 + effectiveThrottle * 0.92;
  state.rpm = lerp(state.rpm, targetRpm, 1 - Math.exp(-4.5 * dt));

  const alt = Math.max(0, state.pos.y);
  const rho = airDensityAtAlt(alt);
  const vBody = qInvRotateVec(state.quat, state.vel);
  const airspeed = v3Len(vBody);
  const forwardSpeed = Math.max(0, -vBody.z);

  // Windmill dead-engine prop gently with airflow when airborne instead of freezing stiff
  const windmillSpin = damage.parts.propeller.detached ? 0 : damage.engineDead || state.fuelSec <= 0 ? clamp(forwardSpeed * 0.42, 0, 26) : 8 + state.rpm * 62;
  state.propAngle = (state.propAngle + windmillSpin * dt) % (Math.PI * 2);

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

  // Ground-effect cushion when flying close over runway/ground/ocean (agl < wingSpanM)
  const centerSampleGround = terrainQuery(state.pos.x, state.pos.z);
  const agl = Math.max(0, state.pos.y - centerSampleGround.height - 1.1);
  const geRaw = !state.isOnGround && agl < spec.wingSpanM ? clamp(1 - agl / spec.wingSpanM, 0, 1) : 0;
  const geLiftMul = 1 + geRaw * 0.10;
  const geInducedMul = 1 - geRaw * 0.28;

  // 1. Engine Thrust (M-25V supercharged up to optimalAltM) + subtle prop torque reaction
  if (!damage.engineDead && !damage.parts.propeller.detached && state.fuelSec > 0) {
    const hpBase =
      (effectiveThrottle > 1.01 ? spec.wepPowerHp : spec.enginePowerHp * Math.pow(effectiveThrottle, 1.15)) *
      tempPowerScale;
    // Supercharger maintains rated power up to optimalAltM, then falls with density ratio
    const optRho = airDensityAtAlt(spec.optimalAltM);
    const altFactor = alt <= spec.optimalAltM ? 1.0 : rho / optRho;
    const powerWatts = hpBase * 745.7 * altFactor;
    const propEff = spec.propEfficiency * lerp(0.55, 1.0, clamp(forwardSpeed / 55, 0, 1));
    const thrustRaw = (propEff * powerWatts) / Math.max(forwardSpeed, 22);
    const thrustN = Math.min(thrustRaw, spec.maxStaticThrustN * Math.max(0.05, effectiveThrottle));
    forceBody.z -= thrustN; // -Z is forward
    // Mild authentic M-25V radial engine reaction roll torque (easily trimmed by instructor)
    torqueBody.z += effectiveThrottle * 95;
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
    const va = flowDir.z; // signed: negative when flow comes from ahead of the panel (tail-first flight)
    // Panel angle of attack. The old max(0.15, va) clamp folded angles past
    // 90 degrees back into the linear range: in a down-loop exit the
    // velocity lags so far that flowDir.z goes negative at the tail, alpha
    // wrapped to the opposite sign, lift reversed, and the roll/yaw axes
    // diverged into a spin. atan2 with the signed va keeps alpha continuous
    // through 90 degrees (flat-plate regime, handled by computeCl).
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
    // Elevator: split lift into base (flow over the tailplane at its local
    // alpha) plus a control increment. When the tailplane is stalled (deep
    // negative alpha in a down-loop entry, where velocity lags the nose),
    // the base lift reverses sign and fights the elevator — the old model
    // folded the deflection into alpha, so a stalled tail produced nose-up
    // torque against full nose-down stick and the down-loop stalled out.
    // A real elevator in separated flow still deflects the slipstream, so
    // the increment keeps the correct sign with reduced authority.
    let elevatorClAdd = 0;
    if (panel.elevatorWeight > 0) {
      const speedCompress = 1 / (1 + Math.pow(state.iasKmh / 650, 2));
      const baseStallRad = (panel.stallDeg * Math.PI) / 180;
      const postStallExcessRad = Math.max(0, Math.abs(alpha) - baseStallRad);
      const eff = 1 - 0.55 * clamp(postStallExcessRad / (15 * Math.PI / 180), 0, 1);
      elevatorClAdd =
        -state.elevatorDeflect * 0.40 * spec.pitchAuthority * speedCompress * panel.clSlope * eff;
    }
    if (panel.rudderWeight > 0) {
      // Yaw right (+1) -> tail pushes LEFT (-X), negative alpha shift on +X normal
      alpha -= state.rudderDeflect * 0.28 * spec.yawAuthority;
    }

    const clMaxPanel =
      panel.flapWeight > 0
        ? lerp(panel.clMax, spec.clMaxFlapsLanding, state.flapsPos)
        : panel.clMax;
    const cl =
      computeCl(alpha, panel.clZero, panel.clSlope, clMaxPanel, panel.stallDeg) *
        (panel.partId === 'wing_l' || panel.partId === 'wing_r' ? geLiftMul : 1) +
      elevatorClAdd;
    const cdInduced =
      ((cl * cl) / (Math.PI * panel.aspectRatio * spec.oswaldEfficiency)) *
      (panel.partId === 'wing_l' || panel.partId === 'wing_r' ? geInducedMul : 1);
    const stallRadPanel = (panel.stallDeg * Math.PI) / 180;
    const postStallExcess = Math.max(0, Math.abs(alpha) - stallRadPanel);
    const cdSep = postStallExcess * postStallExcess * 1.15;
    const flapDrag = panel.flapWeight > 0 ? state.flapsPos * spec.cdFlapsMax * 0.5 : 0;
    const cd = panel.cd0 + cdInduced + cdSep + flapDrag;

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
    const windmillDragArea =
      !damage.parts.propeller.detached && (damage.engineDead || state.fuelSec <= 0) ? 0.08 : 0;
    const fuseDragCdA =
      0.13 +
      gearDragArea +
      windmillDragArea +
      (damage.parts.fuselage.hp < damage.parts.fuselage.maxHp * 0.5 ? 0.08 : 0);
    const flowDir = v3Scale(vBody, -1 / airspeed);
    forceBody = v3Add(forceBody, v3Scale(flowDir, dynP * fuseDragCdA));
    // Strong fuselage aerodynamic keel side-force eliminates lateral car-like drift in turns
    forceBody.x += -vBody.x * (rho * Math.max(20, airspeed) * 4.2 + Math.abs(vBody.x) * rho * 1.6);
    forceBody.y += -vBody.y * Math.abs(vBody.y) * rho * 0.65;
  }

  // Crisp, responsive War Thunder fighter angular damping (lets instructor snap nose cleanly to circle; wrecks tumble freely)
  const dampScale = (rho / 1.225) * Math.max(20, airspeed);
  if (!damage.destroyed) {
    torqueBody.x += -state.angVel.x * dampScale * 5.2;
    torqueBody.y += -state.angVel.y * dampScale * 7.5;
    torqueBody.z += -state.angVel.z * dampScale * (intactWingCount === 2 ? 7.5 : intactWingCount === 1 ? 5.2 : 2.8);
    // Deep negative-alpha / high-beta flight (down-loop transit): wing lift
    // slope flattens and reverses past the stall, so panel roll damping
    // collapses and wz diverges into a spin. Fin + tailplane damping in
    // separated flow keeps the roll axis sane through the maneuver.
    const betaRad = Math.atan2(vBody.x, Math.max(12, -vBody.z));
    const sepRoll = Math.max(
      smoothstep(8, 14, -state.aoaDeg),
      smoothstep(0.07, 0.14, Math.abs(betaRad)),
    );
    if (sepRoll > 0) torqueBody.z += -state.angVel.z * dampScale * 9.0 * sepRoll;
  } else {
    torqueBody.x += -state.angVel.x * dampScale * 0.35;
    torqueBody.y += -state.angVel.y * dampScale * 0.35;
    torqueBody.z += -state.angVel.z * dampScale * 0.35;
  }

  // Instructor stabilization: with sticks centered the aircraft holds wings-
  // level / level pitch gently (counters engine torque roll + hands-off drift
  // into bank/climb). Fades out proportionally as the pilot deflects.
  if (!state.isOnGround && !damage.destroyed) {
    const rollFade = 1 - Math.abs(aileronCmd);
    const pitchFade = 1 - Math.abs(elevatorCmd);
    if (rollFade > 0.05 || pitchFade > 0.05) {
      const upBody = qInvRotateVec(state.quat, v3(0, 1, 0));
      const bank = Math.asin(clamp(upBody.x, -1, 1));
      const pitchErr = Math.asin(clamp(upBody.z, -1, 1));
      // Only stabilize near level flight: never fight loops/rolls/verticals.
      // upBody.y is cos(total tilt): ~1 level, ~-1 inverted (asin measures read 0 there!).
      const upFade = clamp((upBody.y - 0.55) / 0.45, 0, 1);
      const levelFade = clamp(1 - (Math.abs(bank) + Math.abs(pitchErr)) / 0.6, 0, 1) * upFade;
      torqueBody.z += (-bank * 2600 - state.angVel.z * 900) * rollFade * levelFade;
      torqueBody.x += (-pitchErr * 700 - state.angVel.x * 150) * pitchFade * levelFade;
    }
  }

  // Stall detection (only airborne with meaningful forward flow)
  const effectiveStallDeg = lerp(spec.stallAngleDeg, spec.stallAngleDeg + 2.5, state.flapsPos);
  state.isStalling = !state.isOnGround && airspeed > 12 && Math.abs(state.aoaDeg) > effectiveStallDeg;
  if (state.isStalling && !damage.destroyed) {
    if (damage.parts.wing_l.detached !== damage.parts.wing_r.detached) {
      const dropDir = damage.parts.wing_l.detached ? -1 : 1;
      torqueBody.z += dropDir * 190;
    } else if (state.iasKmh < 145 && Math.abs(vBody.x) > 3.5 && Math.abs(state.aoaDeg) > effectiveStallDeg + 3.0) {
      torqueBody.z += Math.sign(vBody.x) * clamp((Math.abs(vBody.x) - 3.5) * 18, 0, 140);
    }
  }

  // Convert body aero force to world space & compute smoothed G-load + physiological G-stamina & G-LOC
  const massKg = computeCurrentMassKg(spec, damage);
  const liftYBody = forceBody.y;
  const rawGLoad = liftYBody / (massKg * 9.81);
  state.gLoad = lerp(state.gLoad, rawGLoad, 1 - Math.exp(-18 * dt));

  if (state.gLoad > 4.2) {
    state.gStamina = clamp(state.gStamina - (state.gLoad - 4.2) * 0.085 * dt, 0, 1);
  } else if (state.gLoad < -1.8) {
    state.gStamina = clamp(state.gStamina - (-1.8 - state.gLoad) * 0.13 * dt, 0, 1);
  } else if (state.gLoad <= 3.6 && state.gLoad >= -1.2) {
    const stamRecRate = Math.abs(state.gLoad) < 2.2 ? 0.09 : 0.04;
    state.gStamina = clamp(state.gStamina + stamRecRate * dt, 0, 1);
  }

  const posThresh = lerp(4.2, 5.4, state.gStamina);
  const negThresh = lerp(-1.8, -2.7, state.gStamina);
  if (state.gLoad > posThresh) {
    const rate = (state.gLoad - posThresh) * 0.17 + Math.max(0, state.gLoad - 7.4) * 0.14;
    state.gBlackout = clamp(state.gBlackout + rate * dt, -1, 1);
  } else if (state.gLoad < negThresh) {
    const rate = (negThresh - state.gLoad) * 0.25;
    state.gBlackout = clamp(state.gBlackout - rate * dt, -1, 1);
  } else {
    const recRate = state.gLocActive ? 0.8 : 0.34;
    if (Math.abs(state.gBlackout) <= recRate * dt) {
      state.gBlackout = 0;
    } else {
      state.gBlackout -= Math.sign(state.gBlackout) * recRate * dt;
    }
  }
  // True unconsciousness needs SUSTAINED full blackout under a still-hard
  // pull (~0.9 s pinned at |gBlackout| >= 0.96 with gLoad > 6.8). A normal
  // loop pins blackout at entry (gLoad 6-7) but unloads through the top
  // (gLoad falls below 6.8) before the timer fires - the pilot stays
  // conscious (greyout authority scaling still applies) and flies the
  // loop through. A sustained max-G turn keeps gLoad > 6.8 and blacks
  // him out properly. Timer decays quickly once the pull eases.
  // Negative-G unconsciousness needs a far harder pull than positive: a
  // down-loop sustains gLoad -6..-7 with redout pinned for seconds and
  // must stay flyable (the pilot is rotating through it, not holding a
  // max-negative-G turn). Only a sustained extreme negative pull LOCs.
  if (Math.abs(state.gBlackout) >= 0.96 && (state.gLoad > 6.8 || state.gLoad < -7.4)) {
    state.gLocTimer += dt;
  } else if (Math.abs(state.gBlackout) < 0.9) {
    state.gLocTimer = 0;
  } else {
    state.gLocTimer *= Math.exp(-2.5 * dt);
  }
  if (state.gLocTimer > 0.9) {
    state.gLocActive = true;
  } else if (Math.abs(state.gBlackout) <= 0.68) {
    state.gLocActive = false;
  }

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

  // Per-aircraft wheel contact geometry derived from the actual visual tyres
  // (I-16 GLB, I-153 procedural, LaGG-3 procedural), with 4 cm spring preload.
  const groundPose = getGroundPose(spec);
  const groundGearH = groundPose.mainContactY;
  const tailWheelH = groundPose.tailContactY;
  const mainGearX = spec.groundContact.mainX;
  const mainGearZ = spec.groundContact.mainZ;
  const tailGearZ = spec.groundContact.tailZ;
  const contactPoints: Array<{ localPos: Vec3; partId: PartId; springK: number; dampC: number; isWheel: boolean }> = [
    // Lower & aft belly (stiff enough to support weight within ~3cm and slide on belly without sinking!)
    { localPos: { x: 0, y: -0.78, z: -0.45 }, partId: 'fuselage', springK: 220000, dampC: 42000, isWheel: false },
    { localPos: { x: 0, y: -0.42, z: 2.15 }, partId: 'fuselage', springK: 220000, dampC: 42000, isWheel: false },
    // Nose cowling bottom/top
    { localPos: { x: 0, y: -0.66, z: -2.15 }, partId: 'fuselage', springK: 220000, dampC: 42000, isWheel: false },
    { localPos: { x: 0, y: 0.66, z: -2.15 }, partId: 'fuselage', springK: 55000, dampC: 36000, isWheel: false },
    // Dorsal canopy & upper spine (inverted impact immediately breaks aircraft!)
    { localPos: { x: 0, y: 0.82, z: -0.15 }, partId: 'fuselage', springK: 55000, dampC: 36000, isWheel: false },
    { localPos: { x: 0, y: 0.58, z: 1.45 }, partId: 'fuselage', springK: 50000, dampC: 32000, isWheel: false },
  ];

  if (!damage.parts.propeller.detached) {
    contactPoints.push(
      { localPos: { x: 0, y: 0, z: -2.65 }, partId: 'propeller', springK: 55000, dampC: 36000, isWheel: false },
      { localPos: { x: 0, y: -1.18, z: -2.62 }, partId: 'propeller', springK: 50000, dampC: 32000, isWheel: false },
    );
  }

  if (!damage.parts.tail_v.detached) {
    contactPoints.push({ localPos: { x: 0, y: 1.25, z: 2.45 }, partId: 'tail_v', springK: 48000, dampC: 28000, isWheel: false });
  }
  if (!damage.parts.gear_l.detached && state.gearPos > 0.65) {
    contactPoints.push({ localPos: { x: -mainGearX, y: groundGearH * state.gearPos, z: mainGearZ }, partId: 'gear_l', springK: 145000, dampC: 19500, isWheel: true });
  }
  if (!damage.parts.gear_r.detached && state.gearPos > 0.65) {
    contactPoints.push({ localPos: { x: mainGearX, y: groundGearH * state.gearPos, z: mainGearZ }, partId: 'gear_r', springK: 145000, dampC: 19500, isWheel: true });
  }
  if (state.gearPos > 0.65) {
    contactPoints.push({ localPos: { x: 0, y: tailWheelH, z: tailGearZ }, partId: 'fuselage', springK: 115000, dampC: 16000, isWheel: true });
  }
  if (!damage.parts.wing_l.detached) {
    contactPoints.push({ localPos: { x: -2.15, y: -0.18, z: -0.35 }, partId: 'wing_l', springK: 55000, dampC: 32000, isWheel: false });
    contactPoints.push({ localPos: { x: -4.25, y: 0.0, z: -0.15 }, partId: 'wing_l', springK: 52000, dampC: 28000, isWheel: false });
  }
  if (!damage.parts.wing_r.detached) {
    contactPoints.push({ localPos: { x: 2.15, y: -0.18, z: -0.35 }, partId: 'wing_r', springK: 55000, dampC: 32000, isWheel: false });
    contactPoints.push({ localPos: { x: 4.25, y: 0.0, z: -0.15 }, partId: 'wing_r', springK: 52000, dampC: 28000, isWheel: false });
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
  let offRunwayBellyGrind = false;
  let bellyTouchSpeed = 0;
  let bellyOnRunway = false;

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

      // Authentic destructive terrain & propeller collision physics
      if (!cp.isWheel) {
        if (cp.partId === 'wing_l' || cp.partId === 'wing_r') {
          if (airspeed > 9 || sinkSpeed > 1.8) {
            events.push(
              ...applyPartDamage(state.id, spec, damage, cp.partId, 240, state.pos, state.quat, state.vel, 'collision'),
            );
            torqueBody.z += cp.partId === 'wing_l' ? -5200 : 5200;
            torqueBody.y += cp.partId === 'wing_l' ? 3200 : -3200;
          }
        } else if (cp.partId === 'tail_v') {
          if (airspeed > 10 || sinkSpeed > 2.2) {
            events.push(
              ...applyPartDamage(state.id, spec, damage, 'tail_v', 180, state.pos, state.quat, state.vel, 'collision'),
            );
          }
        } else if (cp.partId === 'propeller') {
          // Real prop strike only: hard sink rate or genuine forward speed.
          // A gentle graze (brake hold, slight nose-down settle, taxi bumps)
          // must never one-shot the prop (HP 75 vs 120 dmg) - playtest
          // blocker: engine died within ~1s of every mobile brake hold.
          if (sinkSpeed > 3.2 || airspeed > 22) {
            events.push(
              ...applyPartDamage(state.id, spec, damage, 'propeller', 120, state.pos, state.quat, state.vel, 'collision'),
            );
            if (airspeed > 30 && -pointVel.y > 9.5 && !damage.destroyed) {
              fatalCrashImpact = true;
            }
          }
        } else if (cp.partId === 'fuselage') {
          const invertedHit = cp.localPos.y > 0.45 && (airspeed > 10 || sinkSpeed > 2.2);
          const mountainHardHit = !tq.onRunway && (airspeed > 48 || (airspeed > 24 && (sinkSpeed > 5.5 || -pointVel.y > 6.8)));
          const runwayHardHit = tq.onRunway && airspeed > 28 && (sinkSpeed > 7.5 || -pointVel.y > 8.8);
          if ((invertedHit || mountainHardHit || runwayHardHit) && !damage.destroyed) {
            fatalCrashImpact = true;
          } else if (cp.localPos.y <= 0) {
            bellyTouchSpeed = Math.max(bellyTouchSpeed, airspeed);
            if (tq.onRunway) bellyOnRunway = true;
            if (!tq.onRunway && airspeed > 14) {
              offRunwayBellyGrind = true;
            }
          }
        }
      } else if (sinkSpeed > 11.5) {
        events.push(
          ...applyPartDamage(state.id, spec, damage, cp.partId, (sinkSpeed - 10) * 24, state.pos, state.quat, state.vel, 'collision'),
        );
      }

      const effDampC = damage.destroyed ? cp.dampC * 0.45 : cp.dampC;
      const normalForce = Math.max(0, pen * cp.springK + sinkSpeed * effDampC);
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

      const muFwd = damage.destroyed ? 0.72 : cp.isWheel ? 0.022 + rawBrake * 1.08 : tq.onRunway ? 0.95 : 1.45; // full brake holds even at full throttle
      const muSide =
        !damage.destroyed && cp.isWheel && Math.abs(state.rudderDeflect) > 0.05
          ? 1.15
          : cp.isWheel
            ? 1.65
            : 1.55;

      const fFwd = -clamp(vFwd * (cp.isWheel ? 2200 : 6200), -normalForce * muFwd, normalForce * muFwd);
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
      const leverPos =
        cp.isWheel && !damage.destroyed && cp.localPos.z < 0
          ? { x: cp.localPos.x, y: cp.localPos.y * 0.32, z: cp.localPos.z * 0.15 }
          : cp.localPos;
      torqueBody = v3Add(torqueBody, v3Cross(leverPos, localCpForce));

      if (cp.isWheel && !damage.destroyed && cp.localPos.z > 1.5 && airspeed > 0.8 && airspeed < 55) {
        torqueBody.y += -state.rudderDeflect * clamp(airspeed, 6, 36) * 320;
      }
    }
  }

  // Rough off-runway high-speed belly-skating destroys airframe rapidly (gentle field/runway scrapes degrade fuselage non-lethally!)
  if (offRunwayBellyGrind && !damage.destroyed) {
    const roughFloor = airspeed <= 26 ? damage.parts.fuselage.maxHp * 0.12 : 0;
    const avail = Math.max(0, damage.parts.fuselage.hp - roughFloor);
    const grindDmg = Math.min(avail, Math.max(85, (airspeed - 12) * 55) * dt);
    if (grindDmg > 0) {
      events.push(
        ...applyPartDamage(state.id, spec, damage, 'fuselage', grindDmg, state.pos, state.quat, state.vel, 'collision'),
      );
    }
    if (damage.destroyed) {
      fatalCrashImpact = true;
    }
  } else if (bellyTouchSpeed > 2.5 && bellyOnRunway && !damage.destroyed) {
    // Smooth runway belly landing: War Thunder style progressive fuselage scrape down to red critical (never instant-explodes!)
    const floorHp = damage.parts.fuselage.maxHp * 0.18;
    const avail = Math.max(0, damage.parts.fuselage.hp - floorHp);
    const scrapeDmg = Math.min(avail, (2.8 + bellyTouchSpeed * 0.16) * dt);
    if (scrapeDmg > 0) {
      events.push(
        ...applyPartDamage(state.id, spec, damage, 'fuselage', scrapeDmg, state.pos, state.quat, state.vel, 'collision'),
      );
    }
  }

  // Hard fuselage crash: shatter into physical debris chunks and pitch/cartwheel violently instead of stiffly sliding!
  if (fatalCrashImpact && !damage.destroyed) {
    state.vel.x *= 0.48;
    state.vel.z *= 0.48;
    state.vel.y = Math.max(2.2, Math.min(6.5, airspeed * 0.14));
    const spinSign = state.angVel.z >= 0 ? 1 : -1;
    state.angVel.x += -clamp(airspeed * 0.12, 1.8, 5.2);
    state.angVel.z += spinSign * clamp(airspeed * 0.14, 2.0, 5.5);
    state.angVel.y += -spinSign * clamp(airspeed * 0.08, 1.2, 3.5);
    events.push(
      ...triggerFullBreakup(state.id, spec, damage, state.pos, state.quat, state.vel, 'collision'),
    );
  }

  if (state.isOnGround && !damage.destroyed) {
    torqueBody.y += -state.angVel.y * 6500;
    torqueBody.z += -state.angVel.z * 3200;
    if (state.iasKmh > 100) {
      torqueBody.x += state.elevatorDeflect * clamp((state.iasKmh - 100) / 60, 0, 1) * 30000;
    }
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

  // 5. War Thunder Structural Limits: Airframe Vne, Over-G, Gear Overspeed & Flaps Overspeed
  state.isOverspeed = state.iasKmh > spec.vneKmh;
  if (state.isOverspeed) {
    state.overspeedTimer += dt;
    if (state.overspeedTimer > 0.7) {
      const targetWing: PartId = state.aileronDeflect >= 0 ? 'wing_r' : 'wing_l';
      events.push(
        ...applyPartDamage(state.id, spec, damage, targetWing, 280 * dt, state.pos, state.quat, state.vel, 'overspeed'),
      );
    }
  } else {
    state.overspeedTimer = Math.max(0, state.overspeedTimer - dt);
  }

  // Retractable landing gear: original War Thunder limits (320 km/h rip / 265 warn),
  // adapted from the old fixed 1.2 s timer to a physical fatigue model: aero load grows
  // with dynamic pressure (IAS^2) and actual gear extension, damage accumulates as a
  // Miner integral and bleeds off elastically when unloaded. Brief excursions survive;
  // sustained overspeed tears the gear off; extreme overspeed fails almost instantly.
  const hasIntactGear = !damage.parts.gear_l.detached || !damage.parts.gear_r.detached;
  const gearDeployed = !state.isOnGround && hasIntactGear && state.gearPos > 0.25;
  state.gearOverspeedWarn = gearDeployed && state.iasKmh > 265;
  const gearLoadRatio = Math.pow(state.iasKmh / 320, 2) * (0.25 + 0.75 * state.gearPos);
  if (gearDeployed && gearLoadRatio > 1) {
    const over = gearLoadRatio - 1;
    state.gearStress += dt * (1.1 * Math.pow(over, 1.5) + 0.9 * over);
    if (state.gearStress >= 1) {
      events.push(
        ...applyPartDamage(state.id, spec, damage, 'gear_l', 200, state.pos, state.quat, state.vel, 'overspeed'),
        ...applyPartDamage(state.id, spec, damage, 'gear_r', 200, state.pos, state.quat, state.vel, 'overspeed'),
      );
      state.gearStress = 0;
    }
  } else {
    state.gearStress = Math.max(0, state.gearStress - dt * 0.22);
  }

  // Flaps: original limits kept (Stage 2 > 285 km/h rip / > 240 warn; Stage 1 > 390 / > 340),
  // adapted from the old fixed 1.3 s timer to a physical fatigue model: load scales with
  // dynamic pressure (IAS^2 vs the stage limit) and actual flap deflection (flapsPos), so
  // deploying at speed loads the surface progressively as it extends. At 300 km/h on landing
  // flaps the load builds over ~6 s (retract or slow down to survive); at 600 km/h they tear
  // during deployment; at 1000 km/h failure is near-instant. No fixed timer anywhere.
  const flapWarnLimit = state.flapsStage === 2 ? 240 : state.flapsStage === 1 ? 340 : 9999;
  const flapRipLimit = state.flapsStage === 2 ? 285 : state.flapsStage === 1 ? 390 : 9999;
  const flapsDeployed = !state.isOnGround && !state.flapsDamaged && state.flapsStage > 0 && state.flapsPos > 0.08;
  state.flapsOverspeedWarn = flapsDeployed && state.iasKmh > flapWarnLimit;
  const flapLoadRatio = Math.pow(state.iasKmh / flapRipLimit, 2) * (0.3 + 0.7 * state.flapsPos);
  if (flapsDeployed && flapLoadRatio > 1) {
    const over = flapLoadRatio - 1;
    state.flapsStress += dt * (0.9 * Math.pow(over, 1.5) + 1.3 * over);
    if (state.flapsStress >= 1) {
      state.flapsDamaged = true;
      state.flapsJustRipped = true;
      state.flapsStage = 0;
      state.flapsPos = 0;
      state.flapsStress = 0;
      state.flapsOverspeedWarn = false;
    }
  } else {
    state.flapsStress = Math.max(0, state.flapsStress - dt * 0.18);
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

  // 7. Post-integration strict non-penetration projection + swept impact detection
  const centerTq = terrainQuery(state.pos.x, state.pos.z);
  let maxRequiredLift = Math.max(0, centerTq.height + 0.735 - state.pos.y);
  let touchedNonWheelPart: PartId | null = null;
  for (const cp of contactPoints) {
    const wp = v3Add(state.pos, qRotateVec(state.quat, cp.localPos));
    const tq = terrainQuery(wp.x, wp.z);
    const req = cp.isWheel
      ? Math.max(0, tq.height - (wp.y + 0.055))
      : Math.max(0, tq.height - (wp.y + 0.045));
    if (req > 0 && !cp.isWheel && touchedNonWheelPart === null) {
      touchedNonWheelPart = cp.partId;
    }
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

    let reboundedFromFatal = false;
    if (!damage.destroyed && -vn > 8.5 && airspeed > 26 && (touchedNonWheelPart !== null || -vn > 12.5)) {
      state.vel.x *= 0.48;
      state.vel.z *= 0.48;
      state.vel.y = Math.max(2.4, Math.min(6.5, airspeed * 0.14));
      const spinSign = state.angVel.z >= 0 ? 1 : -1;
      state.angVel.x += -clamp(airspeed * 0.12, 1.8, 5.2);
      state.angVel.z += spinSign * clamp(airspeed * 0.14, 2.0, 5.5);
      state.angVel.y += -spinSign * clamp(airspeed * 0.08, 1.2, 3.5);
      events.push(
        ...triggerFullBreakup(state.id, spec, damage, state.pos, state.quat, state.vel, 'collision'),
      );
      reboundedFromFatal = true;
    } else if (!damage.destroyed && touchedNonWheelPart && (-vn > 2.2 || airspeed > 10)) {
      if (touchedNonWheelPart === 'wing_l' || touchedNonWheelPart === 'wing_r' || touchedNonWheelPart === 'tail_v') {
        events.push(
          ...applyPartDamage(state.id, spec, damage, touchedNonWheelPart, 240, state.pos, state.quat, state.vel, 'collision'),
        );
      } else if (touchedNonWheelPart === 'propeller') {
        // Post-integration projection touch: same strike rule as the contact
        // loop above - only a hard arrival damages the prop.
        if (-vn > 3.2 || airspeed > 22) {
          events.push(
            ...applyPartDamage(state.id, spec, damage, 'propeller', 120, state.pos, state.quat, state.vel, 'collision'),
          );
        }
      }
    }

    if (!reboundedFromFatal && vn < 0) {
      state.vel = v3Sub(state.vel, v3Scale(surfaceNormal, vn));
    }

    if (damage.destroyed && !reboundedFromFatal) {
      const velDamp = Math.exp(-2.8 * dt);
      const angDamp = airspeed > 4 ? Math.exp(-1.4 * dt) : Math.exp(-5.0 * dt);
      state.vel.x *= velDamp;
      state.vel.z *= velDamp;
      state.angVel = v3Scale(state.angVel, angDamp);
    }
  }

  // War Thunder belly-landing friction, sparks state & progressive scrape wear (runs every frame belly contacts ground)
  if (!damage.destroyed && (bellyTouchSpeed > 2.5 || (maxRequiredLift > 0 && touchedNonWheelPart === 'fuselage' && airspeed > 2.5))) {
    const hSpd = Math.hypot(state.vel.x, state.vel.z);
    state.bellyScraping = hSpd > 2.2;
    state.bellyScrapeIntensity = clamp((hSpd - 2.2) / 42, 0, 1);
    if (hSpd > 0.1) {
      const scrapeDecel = (centerTq.onRunway || bellyOnRunway) ? 8.2 : 11.5;
      const nextHSpd = Math.max(0, hSpd - scrapeDecel * dt);
      const ratio = nextHSpd / hSpd;
      state.vel.x *= ratio;
      state.vel.z *= ratio;
    }
    if (bellyTouchSpeed <= 2.5 && centerTq.onRunway && airspeed > 2.5) {
      const floorHp = damage.parts.fuselage.maxHp * 0.18;
      const avail = Math.max(0, damage.parts.fuselage.hp - floorHp);
      const scrapeDmg = Math.min(avail, (2.8 + airspeed * 0.16) * dt);
      if (scrapeDmg > 0) {
        events.push(
          ...applyPartDamage(state.id, spec, damage, 'fuselage', scrapeDmg, state.pos, state.quat, state.vel, 'collision'),
        );
      }
    }
  }

  state.brake = state.isOnGround ? rawBrake : 0;

  // Safety orientation helper for ground nose-up attitude
  void qConj;
  return events;
}
