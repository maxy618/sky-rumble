import * as THREE from 'three';
import { VehicleClass, VehicleSpec, VehicleTeam } from '../data/vehicleTypes';
import { GunRuntime } from '../physics/ballistics';
import { DamageEvent } from '../physics/damage';
import { DebrisSystem } from '../physics/debris';
import { Quat, Vec3 } from '../physics/math';

/**
 * Shared abstract base class for all combat entities in Sky Rumble (Aircraft, Ground Vehicles, Naval).
 * Centralizes identity, team ownership, Three.js scene root, gun mounts, and spatial/LOD lifecycle.
 */
export abstract class BaseVehicleEntity<TSpec extends VehicleSpec = VehicleSpec> {
  public readonly id: string;
  public readonly spec: TSpec;
  public readonly team: VehicleTeam;
  public readonly root: THREE.Group;
  public guns: GunRuntime[] = [];

  constructor(id: string, spec: TSpec, team: VehicleTeam) {
    this.id = id;
    this.spec = spec;
    this.team = team;
    this.root = new THREE.Group();
    this.root.name = `vehicle_${id}`;
  }

  public getVehicleClass(): VehicleClass {
    return this.spec.vehicleClass;
  }

  public abstract getWorldPosition(): Vec3;
  public abstract getWorldVelocity(): Vec3;
  public abstract getWorldQuaternion(): Quat;
  public abstract isDestroyed(): boolean;
  public abstract syncVisuals(interpAlpha?: number): void;
  public abstract updateLodAndCulling(distM: number, showHighlight: boolean): void;
  public abstract handleDamageEvents(events: DamageEvent[], debris: DebrisSystem): void;
  public abstract repairAndReload(): void;
}
