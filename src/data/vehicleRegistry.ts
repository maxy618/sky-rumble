import { AIRCRAFT_SPECS, AircraftSpec } from './aircraft';
import { GROUND_VEHICLE_SPECS, GroundVehicleSpec, VehicleClass, VehicleSpec } from './vehicleTypes';

export const VEHICLE_REGISTRY: Record<string, VehicleSpec> = {
  ...AIRCRAFT_SPECS,
  ...GROUND_VEHICLE_SPECS,
};

export function getVehicleSpec(id: string): VehicleSpec | undefined {
  return VEHICLE_REGISTRY[id];
}

export function listVehiclesByClass(cls: VehicleClass): VehicleSpec[] {
  return Object.values(VEHICLE_REGISTRY).filter((spec) => spec.vehicleClass === cls);
}

export function getAircraftSpec(id: string): AircraftSpec | undefined {
  return AIRCRAFT_SPECS[id];
}

export function getGroundVehicleSpec(id: string): GroundVehicleSpec | undefined {
  return GROUND_VEHICLE_SPECS[id];
}
