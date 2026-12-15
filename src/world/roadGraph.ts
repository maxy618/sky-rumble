import * as THREE from 'three';

/**
 * SINGLE SOURCE OF TRUTH for every road on the island.
 *
 * Before this module, three systems were authored independently and
 * disagreed with each other: the highway polylines in roadNetwork.ts, the
 * local streets in cityBuilder.ts, and the hand-written TANK_ROAD_SEGMENTS
 * in islandTerrain.ts. Highways doubled back in parallel, cut through city
 * blocks, and buildings spawned on carriageways because no placement code
 * knew where the roads actually were.
 *
 * Now everything derives from the node/edge graph below:
 *  - roadNetwork.buildRoadNetwork renders ribbons from these edges (merged
 *    into one asphalt mesh + one dirt mesh) and auto-generates junction
 *    discs at every degree>=3 node;
 *  - islandTerrain derives TANK_ROAD_SEGMENTS (terrain paint + drivable
 *    surface) from the sampled polylines;
 *  - cityBuilder keeps buildings off the carriageways via
 *    isNearRoadGraph() instead of ad-hoc avenue math;
 *  - livingProps traffic drives along these edges.
 *
 * This module imports ONLY three (for Catmull-Rom sampling) so it can sit
 * at the bottom of the dependency graph: islandTerrain -> roadGraph,
 * roadNetwork -> roadGraph, cityBuilder -> roadGraph.
 */

export type RoadKind = 'highway' | 'avenue' | 'street' | 'dirt';

export interface RoadEdge {
  readonly id: string;
  readonly kind: RoadKind;
  /** Control points [x, z]. For closed rings the loop is implicit. */
  readonly pts: ReadonlyArray<readonly [number, number]>;
  readonly width: number;
  readonly closed?: boolean;
  /** Ribbon lift above the terrain crown (per-kind defaults in roadNetwork). */
  readonly yOffset?: number;
}

export interface SampledRoad {
  readonly edge: RoadEdge;
  /** Dense polyline the ribbon is built from (same Catmull-Rom the ribbon
   *  builder uses, so distance queries match the visible road exactly). */
  readonly points: ReadonlyArray<readonly [number, number]>;
  readonly cumulative: ReadonlyArray<number>;
  readonly length: number;
}

const KIND_WIDTH: Record<RoadKind, number> = {
  highway: 18,
  avenue: 22,
  street: 11,
  dirt: 13,
};

function ringPoints(
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  segs: number,
  wobble?: (a: number) => number,
): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const w = wobble ? wobble(a) : 1;
    pts.push([cx + Math.cos(a) * rx * w, cz + Math.sin(a) * rz * w]);
  }
  return pts;
}

// ---------------------------------------------------------------------------
// The graph. Every edge terminates ON a node shared with its neighbours —
// no road ends in grass, no two ribbons run in parallel over the same
// corridor, no highway cuts diagonally through a city block.
// ---------------------------------------------------------------------------

const EDGES: RoadEdge[] = [
  // --- Downtown avenue grid (defined ONCE; highways terminate on its nodes)
  { id: 'dt_z-580', kind: 'avenue', width: 22, pts: [[-460, -580], [420, -580]] },
  // z=-340 avenue detours AROUND the Central Park lake (center -240,-340, r=48)
  // on a smooth arc at r=104 so the road is continuous W->E with zero stubs.
  { id: 'dt_z-340', kind: 'avenue', width: 22, pts: [[-460, -340], [-360, -340], [-318, -386], [-240, -444], [-162, -386], [-120, -340], [420, -340]] },
  { id: 'dt_z-110', kind: 'avenue', width: 22, pts: [[-460, -110], [420, -110]] },
  { id: 'dt_z160', kind: 'avenue', width: 22, pts: [[-460, 160], [420, 160]] },
  { id: 'dt_x-460', kind: 'avenue', width: 22, pts: [[-460, 160], [-460, -580]] },
  { id: 'dt_x-160', kind: 'avenue', width: 22, pts: [[-160, 160], [-160, -580]] },
  { id: 'dt_x140', kind: 'avenue', width: 22, pts: [[140, 160], [140, -580]] },
  { id: 'dt_x420', kind: 'avenue', width: 22, pts: [[420, 160], [420, -580]] },

  // --- Harbor city (Zone A): ring boulevard + two cross avenues + quay link.
  // The ring is the organic ellipse the buildings were placed around.
  {
    id: 'harbor_ring', kind: 'avenue', width: 17, closed: true,
    pts: ringPoints(-1050, -220, 215, 205, 18, (a) => 1 + (Math.cos(a * 2) * 28) / 215 + (Math.sin(a * 3) * 22) / 205),
  },
  { id: 'harbor_ave_ew', kind: 'avenue', width: 16, pts: [[-1310, -210], [-1120, -218], [-1050, -220], [-960, -215], [-810, -205]] },
  { id: 'harbor_ave_ns', kind: 'avenue', width: 16, pts: [[-1055, 65], [-1052, -90], [-1050, -220], [-1040, -420], [-1020, -700]] },

  // --- Northern Citadel: main ring + NEW outer ring (the tier-2 building
  // ring at r~215-250 previously had no street under it) joined by two
  // short radial connectors; the four highways are the remaining radials.
  {
    id: 'north_ring', kind: 'avenue', width: 16, closed: true,
    pts: ringPoints(-710, -1850, 165, 165, 14, (a) => 1 + (Math.cos(a * 4) * 18) / 165),
  },
  {
    id: 'north_outer_ring', kind: 'street', width: 12, closed: true,
    pts: ringPoints(-710, -1850, 252, 252, 18),
  },
  { id: 'north_link_ne', kind: 'street', width: 11, pts: [[-592, -1968], [-531, -2031]] },
  { id: 'north_link_sw', kind: 'street', width: 11, pts: [[-828, -1732], [-889, -1669]] },

  // --- Suburban quarter streets (ring + cross). Cross streets end AT the
  // ring centreline — the old 1.02*qRad overshoot left ribbon ends floating
  // in grass past the ring.
  ...([
    ['south_hamlet', -180, 1180, 195],
    ['west_harbor_sub', -1520, -260, 165],
    ['east_suburb', 740, 320, 175],
    ['north_hillside', -710, -2340, 165],
    ['west_valley_sub', -1680, 620, 160],
  ] as const).flatMap(([name, cx, cz, rad]): RoadEdge[] => [
    { id: `${name}_ring`, kind: 'street', width: 11, closed: true, pts: ringPoints(cx, cz, rad * 0.68, rad * 0.68, 14) },
    { id: `${name}_cross_ew`, kind: 'street', width: 10, pts: [[cx - rad * 0.68, cz], [cx + rad * 0.68, cz]] },
    { id: `${name}_cross_ns`, kind: 'street', width: 10, pts: [[cx, cz - rad * 0.68], [cx, cz + rad * 0.68]] },
  ]),

  // --- Village square loops (one per hamlet; houses ring them at 0.55-0.99 rad)
  ...([
    ['west_valley', -1820, 720, 130],
    ['alpine_chalets', 1020, 1780, 120],
    ['nw_village', -1250, -3100, 130],
    ['east_bay', 2750, -400, 130],
  ] as const).map(([name, cx, cz, rad]): RoadEdge => ({
    id: `${name}_loop`, kind: 'street', width: 9, closed: true,
    pts: ringPoints(cx, cz, rad * 0.45, rad * 0.45, 10),
  })),

  // --- Country highways (paved). Each terminates on a graph node.
  // Allied Alpha -> South Suburbs -> Downtown node (-160,160) on the grid.
  { id: 'hwy1_alpha_downtown', kind: 'highway', width: 18, pts: [[0, 2150], [-60, 1700], [-180, 1180], [-160, 600], [-160, 160]] },
  // Allied Motor Pool -> South Suburbs -> Downtown SW corner (-460,160).
  { id: 'hwy2_motorpool_downtown', kind: 'highway', width: 16, pts: [[-520, 1480], [-360, 1180], [-180, 1180], [-300, 500], [-460, 160]] },
  // Castle lane branches off Hwy1 at (-60,1700) — one clean junction there,
  // never a crooked Y at the runway threshold.
  { id: 'hwy13_castle', kind: 'highway', width: 15, pts: [[-60, 1700], [520, 2000], [1020, 1780], [1280, 2100], [1480, 2380]] },
  // Downtown -> Harbor: joins the grid at (-460,-110), then ONE corridor to
  // the harbor east node (-810,-205) on the E/W avenue. (The old Hwy3 south
  // spur duplicated the harbor N/S avenue in parallel — deleted.)
  { id: 'hwy3_downtown_harbor', kind: 'highway', width: 19, pts: [[140, -110], [-460, -110], [-520, -165], [-810, -205]] },
  // Harbor Causeway -> Harbor Bridge south ramp foot (deck cz-180, ramp to
  // cz-265 => road overlaps the ramp base at z=-860, never stops short).
  { id: 'hwy4_harbor_bridge_s', kind: 'highway', width: 19, pts: [[-520, -165], [-340, -490], [-240, -865]] },
  // Harbor Bridge north ramp foot -> outer ring SW node -> main ring node.
  { id: 'hwy5_bridge_north', kind: 'highway', width: 19, pts: [[-240, -1320], [-430, -1610], [-592, -1732], [-615, -1766]] },
  // Northern Quay avenue: main ring node due north -> quay warehouses.
  { id: 'hwy5b_north_quay', kind: 'highway', width: 17, pts: [[-710, -1850], [-710, -1610], [-710, -1365]] },
  // Northern City -> Enemy Depot -> Enemy Alpha.
  { id: 'hwy6_north_depot', kind: 'highway', width: 18, pts: [[-710, -1850], [-360, -1720], [55, -1620], [460, -1620]] },
  { id: 'hwy6b_depot_alpha', kind: 'highway', width: 18, pts: [[460, -1620], [220, -1980], [0, -2300]] },
  // Downtown -> Rail Bridge south ramp foot (460,-865), riding the avenue
  // grid (x=140 north, z=-580 east) — never a diagonal through tower blocks.
  { id: 'hwy7_downtown_railbridge', kind: 'highway', width: 19, pts: [[420, -580], [460, -865]] },
  // Rail Bridge north ramp foot -> Enemy Depot.
  { id: 'hwy8_railbridge_depot', kind: 'highway', width: 19, pts: [[460, -1320], [410, -1430], [460, -1620]] },
  // Harbor -> West Bay Bridge south ramp foot. Leaves the harbor ring on
  // the WEST side (x=-1150) — the old line ran parallel inside the N/S
  // avenue corridor for 600 m (doubled ribbon) — deleted.
  { id: 'hwy9_harbor_westbay_s', kind: 'highway', width: 18, pts: [[-1150, -315], [-1150, -600], [-1120, -865]] },
  // West Bay Bridge north ramp foot -> Northern outer ring west node -> main ring.
  { id: 'hwy10_westbay_north', kind: 'highway', width: 18, pts: [[-1120, -1320], [-900, -1600], [-962, -1850], [-875, -1850]] },
  // Enemy Bravo -> Eastern farms -> Enemy Depot (THE east highway; the old
  // NE farm dirt loop ran parallel to it — deleted).
  { id: 'hwy11_bravo_depot', kind: 'highway', width: 17, pts: [[2550, -1400], [1900, -1550], [1200, -1700], [460, -1620]] },
  // Allied Bravo -> West Valley Hamlet -> Harbor west node (-1310,-210).
  { id: 'hwy12_bravo_harbor', kind: 'highway', width: 17, pts: [[-2650, 1050], [-2250, 880], [-1820, 720], [-1400, 420], [-1310, -210]] },
  // Enemy Alpha -> NW Coastal Village -> Northern main ring NW node.
  { id: 'hwy14_alpha_north', kind: 'highway', width: 15, pts: [[0, -2300], [-650, -2750], [-1250, -3100], [-1080, -2820], [-1150, -2450], [-950, -2150], [-828, -1968]] },
  // West Coastal Highway: Harbor west node -> West Coast -> Hwy12 junction.
  { id: 'hwy15_coastal', kind: 'highway', width: 15, pts: [[-1310, -210], [-1750, -300], [-2550, -280], [-2650, 420], [-2650, 760], [-2400, 840], [-2250, 880]] },
  // Stadium bypass on the EAST side (x=-620): the old line passed straight
  // through the stadium bowl at (-740,240). Runs from the harbor east node
  // to the Downtown SW corner (-460,160).
  { id: 'hwy16_stadium_bypass', kind: 'highway', width: 15, pts: [[-810, -205], [-620, -60], [-620, 160], [-460, 160]] },
  // Harbor quay west link: quay deck (-1020,-686) -> stadium bypass at
  // (-620,-580) -> Downtown west avenue node (-460,-580).
  { id: 'hwy16b_quay_link', kind: 'highway', width: 16, pts: [[-1020, -686], [-890, -686], [-620, -580], [-460, -580]] },

  // --- Dirt roads (country lanes between POIs; termini dressed as roadworks)
  { id: 'dirt_crossroads_canyon_w', kind: 'dirt', width: 14, pts: [[140, -110], [560, 60], [1120, 260], [1300, 60], [1480, -180]] },
  { id: 'dirt_canyon_e_lighthouse', kind: 'dirt', width: 13, pts: [[1820, -180], [2280, -320], [2750, -400], [2880, -1100], [3180, -1720]] },
  { id: 'dirt_sw_farm_ridge', kind: 'dirt', width: 13, pts: [[-520, 1480], [-1000, 1200], [-1500, 1100], [-1900, 1300], [-2270, 1468], [-2350, 1150], [-2250, 880]] },
  // Harbor south suburbs -> SW farm valley. Starts at the harbor N/S avenue
  // south node (-1055,65), not the city centre (old line cut across the
  // ring boulevard as a stray diagonal).
  { id: 'dirt_harbor_sw_farm', kind: 'dirt', width: 13, pts: [[-1055, 65], [-960, 220], [-1100, 650], [-1500, 1100]] },
  { id: 'dirt_crossroads_alpine', kind: 'dirt', width: 12, pts: [[1120, 260], [1050, 1000], [1020, 1780]] },
  // SE farms loop: Crossroads -> eastern fields -> dam TOE powerhouse apron
  // (1650,272), not the reservoir water north of the wall.
  { id: 'dirt_se_farms_dam', kind: 'dirt', width: 12, pts: [[1120, 260], [1400, 500], [1580, 400], [1650, 272]] },
];

export function getRoadEdges(): ReadonlyArray<RoadEdge> {
  return EDGES;
}

export function getRoadEdgeWidth(edge: RoadEdge): number {
  return edge.width ?? KIND_WIDTH[edge.kind];
}

// ---------------------------------------------------------------------------
// Sampling: same Catmull-Rom the ribbon builder uses (tension 0.45 open,
// linear-ish 0 closed rings via many control points), sampled every ~6 m.
// ---------------------------------------------------------------------------

let sampledCache: SampledRoad[] | null = null;

export function getSampledRoads(): ReadonlyArray<SampledRoad> {
  if (sampledCache) return sampledCache;
  sampledCache = EDGES.map((edge) => {
    const vecPts = edge.pts.map(([x, z]) => new THREE.Vector3(x, 0, z));
    const curve = new THREE.CatmullRomCurve3(
      vecPts,
      !!edge.closed,
      'catmullrom',
      edge.closed ? 0 : 0.45,
    );
    const len = curve.getLength();
    const n = Math.max(8, Math.ceil(len / 6));
    const points: Array<[number, number]> = [];
    const cumulative: number[] = [0];
    let prev: [number, number] | null = null;
    for (let i = 0; i <= n; i++) {
      const p = curve.getPointAt(i / n);
      const pt: [number, number] = [p.x, p.z];
      if (prev) cumulative.push(cumulative[cumulative.length - 1] + Math.hypot(pt[0] - prev[0], pt[1] - prev[1]));
      points.push(pt);
      prev = pt;
    }
    return { edge, points, cumulative, length: cumulative[cumulative.length - 1] };
  });
  return sampledCache;
}

export interface BuiltRoute {
  readonly points: ReadonlyArray<readonly [number, number]>;
  readonly cumulative: ReadonlyArray<number>;
  readonly length: number;
  readonly closed: boolean;
}

/**
 * Chain sampled edges into one drivable route by matching endpoints
 * (reversing edges as needed; a straight connector is inserted if a gap
 * remains). Used by livingProps traffic so vehicles follow the exact
 * graph centrelines — never hand-authored waypoint loops that drift
 * off the carriageway.
 */
export function buildRoute(edgeIds: ReadonlyArray<string>, closed = false): BuiltRoute {
  const byId = new Map(getSampledRoads().map((r) => [r.edge.id, r]));
  const points: Array<[number, number]> = [];
  const pushPt = (pt: readonly [number, number]) => {
    const last = points[points.length - 1];
    if (!last || Math.hypot(pt[0] - last[0], pt[1] - last[1]) > 0.5) {
      points.push([pt[0], pt[1]]);
    }
  };
  for (const id of edgeIds) {
    const road = byId.get(id);
    if (!road) continue;
    const pts = road.points;
    const first = pts[0];
    const lastPt = pts[pts.length - 1];
    const curEnd = points[points.length - 1];
    let seq: ReadonlyArray<readonly [number, number]> = pts;
    if (curEnd) {
      const dFirst = Math.hypot(first[0] - curEnd[0], first[1] - curEnd[1]);
      const dLast = Math.hypot(lastPt[0] - curEnd[0], lastPt[1] - curEnd[1]);
      if (dLast < dFirst) seq = [...pts].reverse();
    }
    for (const pt of seq) pushPt(pt);
  }
  const cumulative: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    cumulative.push(cumulative[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  return { points, cumulative, length: cumulative[cumulative.length - 1], closed };
}

/** Point + heading at arc-length s along a sampled road (for traffic). */
export function pointAtDistance(
  road: SampledRoad | BuiltRoute,
  s: number,
): { x: number; z: number; dx: number; dz: number } {
  const { points, cumulative, length } = road;
  const sc = Math.max(0, Math.min(length, s));
  let lo = 0;
  let hi = cumulative.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cumulative[mid] <= sc) lo = mid;
    else hi = mid;
  }
  const segLen = Math.max(1e-6, cumulative[hi] - cumulative[lo]);
  const t = (sc - cumulative[lo]) / segLen;
  const [ax, az] = points[lo];
  const [bx, bz] = points[hi];
  const dx = bx - ax;
  const dz = bz - az;
  const dl = Math.hypot(dx, dz) || 1;
  return { x: ax + dx * t, z: az + dz * t, dx: dx / dl, dz: dz / dl };
}

// ---------------------------------------------------------------------------
// Junction nodes: endpoints shared by >= 2 edges (plus exact ring touches).
// roadNetwork drops an asphalt disc at each so forks never show a grass
// wedge notch at the apex.
// ---------------------------------------------------------------------------

export interface JunctionNode {
  readonly x: number;
  readonly z: number;
  readonly degree: number;
  readonly radius: number;
}

let junctionCache: JunctionNode[] | null = null;

export function getJunctionNodes(): ReadonlyArray<JunctionNode> {
  if (junctionCache) return junctionCache;
  const byKey = new Map<string, { x: number; z: number; degree: number; maxHalf: number }>();
  const touch = (x: number, z: number, half: number) => {
    const key = `${Math.round(x)},${Math.round(z)}`;
    const cur = byKey.get(key);
    if (cur) {
      cur.degree += 1;
      cur.maxHalf = Math.max(cur.maxHalf, half);
    } else {
      byKey.set(key, { x, z, degree: 1, maxHalf: half });
    }
  };
  for (const edge of EDGES) {
    const half = getRoadEdgeWidth(edge) * 0.5;
    const first = edge.pts[0];
    touch(first[0], first[1], half);
    if (!edge.closed) {
      const last = edge.pts[edge.pts.length - 1];
      touch(last[0], last[1], half);
    }
  }
  junctionCache = [...byKey.values()]
    .filter((n) => n.degree >= 3)
    .map((n) => ({ x: n.x, z: n.z, degree: n.degree, radius: n.maxHalf + 4.5 }));
  return junctionCache;
}

// ---------------------------------------------------------------------------
// Distance queries (building avoidance, tree clearing). Spatial hash over
// sampled segments, cell 32 m, searched within the caller's clearance.
// ---------------------------------------------------------------------------

interface RoadSeg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfWidth: number;
}

let segGrid: Map<string, RoadSeg[]> | null = null;
let allSegs: RoadSeg[] | null = null;
const CELL = 32;

function buildSegGrid(): void {
  segGrid = new Map();
  allSegs = [];
  const put = (seg: RoadSeg) => {
    allSegs!.push(seg);
    const minCx = Math.floor(Math.min(seg.ax, seg.bx) / CELL);
    const maxCx = Math.floor(Math.max(seg.ax, seg.bx) / CELL);
    const minCz = Math.floor(Math.min(seg.az, seg.bz) / CELL);
    const maxCz = Math.floor(Math.max(seg.az, seg.bz) / CELL);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const key = `${cx},${cz}`;
        let arr = segGrid!.get(key);
        if (!arr) {
          arr = [];
          segGrid!.set(key, arr);
        }
        arr.push(seg);
      }
    }
  };
  for (const road of getSampledRoads()) {
    const half = getRoadEdgeWidth(road.edge) * 0.5;
    const pts = road.points;
    for (let i = 0; i < pts.length - 1; i++) {
      put({ ax: pts[i][0], az: pts[i][1], bx: pts[i + 1][0], bz: pts[i + 1][1], halfWidth: half });
    }
  }
}

function distToSeg(px: number, pz: number, s: RoadSeg): number {
  const dx = s.bx - s.ax;
  const dz = s.bz - s.az;
  const lenSq = dx * dx + dz * dz;
  let t = lenSq > 0 ? ((px - s.ax) * dx + (pz - s.az) * dz) / lenSq : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = s.ax + dx * t;
  const cz = s.az + dz * t;
  return Math.hypot(px - cx, pz - cz);
}

/**
 * True when (x,z) lies within `clearance` metres of any road centreline
 * (or within halfWidth + clearance of the carriageway edge when
 * `fromEdge` is true). City placement uses fromEdge so houses sit behind
 * the kerb, not just off the centreline.
 */
export function isNearRoadGraph(x: number, z: number, clearance = 0, fromEdge = false): boolean {
  if (!segGrid) buildSegGrid();
  const reach = clearance + 40;
  const minCx = Math.floor((x - reach) / CELL);
  const maxCx = Math.floor((x + reach) / CELL);
  const minCz = Math.floor((z - reach) / CELL);
  const maxCz = Math.floor((z + reach) / CELL);
  const seen = new Set<RoadSeg>();
  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cz = minCz; cz <= maxCz; cz++) {
      const arr = segGrid!.get(`${cx},${cz}`);
      if (!arr) continue;
      for (const seg of arr) {
        if (seen.has(seg)) continue;
        seen.add(seg);
        const d = distToSeg(x, z, seg);
        if (fromEdge ? d < seg.halfWidth + clearance : d < clearance) return true;
      }
    }
  }
  return false;
}

/** Minimum distance from (x,z) to any road centreline (for audits/tests). */
export function distanceToRoadGraph(x: number, z: number): number {
  if (!segGrid) buildSegGrid();
  let best = Infinity;
  const reach = 220;
  const minCx = Math.floor((x - reach) / CELL);
  const maxCx = Math.floor((x + reach) / CELL);
  const minCz = Math.floor((z - reach) / CELL);
  const maxCz = Math.floor((z + reach) / CELL);
  const seen = new Set<RoadSeg>();
  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cz = minCz; cz <= maxCz; cz++) {
      const arr = segGrid!.get(`${cx},${cz}`);
      if (!arr) continue;
      for (const seg of arr) {
        if (seen.has(seg)) continue;
        seen.add(seg);
        const d = distToSeg(x, z, seg);
        if (d < best) best = d;
      }
    }
  }
  return best;
}
