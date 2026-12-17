import * as THREE from 'three';
import { AircraftSpec, PartId } from '../data/aircraft';
import { LiverySpec } from '../data/liveries';
import { stepFlightPhysics, TerrainQueryFn } from '../physics/aerodynamics';
import {
  BallisticsSystem,
  FiredShotAudioEvent,
  computeBallisticLeadPoint,
} from '../physics/ballistics';
import { DebrisSystem } from '../physics/debris';
import { resolveBuildingCollisions } from '../physics/buildingCollision';
import { WarThunderInstructor } from '../physics/instructor';
import { Vec3, clamp, qRotateVec, v3Add, v3DistSq, v3Dot, v3Len, v3Norm, v3Sub } from '../physics/math';
import { applyPartDamage, triggerFullBreakup } from '../physics/damage';
import { AIRFIELDS, getVisualTerrainHeight } from '../world/islandTerrain';
import { ColliderWorld } from '../world/colliderWorld';
import { AircraftEntity } from './aircraftEntity';

export const AI_VISION_RANGE_M = 1000;
/** Score awarded for shooting down an aircraft. */
export const SCORE_AIRCRAFT_KILL = 100;
/** Score awarded for destroying an enemy military base (375 kg TNT / BR1). */
export const SCORE_BASE_KILL = 500;
/** Default match limit in points (20 aircraft kills = 4 base kills = 2000). */
export const MATCH_SCORE_LIMIT = 2000;

/** World-space patrol rings (legacy rings scaled 2x and lifted clear of the 2x peaks). */
const PATROL_BLUE: Vec3[][] = [
  [
    { x: 240, y: 760, z: -320 },
    { x: -680, y: 820, z: -2160 },
    { x: 960, y: 790, z: -1800 },
    { x: 160, y: 740, z: 1800 },
  ],
  [
    { x: -1440, y: 800, z: -600 },
    { x: -2100, y: 780, z: -440 },
    { x: -480, y: 840, z: -2160 },
    { x: -1280, y: 760, z: 1600 },
  ],
  [
    { x: 1760, y: 820, z: -520 },
    { x: 2240, y: 840, z: -2160 },
    { x: 760, y: 790, z: -2160 },
    { x: 1360, y: 780, z: 1600 },
  ],
];
const PATROL_RED: Vec3[][] = [
  [
    { x: -240, y: 760, z: -320 },
    { x: 720, y: 820, z: -2160 },
    { x: -840, y: 800, z: -1800 },
    { x: 0, y: 760, z: -3400 },
  ],
  [
    { x: -1560, y: 820, z: -720 },
    { x: -1920, y: 800, z: -2160 },
    { x: -480, y: 850, z: -2160 },
    { x: -1360, y: 780, z: -3700 },
  ],
  [
    { x: 1680, y: 820, z: -560 },
    { x: 1920, y: 840, z: -2160 },
    { x: 760, y: 800, z: -2160 },
    { x: 1520, y: 790, z: -3700 },
  ],
];

/** One flyable type the AI squadrons can be equipped with. */
export interface AirFleetType {
  spec: AircraftSpec;
  template: THREE.Group;
  livery: LiverySpec;
}

export interface AiSlot {
  entity: AircraftEntity;
  instructor: WarThunderInstructor;
  team: 'blue' | 'red';
  patrolWaypoints: Vec3[];
  wpIndex: number;
  targetId: string | null;
  evadeTimer: number;
  respawnTimer: number;
  /** Seconds of post-spawn collision grace left (no collision damage while
   *  > 0): fresh spawns at the airfields must not ram each other in the
   *  first seconds of the match / after respawn. */
  spawnGraceSec: number;
  smokeTimer: number;
  fuelLeakTimer: number;
  thinkTimer: number;
  physAccum: number;
  throttleCmd: number;
  triggerHeld: boolean;
  killReported: boolean;
}

export interface AiStepContext {
  dt: number;
  player: AircraftEntity;
  cameraPos: Vec3;
  terrainQuery: TerrainQueryFn;
  colliders: ColliderWorld;
  debris: DebrisSystem;
  ballistics: BallisticsSystem;
  onSmoke: (pos: Vec3) => void;
  onFuelLeak: (pos: Vec3, vel: Vec3) => void;
  onShotAudio: (ev: FiredShotAudioEvent, distM: number) => void;
  onAircraftDown: (victimTeam: 'blue' | 'red', attackerId: string | undefined, name: string, victimId?: string) => void;
  onCrashExplosion?: (pos: Vec3) => void;
}

export class AiFleetManager {
  public readonly flying: AiSlot[] = [];
  public readonly parked: AircraftEntity[] = [];
  public readonly scoreLimit: number;
  public blueKills = 0;
  public redKills = 0;
  public blueScore = 0;
  public redScore = 0;
  public matchWinner: 'blue' | 'red' | null = null;

  private readonly types: readonly AirFleetType[];
  private readonly scene: THREE.Scene;

  constructor(scene: THREE.Scene, types: readonly AirFleetType[], scoreLimit = MATCH_SCORE_LIMIT) {
    if (types.length === 0) throw new Error('AiFleetManager needs at least one aircraft type');
    this.scene = scene;
    this.types = types;
    this.scoreLimit = scoreLimit;
    this.spawnParkedTargets();
    this.spawnTeamSquadrons();
  }

  /** Aircraft type for a squadron index: the fleet mixes all Rank I types. */
  private typeFor(index: number): AirFleetType {
    return this.types[index % this.types.length];
  }

  private parkedSpots(): Array<{ x: number; y: number; z: number; yaw: number }> {
    // 2 parked targets on each Enemy apron (main east side, east forward west side)
    const out: Array<{ x: number; y: number; z: number; yaw: number }> = [];
    for (const af of AIRFIELDS) {
      if (af.team !== 'red') continue;
      const apCx = (af.apronMinX + af.apronMaxX) / 2;
      const apCz = (af.apronMinZ + af.apronMaxZ) / 2;
      const y = af.elevation + 0.15 + 1.15;
      out.push({ x: apCx - 22, y, z: apCz - 95, yaw: Math.PI * 0.48 });
      out.push({ x: apCx + 16, y, z: apCz + 55, yaw: Math.PI * 0.85 });
    }
    return out;
  }

  private spawnParkedTargets(): void {
    const spots = this.parkedSpots();

    spots.forEach((s, idx) => {
      const type = this.typeFor(idx);
      const ent = new AircraftEntity(
        `parked_${idx}`,
        type.spec,
        type.livery,
        type.template,
        { x: s.x, y: s.y, z: s.z },
        s.yaw,
        0,
        true,
        false,
        true,
        'red',
      );
      this.scene.add(ent.root);
      this.parked.push(ent);
    });
  }

  /** Launch slot for the idx-th AI of a team: all launch from the team's main airfield. */
  private fleetSpawn(team: 'blue' | 'red', idx: number): { pos: Vec3; yaw: number; wps: Vec3[] } {
    const isBlue = team === 'blue';
    const base = AIRFIELDS.find((a) => a.id === (isBlue ? 'allied_main' : 'enemy_main'))!;
    const flight = isBlue ? Math.floor(idx / 3) : idx % 3;
    const wing = isBlue ? idx % 3 : Math.floor(idx / 3);
    const laneX = isBlue
      ? (flight - 1) * 220 + (wing - 1) * 34
      : (flight - 1) * 230 + (wing - 1.5) * 33;
    const yaw = isBlue ? 0 : Math.PI;
    // Launch in the air above the home strip, climbing toward the front.
    const z = isBlue
      ? base.minZ + 360 - flight * 180 + Math.abs(wing - 1) * 90 + 200
      : base.maxZ - 360 + flight * 170 - wing * 80 - 200;
    const pos: Vec3 = {
      x: base.cx + laneX,
      y: 520 + flight * 70 + wing * 28,
      z,
    };
    const wps = (isBlue ? PATROL_BLUE : PATROL_RED)[isBlue ? flight : idx % 3];
    return { pos, yaw, wps };
  }

  private spawnTeamSquadrons(): void {
    // 9 Allied AI fighters (Player + 9 AI = 10 BLUE), launching North from Allied Main.
    for (let i = 0; i < 9; i++) {
      const { pos, yaw, wps } = this.fleetSpawn('blue', i);
      const type = this.typeFor(i);
      const ent = new AircraftEntity(
        `ally_${i}`,
        type.spec,
        type.livery,
        type.template,
        pos,
        yaw,
        88,
        false,
        false,
        false,
        'blue',
      );
      ent.flight.throttle = 0.88;
      this.scene.add(ent.root);
      this.flying.push({
        entity: ent,
        instructor: new WarThunderInstructor(v3Norm(v3Sub(wps[0], pos))),
        team: 'blue',
        patrolWaypoints: wps,
        wpIndex: 0,
        targetId: null,
        evadeTimer: 0,
        respawnTimer: 0,
        smokeTimer: 0,
        fuelLeakTimer: 0,
        thinkTimer: (i * 0.011) % 0.1,
        physAccum: 0,
        throttleCmd: 0.88,
        triggerHeld: false,
        killReported: false,
        spawnGraceSec: 8,
      });
    }

    // 10 Enemy AI fighters (10 RED), launching South from Enemy Main.
    for (let i = 0; i < 10; i++) {
      const { pos, yaw, wps } = this.fleetSpawn('red', i);
      const type = this.typeFor(i + 2);
      const ent = new AircraftEntity(
        `enemy_${i}`,
        type.spec,
        type.livery,
        type.template,
        pos,
        yaw,
        88,
        false,
        false,
        false,
        'red',
      );
      ent.flight.throttle = 0.88;
      this.scene.add(ent.root);
      this.flying.push({
        entity: ent,
        instructor: new WarThunderInstructor(v3Norm(v3Sub(wps[0], pos))),
        team: 'red',
        patrolWaypoints: wps,
        wpIndex: 0,
        targetId: null,
        evadeTimer: 0,
        respawnTimer: 0,
        smokeTimer: 0,
        fuelLeakTimer: 0,
        thinkTimer: (i * 0.013) % 0.1,
        physAccum: 0,
        throttleCmd: 0.88,
        triggerHeld: false,
        killReported: false,
        spawnGraceSec: 8,
      });
    }
  }

  public getAllTargetable(): AircraftEntity[] {
    const out: AircraftEntity[] = [];
    for (const s of this.flying) {
      if (s.respawnTimer <= 0) out.push(s.entity);
    }
    for (const p of this.parked) {
      if (!p.damage.destroyed) out.push(p);
    }
    return out;
  }

  public getTeamCounts(player: AircraftEntity): {
    blueAlive: number;
    redAlive: number;
    blueKills: number;
    redKills: number;
    blueScore: number;
    redScore: number;
    scoreLimit: number;
    matchWinner: 'blue' | 'red' | null;
  } {
    let blueAlive = player.damage.destroyed ? 0 : 1;
    let redAlive = 0;
    for (const s of this.flying) {
      const alive = s.respawnTimer <= 0 && !s.entity.damage.destroyed && !s.entity.damage.pilotDead;
      if (!alive) continue;
      if (s.team === 'blue') blueAlive++;
      else redAlive++;
    }
    return {
      blueAlive,
      redAlive,
      blueKills: this.blueKills,
      redKills: this.redKills,
      blueScore: this.blueScore,
      redScore: this.redScore,
      scoreLimit: this.scoreLimit,
      matchWinner: this.matchWinner,
    };
  }

  public notifyHit(targetId: string): void {
    const slot = this.flying.find((s) => s.entity.id === targetId);
    if (slot) {
      slot.evadeTimer = 3.2;
    }
  }

  /** Awards points to a team (aircraft kill = 100, base destruction = 500). */
  public addTeamScore(team: 'blue' | 'red', points: number): void {
    if (this.matchWinner !== null) return;
    if (team === 'blue') {
      this.blueScore = Math.min(this.scoreLimit, this.blueScore + Math.max(0, Math.round(points)));
      if (this.blueScore >= this.scoreLimit) this.matchWinner = 'blue';
    } else {
      this.redScore = Math.min(this.scoreLimit, this.redScore + Math.max(0, Math.round(points)));
      if (this.redScore >= this.scoreLimit) this.matchWinner = 'red';
    }
  }

  public notifyKill(victimTeam: 'blue' | 'red'): void {
    if (this.matchWinner !== null) return;
    if (victimTeam === 'red') {
      this.blueKills++;
    } else {
      this.redKills++;
    }
    this.addTeamScore(victimTeam === 'red' ? 'blue' : 'red', SCORE_AIRCRAFT_KILL);
  }

  public setScoresForTest(blueScore: number, redScore: number): void {
    this.blueScore = clamp(Math.round(blueScore), 0, this.scoreLimit);
    this.redScore = clamp(Math.round(redScore), 0, this.scoreLimit);
    this.blueKills = Math.floor(this.blueScore / SCORE_AIRCRAFT_KILL);
    this.redKills = Math.floor(this.redScore / SCORE_AIRCRAFT_KILL);
    if (this.blueScore >= this.scoreLimit) this.matchWinner = 'blue';
    else if (this.redScore >= this.scoreLimit) this.matchWinner = 'red';
    else this.matchWinner = null;
  }

  public resetMatch(): void {
    this.blueKills = 0;
    this.redKills = 0;
    this.blueScore = 0;
    this.redScore = 0;
    this.matchWinner = null;

    let blueIdx = 0;
    let redIdx = 0;

    for (const slot of this.flying) {
      const idx = slot.team === 'blue' ? blueIdx++ : redIdx++;
      const { pos, yaw } = this.fleetSpawn(slot.team, idx);
      slot.entity.reset(pos, yaw, 88, false);
      slot.entity.flight.throttle = 0.88;
      slot.instructor.syncToNose(slot.entity.flight);
      slot.entity.damage.destroyed = false;
      slot.entity.damage.pilotDead = false;
      slot.entity.damage.engineDead = false;
      slot.entity.root.visible = true;
      slot.wpIndex = 0;
      slot.targetId = null;
      slot.evadeTimer = 0;
      slot.respawnTimer = 0;
      slot.spawnGraceSec = 8;
      slot.smokeTimer = 0;
      slot.fuelLeakTimer = 0;
      slot.killReported = false;
      slot.triggerHeld = false;
    }

    const spots = this.parkedSpots();
    this.parked.forEach((p, idx) => {
      const s = spots[idx % spots.length];
      p.reset({ x: s.x, y: s.y, z: s.z }, s.yaw, 0, true);
    });
  }

  public step(ctx: AiStepContext): void {
    const { dt, player, cameraPos, terrainQuery, debris, ballistics } = ctx;
    const combatTargets: AircraftEntity[] = [player, ...this.flying.filter((s) => s.respawnTimer <= 0).map((s) => s.entity)];

    // Step parked base targets lightly
    for (const p of this.parked) {
      if (p.damage.destroyed) continue;
      p.flight.throttle = 0;
      p.flight.rpm = 0;
      p.flight.propAngle = 0;
      p.syncVisuals();
    }

    const visionSq = AI_VISION_RANGE_M * AI_VISION_RANGE_M;

    for (const slot of this.flying) {
      const ent = slot.entity;
      if (slot.respawnTimer > 0) {
        slot.respawnTimer -= dt;
        if (slot.respawnTimer <= 0) {
          const isBlue = slot.team === 'blue';
          // Respawn from a random friendly airfield (main or forward strip)
          const bases = AIRFIELDS.filter((a) => (isBlue ? a.team === 'blue' : a.team === 'red'));
          const base = bases[Math.floor(Math.random() * bases.length)];
          const spawnZ = isBlue ? base.minZ + 360 : base.maxZ - 360;
          const jitterX = (Math.random() - 0.5) * 420;
          const yaw = isBlue ? 0 : Math.PI;
          ent.reset({ x: base.cx + jitterX, y: 520 + Math.random() * 90, z: spawnZ }, yaw, 88, false);
          ent.damage.destroyed = false;
          ent.damage.pilotDead = false;
          ent.damage.engineDead = false;
          ent.root.visible = true;
          ent.flight.throttle = 0.88;
          slot.wpIndex = 0;
          slot.targetId = null;
          slot.evadeTimer = 0;
          slot.killReported = false;
          slot.triggerHeld = false;
          slot.spawnGraceSec = 8;
        }
        continue;
      }

      if (slot.spawnGraceSec > 0) slot.spawnGraceSec = Math.max(0, slot.spawnGraceSec - dt);

      const deadOrCrippled =
        ent.damage.destroyed ||
        ent.damage.pilotDead ||
        ent.damage.engineDead ||
        ent.damage.parts.wing_l.detached ||
        ent.damage.parts.wing_r.detached;

      if (deadOrCrippled && !slot.killReported) {
        slot.killReported = true;
        slot.triggerHeld = false;
        this.notifyKill(slot.team);
        ctx.onAircraftDown(slot.team, undefined, ent.spec.nameRu, slot.entity.id);
      }

      if (slot.evadeTimer > 0) slot.evadeTimer -= dt;

      // 10 Hz Fair-Vision BFM Tactical Decision
      slot.thinkTimer -= dt;
      if (!deadOrCrippled && slot.thinkTimer <= 0) {
        slot.thinkTimer = 0.1;
        const pos = ent.flight.pos;
        const fwd = qRotateVec(ent.flight.quat, { x: 0, y: 0, z: -1 });

        // Strict <= 1000 m visual search ONLY (zero wallhack beyond player sight limit!)
        let bestEnemy: AircraftEntity | null = null;
        let bestScore = Infinity;
        let rearThreat: AircraftEntity | null = null;

        for (const cand of combatTargets) {
          if (cand.team === slot.team || cand.damage.destroyed || cand.isParked) continue;
          const dSq = v3DistSq(pos, cand.flight.pos);
          if (dSq > visionSq) continue;
          const dist = Math.sqrt(dSq);
          const toCand = v3Norm(v3Sub(cand.flight.pos, pos));
          const align = v3Dot(fwd, toCand);
          // Notice threat on tail (< 460 m behind)
          if (dist < 460 && align < -0.25) {
            rearThreat = cand;
          }
          const score = dist * (1.25 - align * 0.45);
          if (score < bestScore) {
            bestScore = score;
            bestEnemy = cand;
          }
        }

        slot.targetId = bestEnemy ? bestEnemy.id : null;
        slot.triggerHeld = false;

        let desiredAimDir: Vec3;
        if (rearThreat || slot.evadeTimer > 0) {
          // Tough Defensive Break / Rolling Scissors perpendicular + high-energy climb
          const threatDir = rearThreat
            ? v3Norm(v3Sub(rearThreat.flight.pos, pos))
            : fwd;
          const sideSign = ((ent.id.charCodeAt(ent.id.length - 1) & 1) === 0 ? 1 : -1) *
            Math.sin(performance.now() * 0.0018 + ent.id.length);
          desiredAimDir = v3Norm({
            x: -threatDir.z * (sideSign >= 0 ? 1 : -1),
            y: 0.34 + 0.18 * Math.sin(performance.now() * 0.0025),
            z: threatDir.x * (sideSign >= 0 ? 1 : -1),
          });
          slot.throttleCmd = 1.05; // WEP defensive break
        } else if (bestEnemy) {
          // Lead-Pursuit Dogfight Attack
          const weapon = ent.guns[0].weapon;
          const lead = computeBallisticLeadPoint(pos, ent.flight.vel, bestEnemy.flight.pos, bestEnemy.flight.vel, weapon);
          if (lead.distM > 460) {
            desiredAimDir = v3Norm({
              x: lead.aimDir.x,
              y: lead.aimDir.y + 0.04,
              z: lead.aimDir.z,
            });
          } else {
            desiredAimDir = lead.aimDir;
          }
          const aimCos = v3Dot(fwd, desiredAimDir);

          if (lead.distM < 210 && ent.flight.iasKmh > bestEnemy.flight.iasKmh + 40) {
            slot.throttleCmd = 0.62;
          } else {
            slot.throttleCmd = aimCos < 0.72 || pos.y < 320 ? 1.05 : 0.90;
          }

          // Pull trigger within effective 7.62 ShKAS range with friendly-fire ray safety check!
          const leadAngleDot = v3Dot(fwd, lead.aimDir);
          if (lead.distM < 560 && leadAngleDot > 0.992) {
            let friendInLine = false;
            for (const fnd of combatTargets) {
              if (fnd.team !== slot.team || fnd.id === ent.id || fnd.damage.destroyed) continue;
              const toFnd = v3Sub(fnd.flight.pos, pos);
              const proj = v3Dot(toFnd, fwd);
              if (proj > 5 && proj < lead.distM + 40) {
                const perpSq = v3Dot(toFnd, toFnd) - proj * proj;
                if (perpSq < 14 * 14) {
                  friendInLine = true;
                  break;
                }
              }
            }
            if (!friendInLine) {
              slot.triggerHeld = true;
            }
          }
        } else {
          // Patrol toward contested frontline zone
          const wp = slot.patrolWaypoints[slot.wpIndex];
          if (v3DistSq(pos, wp) < 220 * 220) {
            slot.wpIndex = (slot.wpIndex + 1) % slot.patrolWaypoints.length;
          }
          desiredAimDir = v3Norm(v3Sub(slot.patrolWaypoints[slot.wpIndex], pos));
          slot.throttleCmd = 0.85;
        }

        // Strict Terrain & Ocean Avoidance Floor
        const lookAhead = {
          x: pos.x + ent.flight.vel.x * 2.2,
          y: pos.y + ent.flight.vel.y * 2.2,
          z: pos.z + ent.flight.vel.z * 2.2,
        };
        const floorNow = Math.max(0, getVisualTerrainHeight(pos.x, pos.z));
        const floorAhead = Math.max(0, getVisualTerrainHeight(lookAhead.x, lookAhead.z));
        const clearance = Math.min(pos.y - floorNow, lookAhead.y - floorAhead);
        if (clearance < 85) {
          const pullStrength = clamp((85 - clearance) / 55, 0.25, 1.0);
          desiredAimDir = v3Norm({
            x: desiredAimDir.x * (1 - pullStrength * 0.45),
            y: Math.max(desiredAimDir.y, 0.48 * pullStrength),
            z: desiredAimDir.z * (1 - pullStrength * 0.45),
          });
          slot.throttleCmd = 1.02;
          slot.triggerHeld = false;
        }

        slot.instructor.aimDir = desiredAimDir;
        slot.instructor.aimUp = { x: 0, y: 1, z: 0 };
      } else if (deadOrCrippled) {
        slot.triggerHeld = false;
      }

      // Distant AI outside visual dogfight (> 1100 m) step cleanly at 30 Hz (saves ~50% AI physics CPU!)
      const camDist = v3Len(v3Sub(ent.flight.pos, cameraPos));
      const physDtTarget = camDist > 1100 ? 1 / 30 : 0;
      slot.physAccum += dt;
      if (slot.physAccum >= physDtTarget) {
        const effDt = Math.min(0.05, slot.physAccum);
        slot.physAccum = 0;

        const instCmd = slot.instructor.update(
          ent.flight,
          ent.spec,
          ent.damage,
          {
            roll: deadOrCrippled ? 0.35 : 0,
            pitch: 0,
            yaw: 0,
          },
          effDt,
        );

        const subSteps = effDt > 1 / 55 ? 2 : 1;
        const subDt = effDt / subSteps;
        for (let i = 0; i < subSteps; i++) {
          const prevAiPos = { ...ent.flight.pos };
          const evs = stepFlightPhysics(
            ent.flight,
            ent.spec,
            ent.damage,
            {
              roll: clamp(instCmd.roll, -1, 1),
              pitch: clamp(instCmd.pitch, -1, 1),
              yaw: clamp(instCmd.yaw, -1, 1),
              throttle: deadOrCrippled ? 0 : slot.throttleCmd,
              gearDown: false,
              flapsStage: 0,
              brake: 0,
            },
            subDt,
            terrainQuery,
          );
          ent.handleDamageEvents(evs, debris);
          // Solid buildings for AI too — no ghosting through towers/houses.
          if (ctx.colliders && !ent.damage.destroyed) {
            const colEvs = resolveBuildingCollisions(ctx.colliders, ent, prevAiPos);
            if (colEvs.length > 0) ent.handleDamageEvents(colEvs, debris);
          }
        }
      }

      // Fire AI guns via shared BallisticsSystem
      if (!deadOrCrippled) {
        const shotEvents = ballistics.fireGuns(
          ent.id,
          ent.flight,
          ent.damage,
          ent.guns,
          slot.triggerHeld,
          dt,
          slot.team,
        );
        if (camDist < 650) {
          for (const se of shotEvents) {
            ent.triggerMuzzleFlash(se.gunIndex);
            ctx.onShotAudio(se, camDist);
          }
        }
      }
      ent.updateMuzzleFlashes(dt);

      // Distance-based LOD & shadow culling applied in main.ts via updateLodAndCulling

      if (camDist < 1200) {
        if (ent.damage.fuelLeakRate > 0) {
          slot.fuelLeakTimer -= dt;
          if (slot.fuelLeakTimer <= 0) {
            slot.fuelLeakTimer = 0.05;
            ctx.onFuelLeak(ent.flight.pos, ent.flight.vel);
          }
        }
        if (
          ent.damage.parts.fuselage.hp < ent.damage.parts.fuselage.maxHp * 0.7 ||
          ent.damage.oilLeakRate > 0 ||
          ent.damage.engineDead
        ) {
          slot.smokeTimer -= dt;
          if (slot.smokeTimer <= 0) {
            slot.smokeTimer = 0.08;
            ctx.onSmoke(ent.flight.pos);
          }
        }
      }

      // Ground crash cleanup & fast respawn near team home base while match is active
      if (deadOrCrippled && (ent.flight.isOnGround || ent.flight.pos.y <= 1.2)) {
        if (camDist < 3200) {
          ctx.onCrashExplosion?.(ent.flight.pos);
        }
        slot.respawnTimer = this.matchWinner === null ? 12.0 : 9999;
        ent.root.visible = false;
      }

      ent.syncVisuals();
    }

    // AI <-> AI mid-air collisions: sphere checks between flying slots
    // (player collisions are handled in main.ts). Spawn-grace slots pass
    // through each other harmlessly so fresh airfield spawns never ram.
    const aliveSlots = this.flying.filter(
      (s) => s.respawnTimer <= 0 && !s.entity.damage.destroyed && !s.entity.damage.pilotDead,
    );
    for (let i = 0; i < aliveSlots.length; i++) {
      const a = aliveSlots[i];
      for (let j = i + 1; j < aliveSlots.length; j++) {
        const b = aliveSlots[j];
        if (a.spawnGraceSec > 0 || b.spawnGraceSec > 0) continue;
        const ea = a.entity;
        const eb = b.entity;
        if (v3DistSq(ea.flight.pos, eb.flight.pos) > 100) continue;
        let collided = false;
        const partsA: Array<{ partId: PartId; offset: [number, number, number]; r: number }> = [
          { partId: 'fuselage', offset: [0, 0, -0.3], r: 1.05 },
          { partId: 'wing_l', offset: [-2.8, 0, -0.2], r: 1.25 },
          { partId: 'wing_r', offset: [2.8, 0, -0.2], r: 1.25 },
        ];
        outer: for (const pa of partsA) {
          if (ea.damage.parts[pa.partId].detached) continue;
          const wa = v3Add(ea.flight.pos, qRotateVec(ea.flight.quat, { x: pa.offset[0], y: pa.offset[1], z: pa.offset[2] }));
          for (const pbId of ['fuselage', 'wing_l', 'wing_r'] as PartId[]) {
            if (eb.damage.parts[pbId].detached) continue;
            const opSpec = eb.spec.parts[pbId];
            const wb = v3Add(eb.flight.pos, qRotateVec(eb.flight.quat, { x: opSpec.localPos[0], y: opSpec.localPos[1], z: opSpec.localPos[2] }));
            const rSum = pa.r + opSpec.hitRadius * 0.8;
            if (v3DistSq(wa, wb) <= rSum * rSum) {
              collided = true;
              if (pa.partId === 'fuselage' && pbId === 'fuselage') {
                const evA = triggerFullBreakup(ea.id, ea.spec, ea.damage, ea.flight.pos, ea.flight.quat, ea.flight.vel, 'collision', eb.id);
                const evB = triggerFullBreakup(eb.id, eb.spec, eb.damage, eb.flight.pos, eb.flight.quat, eb.flight.vel, 'collision', ea.id);
                ea.handleDamageEvents(evA, debris);
                eb.handleDamageEvents(evB, debris);
              } else {
                const evA = applyPartDamage(ea.id, ea.spec, ea.damage, pa.partId, 260, ea.flight.pos, ea.flight.quat, ea.flight.vel, 'collision', eb.id);
                const evB = applyPartDamage(eb.id, eb.spec, eb.damage, pbId, 260, eb.flight.pos, eb.flight.quat, eb.flight.vel, 'collision', ea.id);
                ea.handleDamageEvents(evA, debris);
                eb.handleDamageEvents(evB, debris);
              }
              break outer;
            }
          }
        }
        void collided;
      }
    }
  }
}
