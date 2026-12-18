import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { AIRCRAFT_SPECS } from '../data/aircraft';
import { createFlightState } from '../physics/aerodynamics';
import { createDamageState } from '../physics/damage';
import { WarThunderInstructor } from '../physics/instructor';
import { qFromYawPitchRoll } from '../physics/math';
import { CameraRig } from '../render/cameraRig';

describe('Camera Horizon Recovery, Free-Look (C) & Hood View', () => {
  it('unconditionally restores level horizon after a vertical climb + 90-deg rolled / inverted dive', () => {
    const spec = AIRCRAFT_SPECS.i16_type10;
    const damage = createDamageState(spec);
    const inst = new WarThunderInstructor({ x: 0, y: 0.1, z: -1 });
    // Force instructor aimUp completely inverted / sideways (as happens after vertical stall + dive)
    inst.aimDir = { x: 0, y: -0.45, z: -0.89 };
    inst.aimUp = { x: 0.92, y: -0.39, z: 0 };

    const rig = new CameraRig();
    const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.4, 18000);
    const flight = createFlightState('player', { x: 0, y: 500, z: 0 }, 0, 95, false);
    flight.quat = qFromYawPitchRoll(0, -0.46, 1.85);
    rig.resetToFlight(flight);

    const dt = 1 / 60;
    for (let i = 0; i < 90; i++) {
      inst.update(flight, spec, damage, { roll: 0, pitch: 0, yaw: 0 }, dt);
      rig.updateFlight(
        camera,
        flight,
        inst.aimDir,
        inst.aimUp,
        false,
        0,
        0,
        false,
        1,
        dt,
      );
    }

    expect(inst.aimUp.y).toBeGreaterThan(0.82);
    expect(camera.up.y).toBeGreaterThan(0.88);
  });

  it('activates free-look (C) with zero camera snap and pans view RIGHT on positive horizontal delta', () => {
    const rig = new CameraRig();
    const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.4, 18000);
    const flight = createFlightState('player', { x: 0, y: 300, z: 0 }, 0, 90, false);
    // Banked 60 deg right when C is pressed
    flight.quat = qFromYawPitchRoll(0, 0.1, -1.05);
    rig.resetToFlight(flight);

    const aimDir = { x: 0, y: 0, z: -1 };
    const aimUp = { x: 0, y: 1, z: 0 };
    const dt = 1 / 60;
    rig.updateFlight(camera, flight, aimDir, aimUp, false, 0, 0, false, 1, dt);
    const posBefore = camera.position.clone();

    // Press C with zero mouse movement: camera must not snap sideways!
    rig.updateFlight(camera, flight, aimDir, aimUp, true, 0, 0, false, 1, dt);
    const posOnStart = camera.position.clone();
    expect(posOnStart.distanceTo(posBefore)).toBeLessThan(0.95);

    // Move mouse RIGHT (+yawDelta): view direction (planePos - camPos) turns toward +X (right!)
    for (let i = 0; i < 15; i++) {
      rig.updateFlight(camera, flight, aimDir, aimUp, true, 0.03, 0, false, 1, dt);
    }
    const viewDir = new THREE.Vector3(flight.pos.x, flight.pos.y + 0.65, flight.pos.z).sub(camera.position).normalize();
    expect(viewDir.x).toBeGreaterThan(0.25);
  });

  it('keeps the aircraft nose reticle aligned while the mouse aim marker moves independently', () => {
    const rig = new CameraRig();
    const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.4, 18000);
    const flight = createFlightState('player', { x: 0, y: 450, z: 0 }, 0, 95, false);
    flight.quat = qFromYawPitchRoll(0, 0.03, 0);
    rig.resetToFlight(flight);

    const aimAngle = 38 * Math.PI / 180;
    const aimDir = { x: Math.sin(aimAngle), y: 0.02, z: -Math.cos(aimAngle) };
    const aimUp = { x: 0, y: 1, z: 0 };
    for (let i = 0; i < 180; i++) {
      rig.updateFlight(camera, flight, aimDir, aimUp, false, 0, 0, false, 1, 1 / 60);
    }

    camera.updateMatrixWorld(true);
    const planeForward = new THREE.Vector3(0, 0, -1).applyQuaternion(
      new THREE.Quaternion(flight.quat.x, flight.quat.y, flight.quat.z, flight.quat.w),
    ).normalize();
    const cameraForward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    expect(cameraForward.dot(planeForward)).toBeGreaterThan(0.995);

    const noseAimPoint = new THREE.Vector3(flight.pos.x, flight.pos.y, flight.pos.z)
      .addScaledVector(planeForward, 800)
      .project(camera);
    expect(Math.abs(noseAimPoint.x)).toBeLessThan(0.015);
    expect(Math.abs(noseAimPoint.y)).toBeLessThan(0.015);
  });

  it('tracks left/right aim smoothly in first-person hood view so turning stays visible', () => {
    const rig = new CameraRig();
    rig.mode = 'hood';
    const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.4, 18000);
    const flight = createFlightState('player', { x: 0, y: 350, z: 0 }, 0, 95, false);
    rig.resetToFlight(flight);

    const aimRight = { x: 0.72, y: 0.08, z: -0.69 };
    const aimUp = { x: 0, y: 1, z: 0 };
    const dt = 1 / 60;
    for (let i = 0; i < 30; i++) {
      rig.updateFlight(camera, flight, aimRight, aimUp, false, 0, 0, false, 1, dt);
    }

    const camLook = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    expect(camLook.x).toBeGreaterThan(0.45);
    expect(camera.near).toBeLessThan(0.15);

    // Chase camera sits +8% further behind (~12.1 m + height offset)
    rig.mode = 'chase';
    rig.resetToFlight(flight);
    rig.updateFlight(camera, flight, { x: 0, y: 0, z: -1 }, aimUp, false, 0, 0, false, 1, dt);
    const chaseDist = camera.position.distanceTo(new THREE.Vector3(flight.pos.x, flight.pos.y, flight.pos.z));
    expect(chaseDist).toBeGreaterThan(12.0);
    expect(camera.near).toBeGreaterThan(0.35);
  });
});
