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
  reason: 'ballistic' | 'collision' | 'overspeed' | 'overg';
}

export interface DamageModelState {
  parts: Record<PartId, PartState>;
  engineDead: boolean;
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

  const wasEngineDead = damage.engineDead;
  if (partId === 'fuselage' && p.hp <= p.maxHp * 0.25) {
    damage.engineDead = true;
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
      // Fatal condition check: losing both wings or fuselage kill
      if (damage.parts.wing_l.detached && damage.parts.wing_r.detached) {
        damage.destroyed = true;
      }
    }

    events.push({
      targetId,
      partId,
      wasDetached,
      severity: damage.destroyed ? 'fatal' : 'critical',
      worldPos,
      worldVel: { ...aircraftVel },
      attackerId,
      reason,
    });
  } else {
    const crossedCritical =
      !p.criticalReported && (p.hp <= p.maxHp * 0.45 || (!wasEngineDead && damage.engineDead));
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
  damage.destroyed = true;
  damage.parts.fuselage.hp = 0;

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
