import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { AIRCRAFT_SPECS } from '../data/aircraft';
import { LIVERIES } from '../data/liveries';
import { AircraftEntity } from '../entities/aircraftEntity';
import { AiFleetManager, MATCH_SCORE_LIMIT } from '../entities/aiPilot';

function makeDummyTemplate(): THREE.Group {
  const g = new THREE.Group();
  const names = [
    'fuselage',
    'propeller',
    'prop_blur',
    'wing_l',
    'wing_r',
    'aileron_l',
    'aileron_r',
    'flap_l',
    'flap_r',
    'tail_h_l',
    'tail_h_r',
    'elevator_l',
    'elevator_r',
    'tail_v',
    'rudder',
    'gear_l',
    'gear_r',
  ];
  const mat = new THREE.MeshStandardMaterial({ color: 0x3f6e33 });
  for (const name of names) {
    const part = new THREE.Group();
    part.name = name;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), mat);
    mesh.name = `${name}_mesh`;
    part.add(mesh);
    g.add(part);
  }
  return g;
}

describe('Match to 2000 Points Victory/Defeat Loop', () => {
  it('awards points to opposing team up to MATCH_SCORE_LIMIT and resets cleanly', () => {
    expect(MATCH_SCORE_LIMIT).toBe(2000);
    const scene = new THREE.Scene();
    const tpl = makeDummyTemplate();
    const fleet = new AiFleetManager(scene, [
      { spec: AIRCRAFT_SPECS.i16_type10, template: tpl, livery: LIVERIES.ussr_classic },
    ]);
    const player = new AircraftEntity(
      'player',
      AIRCRAFT_SPECS.i16_type10,
      LIVERIES.ussr_classic,
      tpl,
      { x: 0, y: 12, z: 2300 },
      0,
      0,
      true,
      true,
      false,
      'blue',
    );

    expect(fleet.getTeamCounts(player).blueScore).toBe(0);
    expect(fleet.getTeamCounts(player).redScore).toBe(0);
    expect(fleet.matchWinner).toBeNull();

    for (let i = 0; i < 20; i++) {
      fleet.notifyKill('red');
    }
    const afterWin = fleet.getTeamCounts(player);
    expect(afterWin.blueScore).toBe(2000);
    expect(afterWin.matchWinner).toBe('blue');

    // Further kills after match ends do not overshoot 20 or overwrite winner
    fleet.notifyKill('blue');
    expect(fleet.redScore).toBe(0);
    expect(fleet.matchWinner).toBe('blue');

    fleet.resetMatch();
    const afterReset = fleet.getTeamCounts(player);
    expect(afterReset.blueScore).toBe(0);
    expect(afterReset.redScore).toBe(0);
    expect(afterReset.matchWinner).toBeNull();
  });
});
