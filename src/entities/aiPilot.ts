import * as THREE from 'three';
import { AIRCRAFT_SPECS } from '../data/aircraft';
import { LIVERIES } from '../data/liveries';
import { stepFlightPhysics, TerrainQueryFn } from '../physics/aerodynamics';
import { DebrisSystem } from '../physics/debris';
import { WarThunderInstructor } from '../physics/instructor';
import { Vec3, clamp, v3DistSq, v3Norm, v3Sub } from '../physics/math';
import { APRON_SURFACE_Y } from '../world/islandTerrain';
import { AircraftEntity } from './aircraftEntity';

export interface AiSlot {
  entity: AircraftEntity;
  instructor: WarThunderInstructor;
  waypoints: Vec3[];
  wpIndex: number;
  evadeTimer: number;
  respawnTimer: number;
  smokeTimer: number;
  killReported: boolean;
}

export class AiFleetManager {
  public readonly flying: AiSlot[] = [];
  public readonly parked: AircraftEntity[] = [];
  private readonly templateScene: THREE.Group;
  private readonly scene: THREE.Scene;

  constructor(scene: THREE.Scene, templateScene: THREE.Group) {
    this.scene = scene;
    this.templateScene = templateScene;
    this.spawnParkedPlanes();
    this.spawnFlyingPlanes();
  }

  private spawnParkedPlanes(): void {
    const spec = AIRCRAFT_SPECS.i16_type10;
    const spots: Array<{ x: number; z: number; yaw: number }> = [
      { x: 96, z: -70, yaw: Math.PI * 0.48 },
      { x: 102, z: 20, yaw: Math.PI * 0.52 },
      { x: 108, z: 110, yaw: Math.PI * 0.45 },
      { x: 126, z: 200, yaw: Math.PI * 0.85 },
      { x: 132, z: 290, yaw: Math.PI * 0.92 },
    ];

    spots.forEach((s, idx) => {
      const ent = new AircraftEntity(
        `parked_${idx}`,
        spec,
        LIVERIES.ussr_classic,
        this.templateScene,
        { x: s.x, y: APRON_SURFACE_Y + 1.15, z: s.z },
        s.yaw,
        0,
        true,
        false,
        true,
      );
      this.scene.add(ent.root);
      this.parked.push(ent);
    });
  }

  private spawnFlyingPlanes(): void {
    const spec = AIRCRAFT_SPECS.i16_type10;
    const routes: Vec3[][] = [
      // Harbor Bridge & Carrier Bay patrol
      [
        { x: -240, y: 210, z: -1240 },
        { x: -1480, y: 240, z: -1820 },
        { x: 840, y: 220, z: -1840 },
        { x: 90, y: 230, z: 420 },
      ],
      // Coastal Town & Western Windmills loop
      [
        { x: -800, y: 250, z: -720 },
        { x: -1150, y: 310, z: 820 },
        { x: -240, y: 280, z: 1080 },
        { x: -380, y: 240, z: -180 },
      ],
      // Low airfield & Lighthouse close patrol (flies near runway for immediate dogfight!)
      [
        { x: 20, y: 165, z: -850 },
        { x: 840, y: 195, z: -1840 },
        { x: 1320, y: 210, z: -480 },
        { x: 180, y: 175, z: 540 },
      ],
      // Southern Castle & Snowy Observatory Alpine Patrol
      [
        { x: 380, y: 420, z: 1480 },
        { x: -360, y: 440, z: 1620 },
        { x: 960, y: 410, z: 860 },
        { x: -260, y: 350, z: 220 },
      ],
      // Hydro Dam, Reservoir & Canyon Viaduct patrol
      [
        { x: 1320, y: 260, z: -180 },
        { x: 1320, y: 290, z: 500 },
        { x: 960, y: 250, z: 860 },
        { x: 220, y: 240, z: 220 },
      ],
      // Far Western Bush Airstrip & Carrier Bay loop
      [
        { x: -1820, y: 240, z: 220 },
        { x: -1480, y: 260, z: -1620 },
        { x: -800, y: 250, z: -720 },
        { x: -820, y: 270, z: 860 },
      ],
    ];

    routes.forEach((wps, idx) => {
      const start = wps[0];
      const next = wps[1];
      const yaw = Math.atan2(-(next.x - start.x), -(next.z - start.z));
      const ent = new AircraftEntity(
        `ai_${idx}`,
        spec,
        LIVERIES.ussr_classic,
        this.templateScene,
        start,
        yaw,
        82, // ~295 km/h cruise
        false,
        false,
        false,
      );
      ent.flight.throttle = 0.78;
      this.scene.add(ent.root);
      this.flying.push({
        entity: ent,
        instructor: new WarThunderInstructor(v3Norm(v3Sub(next, start))),
        waypoints: wps,
        wpIndex: 1,
        evadeTimer: 0,
        respawnTimer: 0,
        smokeTimer: 0,
        killReported: false,
      });
    });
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

  public notifyHit(targetId: string): void {
    const slot = this.flying.find((s) => s.entity.id === targetId);
    if (slot) {
      slot.evadeTimer = 3.5;
    }
  }

  public step(
    dt: number,
    terrainQuery: TerrainQueryFn,
    debris: DebrisSystem,
    onSmoke: (pos: Vec3) => void,
    onAiKilled: (nameRu: string) => void,
  ): void {
    const spec = AIRCRAFT_SPECS.i16_type10;

    // Step parked planes lightly (so hitting them breaks parts off realistically!)
    for (const p of this.parked) {
      if (p.damage.destroyed) continue;
      p.flight.throttle = 0;
      p.flight.rpm = 0;
      p.flight.propAngle = 0;
      p.syncVisuals();
    }

    for (const slot of this.flying) {
      const ent = slot.entity;
      if (slot.respawnTimer > 0) {
        slot.respawnTimer -= dt;
        if (slot.respawnTimer <= 0) {
          const wp0 = slot.waypoints[0];
          const wp1 = slot.waypoints[1];
          const yaw = Math.atan2(-(wp1.x - wp0.x), -(wp1.z - wp0.z));
          ent.reset({ x: wp0.x, y: wp0.y + 80, z: wp0.z }, yaw, 82, false);
          ent.flight.throttle = 0.78;
          slot.wpIndex = 1;
          slot.evadeTimer = 0;
          slot.killReported = false;
        }
        continue;
      }

      const deadOrCrippled =
        ent.damage.destroyed ||
        ent.damage.engineDead ||
        ent.damage.parts.wing_l.detached ||
        ent.damage.parts.wing_r.detached;

      if (deadOrCrippled && !slot.killReported) {
        slot.killReported = true;
        onAiKilled(spec.nameRu);
      }

      // Update AI waypoint guidance if healthy enough to fly
      if (!deadOrCrippled) {
        const wp = slot.waypoints[slot.wpIndex];
        if (v3DistSq(ent.flight.pos, wp) < 160 * 160) {
          slot.wpIndex = (slot.wpIndex + 1) % slot.waypoints.length;
        }
        const targetPos = { ...slot.waypoints[slot.wpIndex] };
        if (slot.evadeTimer > 0) {
          slot.evadeTimer -= dt;
          targetPos.x += Math.sin(slot.evadeTimer * 3.1) * 180;
          targetPos.y += 45;
        }
        slot.instructor.aimDir = v3Norm(v3Sub(targetPos, ent.flight.pos));
      }

      const instCmd = slot.instructor.update(
        ent.flight,
        spec,
        ent.damage,
        {
          roll: deadOrCrippled ? 0.35 : 0,
          pitch: 0,
          yaw: 0,
        },
        dt,
      );

      const subSteps = 2;
      const subDt = dt / subSteps;
      for (let i = 0; i < subSteps; i++) {
        const evs = stepFlightPhysics(
          ent.flight,
          spec,
          ent.damage,
          {
            roll: clamp(instCmd.roll, -1, 1),
            pitch: clamp(instCmd.pitch, -1, 1),
            yaw: clamp(instCmd.yaw, -1, 1),
            throttle: deadOrCrippled ? 0 : 0.76,
            gearDown: false,
            flapsStage: 0,
            brake: 0,
          },
          subDt,
          terrainQuery,
        );
        ent.handleDamageEvents(evs, debris);
      }

      // Damaged engine smoke
      if (ent.damage.parts.fuselage.hp < ent.damage.parts.fuselage.maxHp * 0.7 || ent.damage.engineDead) {
        slot.smokeTimer -= dt;
        if (slot.smokeTimer <= 0) {
          slot.smokeTimer = 0.08;
          onSmoke(ent.flight.pos);
        }
      }

      // Ground crash cleanup & respawn offshore
      if (deadOrCrippled && (ent.flight.isOnGround || ent.flight.pos.y <= 1.2)) {
        slot.respawnTimer = 12.0;
        ent.root.visible = false;
      }

      ent.syncVisuals();
    }
  }
}
