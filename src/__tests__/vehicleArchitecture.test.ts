import { describe, expect, it } from 'vitest';
import { getAircraftSpec, getGroundVehicleSpec, getVehicleSpec, listVehiclesByClass } from '../data/vehicleRegistry';
import { DEFAULT_MISSION_ID, getMissionSpec, listMissions } from '../data/missions';
import {
  GroundVehicleEntity,
  createGroundVehicleState,
  stepGroundVehiclePhysics,
} from '../entities/groundVehicleEntity';
import {
  AIRFIELDS,
  GROUND_CAPTURE_ZONES,
  GROUND_SPAWN_BASES,
  WORLD_LANDMARKS,
  queryDrivableSurfaceHeight,
} from '../world/islandTerrain';

describe('Extensible Vehicle Architecture & Combined-Arms Drivable Map', () => {
  it('registers aircraft and ground vehicle specs cleanly under unified registry', () => {
    const i16 = getAircraftSpec('i16_type10');
    const bt5 = getGroundVehicleSpec('bt5');
    expect(i16?.vehicleClass).toBe('aircraft');
    expect(bt5?.vehicleClass).toBe('ground');
    expect(getVehicleSpec('i16_type10')?.id).toBe('i16_type10');
    expect(listVehiclesByClass('aircraft').length).toBeGreaterThanOrEqual(1);
    expect(listVehiclesByClass('ground').length).toBeGreaterThanOrEqual(1);
  });

  it('drives a GroundVehicleEntity cleanly over capture zones, highways, and Strait bridge without falling into ocean', () => {
    const bt5 = getGroundVehicleSpec('bt5')!;
    const blueBase = GROUND_SPAWN_BASES.blue;
    const sampleBase = queryDrivableSurfaceHeight(blueBase.x, blueBase.z);
    expect(sampleBase.drivable).toBe(true);
    expect(Math.abs(sampleBase.height - blueBase.elevationM)).toBeLessThan(1.5);

    for (const cz of GROUND_CAPTURE_ZONES) {
      const s = queryDrivableSurfaceHeight(cz.x, cz.z);
      expect(s.drivable).toBe(true);
      expect(s.height).toBeCloseTo(cz.elevationM, 0);
    }

    // Drive North across the 28.8 km Harbour Arch Bridge (-480, -2160)
    const entity = new GroundVehicleEntity('test_tank', bt5, { x: -480, y: 22, z: -1660 }, 0, 'blue');
    expect(entity.getVehicleClass()).toBe('ground');
    const state = createGroundVehicleState('bt5_test', bt5, { x: -480, y: 22, z: -1660 }, 0);

    for (let i = 0; i < 60 * 90; i++) {
      stepGroundVehiclePhysics(
        state,
        bt5,
        { throttle: 1, steer: 0, turretAimYawRad: 0.4, gunElevationRad: 0.1, brake: 0 },
        1 / 60,
        queryDrivableSurfaceHeight,
      );
      if (state.pos.z <= -2520) break;
    }

    // Crossed entire Northern Strait bridge safely above water and stabilized turret
    expect(state.pos.z).toBeLessThan(-2500);
    expect(state.pos.y).toBeGreaterThan(10.0);
    expect(state.turretYawRelRad).toBeCloseTo(0.4, 1);
  });

  it('exposes mission registry and canonical WORLD_LANDMARKS with valid spawn airfields', () => {
    const defMission = getMissionSpec(DEFAULT_MISSION_ID);
    expect(defMission).toBeDefined();
    expect(defMission!.winScore).toBe(20);
    expect(listMissions().length).toBeGreaterThanOrEqual(2);
    expect(AIRFIELDS.some((af) => af.id === defMission!.playerAirfieldId)).toBe(true);
    expect(WORLD_LANDMARKS.grandSpire.x).toBe(-120);
    expect(WORLD_LANDMARKS.lighthouse.x).toBe(6360);
  });
});
