/**
 * Outer archipelago ring of the 28.8 km theatre (world-space metres).
 * Eight large islands surround the scaled inner continent, each carrying
 * settlements (towns, villages, harbours, farms) linked by paved roads,
 * rail loops, forests and farm fields — no empty ocean margins.
 */

export interface OuterIsland {
  readonly id: string;
  readonly cx: number;
  readonly cz: number;
  readonly rx: number;
  readonly rz: number;
  readonly peak: number;
  readonly seed: number;
}

export interface OuterSettlement {
  readonly id: string;
  readonly island: string;
  readonly name: string;
  readonly kind: 'town' | 'village' | 'harbor' | 'farm';
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly elevation: number;
}

export const OUTER_ISLANDS: readonly OuterIsland[] = [
  { id: 'nw', cx: -10300, cz: -10000, rx: 2500, rz: 2100, peak: 78, seed: 1.7 },
  { id: 'ne', cx: 10600, cz: -9900, rx: 2600, rz: 2000, peak: 72, seed: 4.3 },
  { id: 'w', cx: -11700, cz: -200, rx: 1500, rz: 3400, peak: 95, seed: 7.9 },
  { id: 'e', cx: 11600, cz: 300, rx: 1600, rz: 3400, peak: 82, seed: 2.6 },
  { id: 'sw', cx: -10400, cz: 10200, rx: 2700, rz: 2100, peak: 66, seed: 6.1 },
  { id: 'se', cx: 10600, cz: 10400, rx: 2600, rz: 2100, peak: 76, seed: 9.4 },
  { id: 'n', cx: 200, cz: -11600, rx: 4200, rz: 1500, peak: 60, seed: 3.2 },
  { id: 's', cx: -200, cz: 11600, rx: 4200, rz: 1500, peak: 58, seed: 8.5 },
];

export const OUTER_SETTLEMENTS: readonly OuterSettlement[] = [
  // NW island
  { id: 'nw_town', island: 'nw', name: 'Pinecrest', kind: 'town', x: -10600, z: -9800, radius: 330, elevation: 34 },
  { id: 'nw_village', island: 'nw', name: 'Frostmill', kind: 'village', x: -11700, z: -10500, radius: 150, elevation: 46 },
  { id: 'nw_harbor', island: 'nw', name: 'Northwatch', kind: 'harbor', x: -9300, z: -10800, radius: 170, elevation: 14 },
  { id: 'nw_farm', island: 'nw', name: 'Highfield', kind: 'farm', x: -10200, z: -8900, radius: 150, elevation: 38 },
  // NE island
  { id: 'ne_town', island: 'ne', name: 'Kestrel Bay', kind: 'town', x: 10900, z: -9600, radius: 330, elevation: 32 },
  { id: 'ne_village', island: 'ne', name: 'Granite Hollow', kind: 'village', x: 11900, z: -10400, radius: 150, elevation: 50 },
  { id: 'ne_fort', island: 'ne', name: 'Redout East', kind: 'village', x: 9600, z: -10400, radius: 155, elevation: 40 },
  { id: 'ne_harbor', island: 'ne', name: 'Osprey Quay', kind: 'harbor', x: 9300, z: -9000, radius: 165, elevation: 14 },
  // W island
  { id: 'w_town', island: 'w', name: 'Westmere', kind: 'town', x: -11700, z: 300, radius: 300, elevation: 36 },
  { id: 'w_village', island: 'w', name: 'Copperdale', kind: 'village', x: -11800, z: -1800, radius: 150, elevation: 52 },
  { id: 'w_harbor', island: 'w', name: "Gull's Rest", kind: 'harbor', x: -12500, z: 1500, radius: 160, elevation: 14 },
  // E island
  { id: 'e_town', island: 'e', name: 'Eastgate', kind: 'town', x: 11600, z: 200, radius: 310, elevation: 34 },
  { id: 'e_village', island: 'e', name: 'Sunridge', kind: 'village', x: 11200, z: 2300, radius: 150, elevation: 48 },
  { id: 'e_harbor', island: 'e', name: 'Tidewater', kind: 'harbor', x: 12850, z: 900, radius: 165, elevation: 14 },
  { id: 'e_farm', island: 'e', name: 'Windrow', kind: 'farm', x: 11400, z: -1500, radius: 150, elevation: 40 },
  // SW island
  { id: 'sw_town', island: 'sw', name: 'Willowbrook', kind: 'town', x: -10400, z: 10100, radius: 320, elevation: 32 },
  { id: 'sw_village', island: 'sw', name: 'Oakhurst', kind: 'village', x: -11600, z: 10800, radius: 150, elevation: 42 },
  { id: 'sw_farm', island: 'sw', name: 'Sunny Acres', kind: 'farm', x: -9300, z: 11000, radius: 160, elevation: 30 },
  { id: 'sw_harbor', island: 'sw', name: 'Bluewater', kind: 'harbor', x: -8700, z: 10300, radius: 160, elevation: 14 },
  // SE island
  { id: 'se_town', island: 'se', name: 'Summerfield', kind: 'town', x: 10700, z: 10400, radius: 320, elevation: 34 },
  { id: 'se_village', island: 'se', name: 'Redstone', kind: 'village', x: 11800, z: 9800, radius: 150, elevation: 50 },
  { id: 'se_harbor', island: 'se', name: 'Coral Point', kind: 'harbor', x: 12750, z: 11100, radius: 160, elevation: 14 },
  { id: 'se_farm', island: 'se', name: 'Long Furrow', kind: 'farm', x: 9400, z: 11200, radius: 160, elevation: 38 },
  // N island
  { id: 'n_town', island: 'n', name: 'Northstar', kind: 'town', x: 1300, z: -11700, radius: 280, elevation: 32 },
  { id: 'n_village', island: 'n', name: 'Driftwood', kind: 'village', x: -1200, z: -11200, radius: 150, elevation: 26 },
  { id: 'n_village2', island: 'n', name: 'Icebreak', kind: 'village', x: 3000, z: -11300, radius: 150, elevation: 30 },
  // S island
  { id: 's_town', island: 's', name: 'Southport', kind: 'town', x: -700, z: 11600, radius: 280, elevation: 30 },
  { id: 's_harbor', island: 's', name: 'Lantern Bay', kind: 'harbor', x: 1400, z: 11900, radius: 170, elevation: 14 },
  { id: 's_village', island: 's', name: 'Meadowend', kind: 'village', x: -2700, z: 11400, radius: 150, elevation: 32 },
  { id: 's_farm', island: 's', name: 'Golden Ridge', kind: 'farm', x: 2600, z: 11200, radius: 160, elevation: 34 },
];

/** Settlement lookup by island id (ordered as authored). */
export function getSettlementsForIsland(islandId: string): OuterSettlement[] {
  return OUTER_SETTLEMENTS.filter((s) => s.island === islandId);
}
