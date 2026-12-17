import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BombSystem, predictBombImpact } from '../physics/bombs';
import { GroundBattle } from '../world/groundBattle';
import { getVisualTerrainHeight } from '../world/islandTerrain';
import { BASE_DURABILITY_TNT, getBombSpec, SCORE_AA_KILL, SCORE_BASE_KILL, SCORE_INFANTRY_KILL } from '../data/bombs';

const LEVEL_FLIGHT = { x: 0, y: 0, z: -88 };
const IDENTITY_QUAT = { x: 0, y: 0, z: 0, w: 1 };

/** Runs one bomb from release to impact and returns the impact plus its time. */
function simulateDrop(x: number, y: number, z: number) {
  const scene = new THREE.Scene();
  const system = new BombSystem(scene);
  system.drop({
    bombId: 'fab_100',
    pos: { x, y, z },
    vel: LEVEL_FLIGHT,
    team: 'blue',
    ownerId: 'test',
    quat: IDENTITY_QUAT,
  });
  let elapsed = 0;
  for (let i = 0; i < 60 * 30 && system.active.length > 0; i++) {
    const impacts = system.step(1 / 60, getVisualTerrainHeight);
    elapsed += 1 / 60;
    if (impacts.length > 0) return { impact: impacts[0], elapsed, system };
  }
  return { impact: null, elapsed, system };
}

describe('bomb ballistics', () => {
  it('lists FAB-100 as a 40 kg TNT weapon that cannot level a 375 kg base alone', () => {
    const fab = getBombSpec('fab_100');
    expect(fab).toBeDefined();
    expect(fab!.tntKg).toBe(40);
    expect(fab!.baseDamage).toBeLessThan(BASE_DURABILITY_TNT * 0.15);
  });

  it('drops with the aircraft velocity and lands where the sight predicted', () => {
    const start = { x: 1400, y: 700, z: -900 };
    const predicted = predictBombImpact(getBombSpec('fab_100')!, start, LEVEL_FLIGHT, getVisualTerrainHeight);
    expect(predicted).not.toBeNull();
    const { impact, elapsed } = simulateDrop(start.x, start.y, start.z);
    expect(impact).not.toBeNull();
    expect(Math.abs(impact!.pos.x - predicted!.point.x)).toBeLessThan(6);
    expect(Math.abs(impact!.pos.z - predicted!.point.z)).toBeLessThan(6);
    expect(Math.abs(elapsed - predicted!.timeSec)).toBeLessThan(0.4);
    expect(impact!.pos.y).toBeCloseTo(getVisualTerrainHeight(impact!.pos.x, impact!.pos.z), 0);
  });
});

describe('ground battle scoring', () => {
  const makeField = () => new GroundBattle(new THREE.Scene());

  const base = (field: GroundBattle, name: string) => field.bases.find((b) => b.name === name)!;

  it('awards proportional points for partial base damage instead of a kill', () => {
    const field = makeField();
    const citadel = base(field, 'Iron Citadel');
    expect(citadel.durabilityTnt).toBe(BASE_DURABILITY_TNT);

    const result = field.applyBombImpact({
      spec: getBombSpec('fab_100')!,
      pos: { x: citadel.pos.x, y: citadel.pos.y, z: citadel.pos.z },
      team: 'blue',
      ownerId: 'test',
      flightSec: 10,
    });

    expect(result.baseDestroyed).toBe(false);
    expect(result.baseDamageTnt).toBeGreaterThan(30);
    expect(result.score).toBeGreaterThan(0);
    expect(result.score).toBeLessThan(SCORE_BASE_KILL * 0.2);
    expect(citadel.durabilityTnt).toBeLessThan(BASE_DURABILITY_TNT);
    expect(field.baseStatus.find((b) => b.name === 'Iron Citadel')!.frac).toBeLessThan(1);
  });

  it('needs many passes to level a base and then reports the full kill', () => {
    const field = makeField();
    const citadel = base(field, 'Iron Citadel');
    let score = 0;
    let destroyedAt = -1;
    for (let i = 0; i < 12; i++) {
      const r = field.applyBombImpact({
        spec: getBombSpec('fab_100')!,
        pos: { x: citadel.pos.x, y: citadel.pos.y, z: citadel.pos.z },
        team: 'blue',
        ownerId: 'test',
        flightSec: 10,
      });
      score += r.score;
      if (r.baseDestroyed) {
        destroyedAt = i;
        break;
      }
    }
    expect(destroyedAt).toBeGreaterThan(5);
    expect(destroyedAt).toBeLessThan(11);
    expect(citadel.destroyed).toBe(true);
    expect(score).toBeGreaterThanOrEqual(SCORE_BASE_KILL - 20);
  });

  it('scores AA and infantry kills far below an aircraft kill', () => {
    const field = makeField();
    const aa = field.targets.find((t) => t.kind === 'aa' && t.team === 'red')!;
    const infantry = field.targets.find((t) => t.kind === 'infantry' && t.team === 'red')!;

    const aaResult = field.applyBombImpact({
      spec: getBombSpec('fab_100')!,
      pos: { ...aa.pos },
      team: 'blue',
      ownerId: 'test',
      flightSec: 8,
    });
    const infantryResult = field.applyBombImpact({
      spec: getBombSpec('fab_100')!,
      pos: { ...infantry.pos },
      team: 'blue',
      ownerId: 'test',
      flightSec: 8,
    });

    expect(aaResult.aaKills).toBeGreaterThanOrEqual(1);
    expect(aaResult.score).toBe(SCORE_AA_KILL * aaResult.aaKills);
    expect(infantryResult.infantryKills).toBeGreaterThanOrEqual(1);
    expect(infantryResult.score).toBe(SCORE_INFANTRY_KILL * infantryResult.infantryKills);
    expect(aaResult.score).toBeLessThan(SCORE_AA_KILL + SCORE_BASE_KILL);
  });

  it('never damages its own side and resets cleanly for a new match', () => {
    const field = makeField();
    const friendly = field.targets.find((t) => t.team === 'blue' && t.kind === 'aa')!;
    const before = friendly.hp;
    const result = field.applyBombImpact({
      spec: getBombSpec('fab_100')!,
      pos: { ...friendly.pos },
      team: 'blue',
      ownerId: 'test',
      flightSec: 8,
    });
    expect(result.score).toBe(0);
    expect(friendly.hp).toBe(before);

    field.applyBombImpact({
      spec: getBombSpec('fab_100')!,
      pos: { ...base(field, 'Iron Citadel').pos },
      team: 'blue',
      ownerId: 'test',
      flightSec: 8,
    });
    field.reset();
    expect(base(field, 'Iron Citadel').durabilityTnt).toBe(BASE_DURABILITY_TNT);
    expect(base(field, 'Iron Citadel').destroyed).toBe(false);
  });
});
