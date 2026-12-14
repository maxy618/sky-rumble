import { AircraftSpec, PartId } from '../data/aircraft';
import { Vec3, qRotateVec, v3Add } from './math';

export type PartCondition = 'healthy' | 'damaged' | 'critical' | 'detached';

export interface PartState {
  id: PartId;
  hp: number;
  maxHp: number;
  detached: boolean;
  criticalReported: boolean;
}

export type DamageSeverity = 'hit' | 'critical' | 'fatal';

export interface DamageEvent {
  targetId: string;
  partId: PartId;
  wasDetached: boolean;
  severity: DamageSeverity;
  worldPos: Vec3;
  worldVel: Vec3;
  attackerId?: string;
  reason: 'ballistic' | 'collision' | 'overspeed' | 'overg' | 'overheat';
}

export interface DamageModelState {
  parts: Record<PartId, PartState>;
  engineDead: boolean;
  pilotDead: boolean;
  fuelLeakRate: number;
  oilLeakRate: number;
  destroyed: boolean;
}

export function createDamageState(spec: AircraftSpec): DamageModelState {
  const parts = {} as Record<PartId, PartState>;
  for (const key of Object.keys(spec.parts) as PartId[]) {
    const p = spec.parts[key];
    parts[key] = {
      id: key,
      hp: p.maxHp,
      maxHp: p.maxHp,
      detached: false,
      criticalReported: false,
    };
  }
  return {
    parts,
    engineDead: false,
    pilotDead: false,
    fuelLeakRate: 0,
    oilLeakRate: 0,
    destroyed: false,
  };
}

export function getPartCondition(state: PartState): PartCondition {
  if (state.detached || state.hp <= 0) return 'detached';
  const ratio = state.hp / state.maxHp;
  if (ratio > 0.65) return 'healthy';
  if (ratio > 0.30) return 'damaged';
  return 'critical';
}

export function computeCurrentMassKg(spec: AircraftSpec, damage: DamageModelState): number {
  let mass = 0;
  for (const key of Object.keys(spec.parts) as PartId[]) {
    if (!damage.parts[key].detached) {
      mass += spec.parts[key].massKg;
    }
  }
  return Math.max(400, mass);
}

export function applyPartDamage(
  targetId: string,
  spec: AircraftSpec,
  damage: DamageModelState,
  partId: PartId,
  amount: number,
  aircraftPos: Vec3,
  aircraftQuat: { x: number; y: number; z: number; w: number },
  aircraftVel: Vec3,
  reason: DamageEvent['reason'],
  attackerId?: string,
): DamageEvent[] {
  const events: DamageEvent[] = [];
  const p = damage.parts[partId];
  if (!p || p.detached) return events;

  p.hp = Math.max(0, p.hp - amount);

  const wasDestroyed = damage.destroyed;
  const wasEngineDead = damage.engineDead;
  const wasPilotDead = damage.pilotDead;
  const prevFuelLeak = damage.fuelLeakRate;
  const prevOilLeak = damage.oilLeakRate;

  if (partId === 'fuselage' && p.hp <= p.maxHp * 0.25) {
    damage.engineDead = true;
  } else if (partId === 'engine') {
    if (p.hp < p.maxHp * 0.72) {
      damage.oilLeakRate = Math.max(damage.oilLeakRate, 0.4 + (1 - p.hp / p.maxHp) * 1.0);
    }
    if (p.hp <= 0) {
      damage.engineDead = true;
    }
  } else if (partId === 'fuel_tank') {
    if (p.hp < p.maxHp * 0.75) {
      damage.fuelLeakRate = Math.max(damage.fuelLeakRate, 5.0 + (1 - p.hp / p.maxHp) * 15.0);
    }
  } else if (partId === 'pilot' && p.hp <= 0) {
    damage.pilotDead = true;
    damage.destroyed = true;
  }

  const partSpec = spec.parts[partId];
  const localOffset = { x: partSpec.localPos[0], y: partSpec.localPos[1], z: partSpec.localPos[2] };
  const worldPos = v3Add(aircraftPos, qRotateVec(aircraftQuat, localOffset));

  let wasDetached = false;
  if (p.hp <= 0) {
    if (partId === 'fuselage') {
      // Fuselage cannot visually vanish; aircraft becomes destroyed/fatal
      damage.engineDead = true;
      damage.destroyed = true;
    } else if (partSpec.internal) {
      // Internal modules (pilot, engine, fuel_tank) never visually detach off the mesh
      if (partId === 'engine') damage.engineDead = true;
      if (partId === 'pilot') {
        damage.pilotDead = true;
        damage.destroyed = true;
      }
      if (partId === 'fuel_tank') damage.fuelLeakRate = Math.max(damage.fuelLeakRate, 20.0);
    } else {
      p.detached = true;
      wasDetached = true;
      if (partId === 'propeller') {
        damage.engineDead = true;
      }
      // Also detach child parts (e.g. gear_l when wing_l detaches)
      for (const otherKey of Object.keys(spec.parts) as PartId[]) {
        const otherSpec = spec.parts[otherKey];
        if (otherSpec.parentPart === partId && !damage.parts[otherKey].detached) {
          damage.parts[otherKey].detached = true;
          damage.parts[otherKey].hp = 0;
        }
      }
      // Fatal condition check: losing either wing, vertical fin, both elevators, or fuselage kill
      if (
        damage.parts.wing_l.detached ||
        damage.parts.wing_r.detached ||
        damage.parts.tail_v.detached ||
        (damage.parts.tail_h_l.detached && damage.parts.tail_h_r.detached)
      ) {
        damage.destroyed = true;
      }
    }

    const becameFatal = !wasDestroyed && damage.destroyed;
    const shouldEmitZeroHp =
      wasDetached ||
      partId === 'fuselage' ||
      (partId === 'pilot' && !wasPilotDead) ||
      (partId === 'engine' && !wasEngineDead) ||
      (partId === 'fuel_tank' && prevFuelLeak < 19.5);

    if (shouldEmitZeroHp) {
      events.push({
        targetId,
        partId,
        wasDetached,
        severity: becameFatal ? 'fatal' : 'critical',
        worldPos,
        worldVel: { ...aircraftVel },
        attackerId,
        reason,
      });
    }
  } else {
    const newLeakTriggered =
      (partId === 'fuel_tank' && prevFuelLeak <= 0 && damage.fuelLeakRate > 0) ||
      (partId === 'engine' && prevOilLeak <= 0 && damage.oilLeakRate > 0);
    const crossedCritical =
      !p.criticalReported &&
      (p.hp <= p.maxHp * 0.45 || (!wasEngineDead && damage.engineDead) || newLeakTriggered);
    if (crossedCritical) {
      p.criticalReported = true;
    }
    events.push({
      targetId,
      partId,
      wasDetached: false,
      severity: crossedCritical ? 'critical' : 'hit',
      worldPos,
      worldVel: { ...aircraftVel },
      attackerId,
      reason,
    });
  }

  return events;
}

/**
 * Triggers realistic multi-piece structural breakup when an aircraft suffers a fatal crash
 * (e.g., slamming fuselage into terrain, building, bridge, or another aircraft).
 */
export function triggerFullBreakup(
  targetId: string,
  spec: AircraftSpec,
  damage: DamageModelState,
  aircraftPos: Vec3,
  aircraftQuat: { x: number; y: number; z: number; w: number },
  aircraftVel: Vec3,
  reason: DamageEvent['reason'],
  attackerId?: string,
): DamageEvent[] {
  const events: DamageEvent[] = [];
  damage.engineDead = true;
  damage.pilotDead = true;
  damage.destroyed = true;
  damage.parts.fuselage.hp = 0;
  damage.parts.engine.hp = 0;
  damage.parts.pilot.hp = 0;
  damage.parts.fuel_tank.hp = 0;

  const order: PartId[] = ['wing_l', 'wing_r', 'tail_h_l', 'tail_h_r', 'tail_v', 'propeller', 'gear_l', 'gear_r'];
  for (const partId of order) {
    const p = damage.parts[partId];
    if (!p || p.detached) continue;
    p.hp = 0;
    p.detached = true;
    const partSpec = spec.parts[partId];
    const localOffset = { x: partSpec.localPos[0], y: partSpec.localPos[1], z: partSpec.localPos[2] };
    const worldPos = v3Add(aircraftPos, qRotateVec(aircraftQuat, localOffset));
    events.push({
      targetId,
      partId,
      wasDetached: true,
      severity: 'fatal',
      worldPos,
      worldVel: { ...aircraftVel },
      attackerId,
      reason,
    });
  }
  return events;
}
