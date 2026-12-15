import * as THREE from 'three';
import { createToyMaterial } from '../render/toonPbrMaterial';
import {
  buildToyHouse,
  createGableRoofGeometry,
  getBuildingEmissiveTex,
  getRoofShingleTex,
  getSkyscraperArtDecoTex,
  getSkyscraperGlassTex,
  getStoneWallTex,
  getUrbanFacadeTex,
} from './architecture';
import { ColliderWorld } from './colliderWorld';
import {
  AIRFIELDS,
  GROUND_CAPTURE_ZONES,
  GROUND_SPAWN_BASES,
  WORLD_LANDMARKS,
  getVisualTerrainHeight,
} from './islandTerrain';
import { getUrbanPlazaTex, isNearRailway } from './roadNetwork';
import { isNearRoadGraph } from './roadGraph';

export interface CityBuildResult {
  streetLampPositions: Array<{ x: number; y: number; z: number }>;
  cityGlowCenters: Array<{ x: number; y: number; z: number; radius: number }>;
  extraSmokeStacks: Array<{ x: number; y: number; z: number }>;
  /** Night-window emissive materials (intensity driven by nightFactor in town runtime) */
  skylineEmissiveMats: THREE.MeshStandardMaterial[];
}

const WALL_PALETTE = [0xf7ede0, 0xf6c9b8, 0xcde4f2, 0xd9f0c8, 0xf6df9b, 0xe8d5f2, 0xf2d9c2, 0xd8dfe6];
const ROOF_PALETTE = [0xd9483b, 0x2b7de9, 0xe08d28, 0x35966a, 0x455a6e, 0xa84638];

function hash1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Adds a chunky stylized multi-story Art-Deco / Modernist mid-rise building
 * with stone base plinth, stepped upper crown, window stripes & rooftop mechanical penthouses.
 */
function buildMidriseBuilding(
  w: number,
  h: number,
  d: number,
  wallHex: number,
  trimHex: number,
  winMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const baseMat = createToyMaterial({ color: 0x7e838a, roughness: 0.84 });
  const wallMat = createToyMaterial({ color: wallHex, roughness: 0.62 });
  const trimMat = createToyMaterial({ color: trimHex, roughness: 0.52 });
  const roofCapMat = createToyMaterial({ color: 0x545d68, roughness: 0.72 });

  // Grounding stone skirt (-3.5m underground so slopes never float!)
  const skirt = new THREE.Mesh(new THREE.BoxGeometry(w + 1.0, 5.2, d + 1.0), baseMat);
  skirt.position.y = -1.2;
  skirt.receiveShadow = true;
  g.add(skirt);

  const lowerH = h * 0.68;
  const lower = new THREE.Mesh(new THREE.BoxGeometry(w, lowerH, d), wallMat);
  lower.position.y = lowerH * 0.5;
  lower.castShadow = true;
  lower.receiveShadow = true;
  g.add(lower);

  const crownH = h * 0.32;
  const crownW = w * 0.78;
  const crownD = d * 0.78;
  const crown = new THREE.Mesh(new THREE.BoxGeometry(crownW, crownH, crownD), wallMat);
  crown.position.y = lowerH + crownH * 0.5;
  crown.castShadow = true;
  crown.receiveShadow = true;
  g.add(crown);

  const ledge = new THREE.Mesh(new THREE.BoxGeometry(w + 0.7, 0.9, d + 0.7), trimMat);
  ledge.position.y = lowerH;
  g.add(ledge);

  const topCap = new THREE.Mesh(new THREE.BoxGeometry(crownW + 0.6, 0.8, crownD + 0.6), trimMat);
  topCap.position.y = h;
  g.add(topCap);

  // Rooftop mechanical penthouse + water tank
  const mech = new THREE.Mesh(new THREE.BoxGeometry(crownW * 0.42, 2.8, crownD * 0.42), roofCapMat);
  mech.position.set(-crownW * 0.14, h + 1.4, 0);
  mech.castShadow = true;
  g.add(mech);

  // Horizontal window ribbon bands on lower and upper tiers (1 merged draw call via winMat!)
  const floors = Math.max(2, Math.floor(h / 5.5));
  for (let f = 0; f < floors; f++) {
    const fy = 3.2 + f * 5.0;
    const isUpper = fy > lowerH;
    if (fy > h - 1.8) continue;
    const bw = isUpper ? crownW : w;
    const bd = isUpper ? crownD : d;
    const band = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.3, 1.8, bd + 0.3), winMat);
    band.position.y = fy;
    g.add(band);
  }

  return g;
}

/**
 * Adds a chunky stylized European Courtyard Apartment block (L-shape or U-shape)
 * framing lush inner greenery & paved courtyard pads.
 */
function buildCourtyardBlock(
  w: number,
  h: number,
  wingD: number,
  wallHex: number,
  roofHex: number,
  winMat: THREE.Material,
  uShape: boolean,
): THREE.Group {
  const g = new THREE.Group();
  const wingLen = w * 0.85;
  const sideWing = buildToyHouse(wingD, h, wingLen, wallHex, roofHex, winMat, false, true);
  sideWing.position.set(-w * 0.36, 0, 0);
  g.add(sideWing);

  const frontWing = buildToyHouse(w, h, wingD, wallHex, roofHex, winMat, true, false);
  frontWing.position.set(0, 0, -wingLen * 0.38);
  g.add(frontWing);

  if (uShape) {
    const eastWing = buildToyHouse(wingD, h, wingLen, wallHex, roofHex, winMat, false, true);
    eastWing.position.set(w * 0.36, 0, 0);
    g.add(eastWing);
  }
  return g;
}

function addLampPost(
  rawGroup: THREE.Group,
  x: number,
  y: number,
  z: number,
  poleMat: THREE.Material,
  winMat: THREE.Material,
  streetLampPositions: Array<{ x: number; y: number; z: number }>,
  recordGlowCone: boolean,
): void {
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.32, 6.2, 5), poleMat);
  post.position.set(x, y + 3.0, z);
  rawGroup.add(post);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.62, 6, 5), winMat);
  head.position.set(x, y + 6.3, z);
  rawGroup.add(head);

  if (recordGlowCone) {
    streetLampPositions.push({ x, y: y + 6.2, z });
  }
}

/**
 * Replaces isolated square house stamps with layered, organic, multi-district toy cities
 * (Western Coastal Harbor Metropolis, Enriched Industrial Metropolis, Northern Garrison Citadel,
 * plus 3 cozy roadside hamlets) connected seamlessly to the 3D road network.
 */
export function buildOrganicCities(
  rawGroup: THREE.Group,
  winMat: THREE.Material,
  colliders: ColliderWorld,
): CityBuildResult {
  const streetLampPositions: Array<{ x: number; y: number; z: number }> = [];
  const cityGlowCenters: Array<{ x: number; y: number; z: number; radius: number }> = [
    { x: -1050, y: 16, z: -240, radius: 460 }, // Harbor Metropolis
    { x: -40, y: 16, z: -160, radius: 620 }, // Downtown skyline core
    { x: 165, y: 16, z: -95, radius: 420 }, // Industrial district
    { x: -710, y: 16, z: -1835, radius: 340 }, // Northern Citadel
    { x: 0, y: 12, z: 2850, radius: 380 }, // Allied Alpha
    { x: -2650, y: 14, z: 1625, radius: 320 }, // Allied Bravo
    { x: 0, y: 12, z: -2975, radius: 360 }, // Enemy Alpha
    { x: 2550, y: 14, z: -1975, radius: 320 }, // Enemy Bravo
  ];
  const skylineEmissiveMats: THREE.MeshStandardMaterial[] = [];
  const extraSmokeStacks: Array<{ x: number; y: number; z: number }> = [];

  const plazaTexMat = createToyMaterial({
    color: 0xffffff,
    roughness: 0.85,
    rimStrength: 0.05,
    map: getUrbanPlazaTex(),
  });
  // Polygon offset ON: every plaza pad/disc/slab sits a few cm above the
  // flattened terrain bench; without it the depth buffer z-fights the
  // terrain at grazing angles (visible flicker across the whole city).
  plazaTexMat.polygonOffset = true;
  plazaTexMat.polygonOffsetFactor = -2;
  plazaTexMat.polygonOffsetUnits = -3;

  // (Road ribbons are rendered by roadNetwork from the road graph.)

  const stoneMat = createToyMaterial({ color: 0xd9d1c2, roughness: 0.82, map: getStoneWallTex() });
  const darkStoneMat = createToyMaterial({ color: 0x7e7971, roughness: 0.88 });
  const roofTileMat = createToyMaterial({ color: 0xd9483b, roughness: 0.52, map: getRoofShingleTex() });
  const copperDomeMat = createToyMaterial({ color: 0x4ca896, roughness: 0.36, metalness: 0.22 });
  const brassMat = createToyMaterial({ color: 0xf4c44e, roughness: 0.35, metalness: 0.28 });
  const poleMat = createToyMaterial({ color: 0x3b444f, roughness: 0.65 });
  const turfMat = createToyMaterial({ color: 0x389c46, roughness: 0.78 });
  const chalkMat = createToyMaterial({ color: 0xf4f6f8, roughness: 0.8 });
  const parkWaterMat = createToyMaterial({ color: 0x37c3e3, roughness: 0.2 });
  const steelMat = createToyMaterial({ color: 0x5c6876, roughness: 0.52 });
  const concreteMat = createToyMaterial({ color: 0xc2c6cc, roughness: 0.76 });
  const glassRoofMat = createToyMaterial({ color: 0x8cc9e8, roughness: 0.28 });

  const treeTrunkMat = createToyMaterial({ color: 0x734a2d, roughness: 0.82 });
  const treeCrownPalette = [0x3ca34a, 0x52bd4a, 0x2f8743, 0x6ac447].map((hex) =>
    createToyMaterial({ color: hex, roughness: 0.68 }),
  );
  const addGardenTree = (tx: number, tz: number, sc = 1.0, seed = 1) => {
    const ty = getVisualTerrainHeight(tx, tz);
    if (ty < 3.5) return;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.65 * sc, 0.95 * sc, 3.8 * sc, 5, 1, true), treeTrunkMat);
    trunk.position.set(tx, ty + 1.8 * sc, tz);
    rawGroup.add(trunk);
    const crown = new THREE.Mesh(
      new THREE.IcosahedronGeometry(3.2 * sc, 0),
      treeCrownPalette[Math.abs(Math.floor(seed)) % treeCrownPalette.length],
    );
    crown.position.set(tx, ty + 5.1 * sc, tz);
    crown.rotation.y = seed * 0.7;
    rawGroup.add(crown);
  };

  const isBlockedForInfill = (x: number, z: number, excludeInnerCities: boolean): boolean => {
    // 1. Keep all 4 airfields (runways + aprons + 90m safety buffer) completely clear
    for (const af of AIRFIELDS) {
      if (x >= af.cx - 118 && x <= af.cx + 118 && z >= af.minZ - 90 && z <= af.maxZ + 90) return true;
      if (x >= af.apronMinX - 90 && x <= af.apronMaxX + 90 && z >= af.apronMinZ - 90 && z <= af.apronMaxZ + 90) {
        return true;
      }
    }
    // 2. Keep every graph road (highways, avenues, streets, dirt lanes)
    //    and the railway right-of-way free of buildings. The graph is the
    //    single source of truth — no ad-hoc avenue math, no drift between
    //    the road ribbons and where houses may spawn.
    if (isNearRoadGraph(x, z, 15, true)) return true;
    if (isNearRailway(x, z, 52)) return true;
    // 3. Industrial city, refinery & freight yard footprints
    if (x > -120 && x < 425 && z > -345 && z < 110) return true;
    if (Math.hypot(x - WORLD_LANDMARKS.refinery.x, z - WORLD_LANDMARKS.refinery.z) < 165) return true;
    if (x > 510 && x < 710 && z > -320 && z < -130) return true;
    // 4. Capture zones, ground spawns, strait bridges, canyon & hydro dam
    for (const cz of GROUND_CAPTURE_ZONES) {
      if (Math.hypot(x - cz.x, z - cz.z) < 95) return true;
    }
    for (const sb of [GROUND_SPAWN_BASES.blue, GROUND_SPAWN_BASES.red]) {
      if (Math.hypot(x - sb.x, z - sb.z) < 110) return true;
    }
    if (Math.abs(z + 1080) < 210) return true;
    if (x > 1420 && x < 1880 && z > -420 && z < 820) return true;
    if (excludeInnerCities) {
      if (Math.hypot(x - WORLD_LANDMARKS.harbor.x, z - WORLD_LANDMARKS.harbor.z) < 405) return true;
      if (Math.hypot(x - WORLD_LANDMARKS.northern.x, z - WORLD_LANDMARKS.northern.z) < 315) return true;
      if (
        Math.hypot(x + 920, z + 260) < 95 ||
        Math.hypot(x + 740, z - 240) < 95 ||
        Math.hypot(x + 580, z + 45) < 95
      ) {
        return true;
      }
      if (
        Math.hypot(x - WORLD_LANDMARKS.southHamlet.x, z - WORLD_LANDMARKS.southHamlet.z) < 130 ||
        Math.hypot(x - WORLD_LANDMARKS.westValley.x, z - WORLD_LANDMARKS.westValley.z) < 145 ||
        Math.hypot(x - WORLD_LANDMARKS.nwVillage.x, z - WORLD_LANDMARKS.nwVillage.z) < 145 ||
        Math.hypot(x - WORLD_LANDMARKS.eastBayVillage.x, z - WORLD_LANDMARKS.eastBayVillage.z) < 145 ||
        Math.hypot(x - WORLD_LANDMARKS.alpineChalets.x, z - WORLD_LANDMARKS.alpineChalets.z) < 145 ||
        Math.hypot(x - WORLD_LANDMARKS.crossroads.x, z - WORLD_LANDMARKS.crossroads.z) < 145
      ) {
        return true;
      }
    }
    return false;
  };

  // =========================================================================
  // 1. WESTERN COASTAL HARBOR METROPOLIS (Zone A: -1050, -220)
  // =========================================================================
  const wCx = -1050;
  const wCz = -220;
  const wBaseY = getVisualTerrainHeight(wCx, wCz);

  // Harbor ring boulevard + cross avenues are graph edges rendered by
  // roadNetwork (harbor_ring / harbor_ave_ew / harbor_ave_ns) — the single
  // source of truth. Buildings below keep clear of them via isNearRoadGraph.

  // Circular Cobble Plaza Roundabout at Zone A center (sits strictly below road ribbons)
  const plazaDisc = new THREE.Mesh(new THREE.CylinderGeometry(72, 74, 0.45, 24), plazaTexMat);
  plazaDisc.position.set(wCx, wBaseY - 0.04, wCz);
  plazaDisc.receiveShadow = true;
  rawGroup.add(plazaDisc);

  // Ring Boulevard Streetlamps (warm amber urban glow at night!) — placed
  // on the graph ring ellipse (same wobble formula as roadGraph harbor_ring).
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    const rxL = 215 + Math.cos(a * 2) * 28;
    const rzL = 205 + Math.sin(a * 3) * 22;
    const lx = wCx + Math.cos(a) * rxL;
    const lz = wCz + Math.sin(a) * rzL;
    const outDirX = (lx - wCx) / 220;
    const outDirZ = (lz - wCz) / 210;
    const px = lx + outDirX * 11;
    const pz = lz + outDirZ * 11;
    const py = getVisualTerrainHeight(px, pz);
    if (py > 4.0) {
      addLampPost(rawGroup, px, py, pz, poleMat, winMat, streetLampPositions, i % 2 === 0);
    }
  }
  for (let p = 0; p < 8; p++) {
    const a = (p / 8) * Math.PI * 2;
    const px = wCx + Math.cos(a) * 60;
    const pz = wCz + Math.sin(a) * 60;
    addLampPost(rawGroup, px, getVisualTerrainHeight(px, pz), pz, poleMat, winMat, streetLampPositions, p % 2 === 0);
  }

  // Iconic Landmark A1: Grand Coastal Cathedral (-1205, -275) — twin spires + stone nave
  {
    const cx = -1205;
    const cz = -275;
    const cy = getVisualTerrainHeight(cx, cz);
    const cath = new THREE.Group();
    cath.position.set(cx, cy, cz);
    cath.rotation.y = 0.28;

    const plinth = new THREE.Mesh(new THREE.BoxGeometry(36, 4.5, 58), darkStoneMat);
    plinth.position.y = -1.2;
    cath.add(plinth);
    const nave = new THREE.Mesh(new THREE.BoxGeometry(24, 21, 48), stoneMat);
    nave.position.y = 10.5;
    nave.castShadow = true;
    nave.receiveShadow = true;
    cath.add(nave);
    const naveRoof = new THREE.Mesh(createGableRoofGeometry(24, 48, 9.5, 1.0), roofTileMat);
    naveRoof.position.y = 20.9;
    naveRoof.castShadow = true;
    cath.add(naveRoof);
    const transept = new THREE.Mesh(new THREE.BoxGeometry(38, 18, 16), stoneMat);
    transept.position.set(0, 9, -4);
    transept.castShadow = true;
    cath.add(transept);
    const roseWin = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.2, 0.8, 14), winMat);
    roseWin.rotation.x = Math.PI / 2;
    roseWin.position.set(0, 14.5, 24.1);
    cath.add(roseWin);
    for (const sx of [-9.5, 9.5]) {
      const tower = new THREE.Mesh(new THREE.BoxGeometry(8.5, 36, 8.5), stoneMat);
      tower.position.set(sx, 18, 22);
      tower.castShadow = true;
      cath.add(tower);
      const spire = new THREE.Mesh(new THREE.ConeGeometry(5.6, 20, 4), copperDomeMat);
      spire.rotation.y = Math.PI / 4;
      spire.position.set(sx, 46, 22);
      spire.castShadow = true;
      cath.add(spire);
    }
    rawGroup.add(cath);
    colliders.addBox({
      id: 'harbor_cathedral_nave',
      minX: cx - 12,
      maxX: cx + 12,
      minY: cy - 2,
      maxY: cy + 29,
      minZ: cz - 24,
      maxZ: cz + 24,
      kind: 'building',
    });
    colliders.addBox({
      id: 'harbor_cathedral_transept',
      minX: cx - 19,
      maxX: cx + 19,
      minY: cy - 2,
      maxY: cy + 19,
      minZ: cz - 12,
      maxZ: cz + 4,
      kind: 'building',
    });
    for (const sx of [-9.5, 9.5]) {
      colliders.addBox({
        id: `harbor_cathedral_spire_${sx < 0 ? 'l' : 'r'}`,
        minX: cx + sx - 4.3,
        maxX: cx + sx + 4.3,
        minY: cy - 2,
        maxY: cy + 55,
        minZ: cz + 22 - 4.3,
        maxZ: cz + 22 + 4.3,
        kind: 'building',
      });
    }
  }

  // Iconic Landmark A2: City Football Stadium (-740, 240)
  {
    const sx = -740;
    const sz = 240;
    const sy = getVisualTerrainHeight(sx, sz);
    const stad = new THREE.Group();
    stad.position.set(sx, sy, sz);
    stad.rotation.y = -0.22;

    const pad = new THREE.Mesh(new THREE.BoxGeometry(108, 3.2, 134), darkStoneMat);
    pad.position.y = -0.9;
    pad.receiveShadow = true;
    stad.add(pad);

    const turf = new THREE.Mesh(new THREE.BoxGeometry(74, 0.4, 102), turfMat);
    turf.position.y = 0.75;
    turf.receiveShadow = true;
    stad.add(turf);

    // Crisp pitch markings
    // Pitch markings float 0.35 m above the turf top (0.95): at grazing
    // angles a <0.1 m gap z-fights and the chalk flickers.
    const centerRing = new THREE.Mesh(new THREE.RingGeometry(8.5, 9.4, 24), chalkMat);
    centerRing.rotation.x = -Math.PI / 2;
    centerRing.position.y = 1.30;
    stad.add(centerRing);
    const halfLine = new THREE.Mesh(new THREE.BoxGeometry(70, 0.1, 1.0), chalkMat);
    halfLine.position.y = 1.32;
    stad.add(halfLine);

    // Four tiered grandstands
    for (const side of [-1, 1]) {
      const stand = new THREE.Mesh(new THREE.BoxGeometry(14, 13, 104), concreteMat);
      stand.position.set(side * 44, 6.5, 0);
      stand.castShadow = true;
      stand.receiveShadow = true;
      stad.add(stand);

      const canopy = new THREE.Mesh(new THREE.BoxGeometry(17, 1.2, 106), createToyMaterial({ color: 0x2b7de9 }));
      canopy.position.set(side * 42, 14.2, 0);
      canopy.castShadow = true;
      stad.add(canopy);
    }
    for (const zSide of [-1, 1]) {
      const endStand = new THREE.Mesh(new THREE.BoxGeometry(76, 10, 12), concreteMat);
      endStand.position.set(0, 5, zSide * 56);
      endStand.castShadow = true;
      stad.add(endStand);
    }

    // 4 Corner Stadium Floodlight Pylons
    for (const fx of [-48, 48]) {
      for (const fz of [-58, 58]) {
        const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.9, 28, 6), steelMat);
        pylon.position.set(fx, 14, fz);
        stad.add(pylon);
        const lampHead = new THREE.Mesh(new THREE.BoxGeometry(4.5, 2.2, 1.2), winMat);
        lampHead.position.set(fx, 28, fz);
        lampHead.lookAt(0, 1, 0);
        stad.add(lampHead);
      }
    }
    rawGroup.add(stad);
    colliders.addBox({
      id: 'harbor_stadium_west',
      minX: sx - 54,
      maxX: sx - 32,
      minY: sy,
      maxY: sy + 16,
      minZ: sz - 56,
      maxZ: sz + 56,
      kind: 'building',
    });
    colliders.addBox({
      id: 'harbor_stadium_east',
      minX: sx + 32,
      maxX: sx + 54,
      minY: sy,
      maxY: sy + 16,
      minZ: sz - 56,
      maxZ: sz + 56,
      kind: 'building',
    });
  }

  // Iconic Landmark A3: Domed City Hall (-580, -45)
  {
    const chx = -580;
    const chz = -45;
    const chy = getVisualTerrainHeight(chx, chz);
    const hall = new THREE.Group();
    hall.position.set(chx, chy, chz);
    hall.rotation.y = -0.35;

    const plinth = new THREE.Mesh(new THREE.BoxGeometry(42, 4.2, 34), darkStoneMat);
    plinth.position.y = -0.8;
    hall.add(plinth);
    const body = new THREE.Mesh(new THREE.BoxGeometry(36, 15, 26), stoneMat);
    body.position.y = 7.5;
    body.castShadow = true;
    body.receiveShadow = true;
    hall.add(body);
    const winBand = new THREE.Mesh(new THREE.BoxGeometry(36.4, 5.2, 26.4), winMat);
    winBand.position.y = 8.2;
    hall.add(winBand);
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 9.2, 8, 14), stoneMat);
    drum.position.y = 19;
    drum.castShadow = true;
    hall.add(drum);
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(8.8, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
      copperDomeMat,
    );
    dome.position.y = 22.8;
    dome.castShadow = true;
    hall.add(dome);
    const cupola = new THREE.Mesh(new THREE.ConeGeometry(1.6, 5.5, 8), brassMat);
    cupola.position.y = 33;
    hall.add(cupola);
    rawGroup.add(hall);
    colliders.addBox({
      id: 'harbor_city_hall_body',
      minX: chx - 18,
      maxX: chx + 18,
      minY: chy - 2,
      maxY: chy + 15.5,
      minZ: chz - 13,
      maxZ: chz + 13,
      kind: 'building',
    });
    colliders.addCylinder('harbor_city_hall_dome', chx, chz, 9.0, chy + 15, chy + 34, 'building');
  }

  // Iconic Landmark A4: Curved-Roof Railway Terminal (-900, -105) directly west of the main track (-835)
  {
    const rx = -900;
    const rz = -105;
    const ry = getVisualTerrainHeight(rx, rz);
    const term = new THREE.Group();
    term.position.set(rx, ry, rz);
    term.rotation.y = 0.08;

    const head = buildToyHouse(18, 14, 42, 0xd87a56, 0x3f4e5c, winMat, false, false);
    head.position.set(-14, 0, 0);
    term.add(head);

    const shed = new THREE.Mesh(
      new THREE.CylinderGeometry(16, 16, 48, 14, 1, false, 0, Math.PI),
      glassRoofMat,
    );
    shed.rotation.z = Math.PI / 2;
    shed.rotation.y = Math.PI / 2;
    shed.position.set(6, 0, 0);
    shed.castShadow = true;
    term.add(shed);

    rawGroup.add(term);
    colliders.addBox({
      id: 'harbor_rail_terminal',
      minX: rx - 24,
      maxX: rx + 24,
      minY: ry - 2,
      maxY: ry + 20,
      minZ: rz - 24,
      maxZ: rz + 24,
      kind: 'building',
    });
  }

  // Landmark A5: Harborfront Green Park & Pond (-1105, -455)
  {
    const px = -1105;
    const pz = -455;
    const py = getVisualTerrainHeight(px, pz);
    const pond = new THREE.Mesh(new THREE.CylinderGeometry(24, 24, 0.35, 18), parkWaterMat);
    pond.position.set(px, py + 0.14, pz);
    rawGroup.add(pond);

    const gazebo = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 6.2, 0.6, 8), stoneMat);
    gazebo.position.set(px + 28, py + 0.3, pz - 12);
    rawGroup.add(gazebo);
    const gazeboRoof = new THREE.Mesh(new THREE.ConeGeometry(7.2, 4.2, 8), createToyMaterial({ color: 0xe85a4a }));
    gazeboRoof.position.set(px + 28, py + 7.2, pz - 12);
    rawGroup.add(gazeboRoof);
    for (let t = 0; t < 16; t++) {
      const a = (t / 16) * Math.PI * 2 + 0.3;
      const rad = 32 + (t % 3) * 14;
      addGardenTree(px + Math.cos(a) * rad, pz + Math.sin(a) * rad, 0.95 + (t % 3) * 0.25, t + 11);
    }
  }

  // Harbor Waterfront Warehouses (framing the Quay cleanly!)
  for (let w = 0; w < 3; w++) {
    const wx = -1140 + w * 115 + (w === 1 ? 35 : w === 0 ? -25 : 0); // warehouses clear of the N/S quay avenue + ring
    const wz = -650;
    const wy = getVisualTerrainHeight(wx, wz);
    const wh = buildToyHouse(44, 13, 24, 0x9aa4ae, 0x3b4856, winMat, false, false);
    wh.position.set(wx, wy, wz);
    rawGroup.add(wh);
    colliders.addBox({
      id: `harbor_wh_${w}`,
      minX: wx - 22,
      maxX: wx + 22,
      minY: wy - 2,
      maxY: wy + 20,
      minZ: wz - 12,
      maxZ: wz + 12,
      kind: 'building',
    });
  }

  // Organic Mid-Rise Downtown Crescent & Courtyard Townhouse Quarters in Harbor City
  // Carefully avoids Plaza center, Cathedral, Stadium, City Hall, Terminal & Park!
  const harborExclusionCheck = (x: number, z: number): boolean => {
    if (Math.hypot(x - wCx, z - wCz) < 92) return false;
    if (Math.hypot(x + 920, z + 260) < 46) return false; // Cathedral
    if (Math.hypot(x + 740, z - 240) < 76) return false; // Stadium
    if (Math.hypot(x + 580, z + 45) < 42) return false; // City Hall
    if (Math.hypot(x + 1105, z + 455) < 55) return false; // Park
    if (Math.hypot(x + 1020, z + 700) < 90) return false; // Quay
    if (isNearRailway(x, z, 44)) return false;
    if (z < -610) return false;
    return true;
  };

  // Ring 1 & 2: Curved Organic Urban Clusters wrapping Ring Boulevard (zero square grid!)
  const ringConfigs: Array<{ radius: number; count: number; scaleBias: number; midriseChance: number }> = [
    { radius: 132, count: 16, scaleBias: 1.08, midriseChance: 0.45 },
    { radius: 268, count: 24, scaleBias: 0.96, midriseChance: 0.25 },
    { radius: 378, count: 22, scaleBias: 0.84, midriseChance: 0.05 }, // Organic suburban hillside ring!
  ];

  let bSerial = 0;
  for (let rIdx = 0; rIdx < ringConfigs.length; rIdx++) {
    const rc = ringConfigs[rIdx];
    for (let k = 0; k < rc.count; k++) {
      const a = (k / rc.count) * Math.PI * 2 + rIdx * 0.24 + (hash1(k * 7 + rIdx) - 0.5) * 0.14;
      const rad = rc.radius + (hash1(k * 13 + rIdx * 5) - 0.5) * 32;
      const bx = wCx + Math.cos(a) * rad * 1.12;
      const bz = wCz + Math.sin(a) * rad * 0.95;
      if (!harborExclusionCheck(bx, bz)) continue;
      const by = getVisualTerrainHeight(bx, bz);
      if (by < 5.5) continue;

      // Keep the ring boulevard + radial avenues clear (graph truth)
      if (isNearRoadGraph(bx, bz, 16, true)) continue;

      bSerial++;
      const yaw = -a + Math.PI / 2 + (hash1(bSerial * 3) - 0.5) * 0.2;
      const wallCol = WALL_PALETTE[bSerial % WALL_PALETTE.length];
      const roofCol = ROOF_PALETTE[(bSerial * 2) % ROOF_PALETTE.length];

      if (hash1(bSerial * 11) < rc.midriseChance) {
        const mw = 19 + (bSerial % 7);
        const md = 17 + ((bSerial * 3) % 6);
        const mh = 22 + ((bSerial * 5) % 18);
        const tower = buildMidriseBuilding(mw, mh, md, wallCol, roofCol, winMat);
        tower.position.set(bx, by, bz);
        tower.rotation.y = yaw;
        rawGroup.add(tower);
        colliders.addBoxOriented(`wcity_tower_${bSerial}`, bx, bz, mw * 0.5 + 0.6, md * 0.5 + 0.6, yaw, by - 2, by + mh + 2);
      } else {
        // Paved urban block apron + cluster of 2 angled townhouses + courtyard tree!
        if (rIdx <= 1) {
          const blockPad = new THREE.Mesh(new THREE.BoxGeometry(36, 0.5, 30), plazaTexMat);
          blockPad.position.set(bx, by + 0.18, bz);
          blockPad.rotation.y = yaw;
          blockPad.receiveShadow = true;
          rawGroup.add(blockPad);
        }

        const hw = (14 + (bSerial % 5)) * rc.scaleBias;
        const hd = (13 + ((bSerial * 2) % 5)) * rc.scaleBias;
        const hh = (10 + ((bSerial * 3) % 8)) * rc.scaleBias;
        const house = buildToyHouse(hw, hh, hd, wallCol, roofCol, winMat, bSerial % 3 === 0, true);
        house.position.set(bx, by, bz);
        house.rotation.y = yaw;
        rawGroup.add(house);

        // Partner house rotated cleanly along street edge on inner/middle rings
        if (rIdx <= 1) {
          const offX = bx + Math.cos(yaw) * 18;
          const offZ = bz - Math.sin(yaw) * 18;
          const offY = getVisualTerrainHeight(offX, offZ);
          if (offY > 5.5 && harborExclusionCheck(offX, offZ) && !isNearRoadGraph(offX, offZ, 15, true)) {
            const partner = buildToyHouse(
              13,
              11 + (bSerial % 6),
              14,
              WALL_PALETTE[(bSerial + 3) % WALL_PALETTE.length],
              ROOF_PALETTE[(bSerial + 1) % ROOF_PALETTE.length],
              winMat,
              bSerial % 2 === 0,
              true,
            );
            partner.position.set(offX, offY, offZ);
            partner.rotation.y = yaw + 0.15;
            rawGroup.add(partner);
            colliders.addBoxOriented(`wcity_partner_${bSerial}`, offX, offZ, 13 * 0.5 + 0.95, 14 * 0.5 + 0.95, yaw + 0.15, offY - 2, offY + (11 + (bSerial % 6)) + Math.max(3.6, 13 * 0.44) - 0.3);
          }
        }

        // Shade trees tucking suburbs softly into surrounding countryside
        if (bSerial % 2 === 0) {
          addGardenTree(bx - Math.sin(yaw) * 16, bz - Math.cos(yaw) * 16, 1.0, bSerial);
        }

        colliders.addBoxOriented(`wcity_house_${bSerial}`, bx, bz, hw * 0.5 + 0.6, hd * 0.5 + 0.6, yaw, by - 2, by + hh + 6);
      }
    }
  }

  // =========================================================================
  // 2. CENTRAL INDUSTRIAL METROPOLIS ENRICHMENT (Zone B: 140, -110)
  // =========================================================================
  const indCx = 140;
  const indCz = -110;
  const indY = getVisualTerrainHeight(indCx, indCz);

  // Zone B Central Circular Cobble Roundabout Square
  const zoneBSq = new THREE.Mesh(new THREE.CylinderGeometry(74, 76, 0.35, 24), plazaTexMat);
  zoneBSq.position.set(indCx, indY - 0.02, indCz);
  zoneBSq.receiveShadow = true;
  rawGroup.add(zoneBSq);

  // Twin Hyperboloid Concrete Cooling Towers (cleanly east of railway corridor at x = 528!)
  const ctSpots: Array<[number, number]> = [
    [665, -260],
    [735, -240],
  ];
  const coolPts: THREE.Vector2[] = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const radius = 19 - Math.sin(t * Math.PI * 0.88) * 6.5;
    coolPts.push(new THREE.Vector2(radius, t * 52));
  }
  const coolingGeo = new THREE.LatheGeometry(coolPts, 16);
  const coolingMat = createToyMaterial({ color: 0xd0d4da, roughness: 0.78 });
  const redBandMat = createToyMaterial({ color: 0xd9483b, roughness: 0.52 });

  ctSpots.forEach(([tx, tz], idx) => {
    const ty = getVisualTerrainHeight(tx, tz);
    const tower = new THREE.Mesh(coolingGeo, coolingMat);
    tower.position.set(tx, ty - 1, tz);
    tower.castShadow = true;
    tower.receiveShadow = true;
    rawGroup.add(tower);

    const redRing = new THREE.Mesh(new THREE.CylinderGeometry(14.0, 13.7, 2.2, 16, 1, true), redBandMat);
    redRing.position.set(tx, ty + 47, tz);
    rawGroup.add(redRing);

    extraSmokeStacks.push({ x: tx, y: ty + 52, z: tz });
    colliders.addBox({
      id: `industrial_cooling_${idx}`,
      minX: tx - 17,
      maxX: tx + 17,
      minY: ty - 2,
      maxY: ty + 53,
      minZ: tz - 17,
      maxZ: tz + 17,
      kind: 'building',
    });
  });

  // Freight Rail Siding Yard & Colorful Stationary Rail Boxcars (strictly east of main railway at x = 528)
  const yardPad = new THREE.Mesh(new THREE.BoxGeometry(84, 0.35, 96), darkStoneMat);
  yardPad.position.set(615, indY + 0.08, 15);
  yardPad.receiveShadow = true;
  rawGroup.add(yardPad);
  const boxColors = [0xd9483b, 0x2b7de9, 0xe08d28, 0x35966a];
  for (let lane = 0; lane < 3; lane++) {
    for (let car = 0; car < 3; car++) {
      const bx = 590 + lane * 22;
      const bz = -18 + car * 28;
      const boxcar = new THREE.Mesh(
        new THREE.BoxGeometry(6.2, 5.2, 19),
        createToyMaterial({ color: boxColors[(lane + car) % boxColors.length], roughness: 0.62 }),
      );
      boxcar.position.set(bx, indY + 2.8, bz);
      boxcar.castShadow = true;
      rawGroup.add(boxcar);
    }
  }

  // Workers' Courtyard Brick Residential Quarter west of Industrial Avenue (-150..-290)
  const workerCoords: Array<[number, number, number, boolean]> = [
    [-195, -45, 0.12, true],
    [-205, 85, -0.08, false],
    [-255, -265, 0.42, true],
    [-310, 235, 0.25, false], // inside the x -460..-160 / z 160..-110 block, off all avenues
    [15, 225, -0.15, true],
  ];
  workerCoords.forEach(([wx, wz, rotY, isU], idx) => {
    const wy = getVisualTerrainHeight(wx, wz);
    const pad = new THREE.Mesh(new THREE.BoxGeometry(58, 0.45, 58), plazaTexMat);
    pad.position.set(wx, wy + 0.16, wz);
    pad.rotation.y = rotY;
    pad.receiveShadow = true;
    rawGroup.add(pad);

    const blk = buildCourtyardBlock(42, 15 + (idx % 2) * 5, 13, 0xd8a88b, 0x3d5161, winMat, isU);
    blk.position.set(wx, wy, wz);
    blk.rotation.y = rotY;
    rawGroup.add(blk);
    addGardenTree(wx, wz + 6, 1.05, idx + 31);

    colliders.addBox({
      id: `industrial_courtyard_${idx}`,
      minX: wx - 22,
      maxX: wx + 22,
      minY: wy - 2,
      maxY: wy + 22,
      minZ: wz - 22,
      maxZ: wz + 22,
      kind: 'building',
    });
  });

  // Industrial District Streetlamps
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const lx = indCx + Math.cos(a) * 195;
    const lz = indCz + Math.sin(a) * 185;
    addLampPost(rawGroup, lx, getVisualTerrainHeight(lx, lz), lz, poleMat, winMat, streetLampPositions, i % 2 === 0);
  }

  // =========================================================================
  // 3. NORTHERN FORTIFIED CITADEL & GARRISON TOWN (-710, -1850)
  //    (COMPLETELY REPLACES the old 7x7 square grid stamp!)
  // =========================================================================
  const nCx = -710;
  const nCz = -1850;
  const nY = getVisualTerrainHeight(nCx, nCz);

  // Star-Citadel ring boulevard + outer ring + connectors are graph edges
  // (north_ring / north_outer_ring / north_link_*) rendered by roadNetwork.

  const citadelSquare = new THREE.Mesh(new THREE.CylinderGeometry(82, 86, 0.45, 8), plazaTexMat);
  citadelSquare.position.set(nCx, nY - 0.04, nCz);
  citadelSquare.receiveShadow = true;
  rawGroup.add(citadelSquare);

  // Central Octagonal Citadel Bastion + Tall Radio Communications Mast (64m)
  {
    const bastion = new THREE.Mesh(new THREE.CylinderGeometry(28, 32, 16, 8), stoneMat);
    bastion.position.set(nCx, nY + 7.5, nCz);
    bastion.castShadow = true;
    bastion.receiveShadow = true;
    rawGroup.add(bastion);

    const parapet = new THREE.Mesh(new THREE.CylinderGeometry(30, 30, 3.2, 8), darkStoneMat);
    parapet.position.set(nCx, nY + 16.5, nCz);
    rawGroup.add(parapet);

    const keepTower = new THREE.Mesh(new THREE.BoxGeometry(15, 28, 15), stoneMat);
    keepTower.position.set(nCx, nY + 28, nCz);
    keepTower.castShadow = true;
    rawGroup.add(keepTower);

    const keepRoof = new THREE.Mesh(new THREE.ConeGeometry(12.5, 11, 4), roofTileMat);
    keepRoof.rotation.y = Math.PI / 4;
    keepRoof.position.set(nCx, nY + 47.5, nCz);
    keepRoof.castShadow = true;
    rawGroup.add(keepRoof);

    // Tall Steel Radio Tower flanking the Citadel (nCx + 52, nCz - 38)
    const rx = nCx + 52;
    const rz = nCz - 38;
    const ry = getVisualTerrainHeight(rx, rz);
    const mastBase = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 4.5, 58, 4), redBandMat);
    mastBase.position.set(rx, ry + 29, rz);
    mastBase.castShadow = true;
    rawGroup.add(mastBase);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.5, 8, 6), winMat);
    beacon.position.set(rx, ry + 59.5, rz);
    rawGroup.add(beacon);

    colliders.addBox({
      id: 'northern_citadel_bastion',
      minX: nCx - 31,
      maxX: nCx + 31,
      minY: nY - 2,
      maxY: nY + 52,
      minZ: nCz - 31,
      maxZ: nCz + 31,
      kind: 'building',
    });
    colliders.addBox({
      id: 'northern_radio_mast',
      minX: rx - 4,
      maxX: rx + 4,
      minY: ry - 2,
      maxY: ry + 60,
      minZ: rz - 4,
      maxZ: rz + 4,
      kind: 'building',
    });
  }

  // Organic Concentric Rings of Garrison Quarters, Supply Depots & Hillside Cottages around Northern Citadel
  const northRings = [
    { rad: 122, count: 10, scale: 1.05, towerChance: 0.35 },
    { rad: 215, count: 16, scale: 0.92, towerChance: 0.15 },
    { rad: 295, count: 14, scale: 0.80, towerChance: 0.0 },
  ];
  let nSerial = 0;
  for (let rIdx = 0; rIdx < northRings.length; rIdx++) {
    const nr = northRings[rIdx];
    for (let k = 0; k < nr.count; k++) {
      const a = (k / nr.count) * Math.PI * 2 + rIdx * 0.31;
      const rad = nr.rad + (hash1(k * 11 + rIdx * 9) - 0.5) * 26;
      const bx = nCx + Math.cos(a) * rad * 1.06;
      const bz = nCz + Math.sin(a) * rad * 0.96;
      // Keep every graph road (rings, connectors, highways) + railway clear
      if (isNearRoadGraph(bx, bz, 17, true)) continue;
      if (bz < -2180 || bz > -1470) continue;
      if (isNearRailway(bx, bz, 28)) continue;
      const by = getVisualTerrainHeight(bx, bz);
      if (by < 5.5) continue;

      nSerial++;
      const yaw = -a + Math.PI / 2;
      const wallCol = WALL_PALETTE[(nSerial + 2) % WALL_PALETTE.length];
      const roofCol = ROOF_PALETTE[(nSerial + 4) % ROOF_PALETTE.length];

      if (hash1(nSerial * 17) < nr.towerChance) {
        const block = buildMidriseBuilding(20, 20 + (nSerial % 10), 17, wallCol, roofCol, winMat);
        block.position.set(bx, by, bz);
        block.rotation.y = yaw;
        rawGroup.add(block);
        colliders.addBoxOriented(`ncitadel_mid_${nSerial}`, bx, bz, 20 * 0.5 + 0.6, 17 * 0.5 + 0.6, yaw, by - 2, by + (20 + (nSerial % 10)) + 2);
      } else {
        const hw = (14 + (nSerial % 5)) * nr.scale;
        const hd = (13 + ((nSerial * 3) % 5)) * nr.scale;
        const hh = (10 + ((nSerial * 5) % 8)) * nr.scale;
        const house = buildToyHouse(hw, hh, hd, wallCol, roofCol, winMat, nSerial % 4 === 0, true);
        house.position.set(bx, by, bz);
        house.rotation.y = yaw;
        rawGroup.add(house);
        if (nSerial % 2 === 0) addGardenTree(bx + 14, bz + 8, 1.0, nSerial + 50);

        colliders.addBoxOriented(`ncitadel_house_${nSerial}`, bx, bz, hw * 0.5 + 0.6, hd * 0.5 + 0.6, yaw, by - 2, by + hh + 6);
      }
    }
  }

  // Northern Quay Military Logistics Warehouses (-710, -1370) + Northern Streetlamps
  for (const qx of [-795, -625]) {
    const wy = 6.2;
    const dep = buildToyHouse(40, 12, 22, 0x8d959e, 0xd9483b, winMat, false, false);
    dep.position.set(qx, wy, -1355);
    rawGroup.add(dep);
    colliders.addBox({
      id: `nquay_dep_${qx}`,
      minX: qx - 21,
      maxX: qx + 21,
      minY: 4,
      maxY: 22,
      minZ: -1367,
      maxZ: -1343,
      kind: 'building',
    });
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const lx = nCx + Math.cos(a) * 168;
    const lz = nCz + Math.sin(a) * 158;
    addLampPost(rawGroup, lx, getVisualTerrainHeight(lx, lz), lz, poleMat, winMat, streetLampPositions, i % 2 === 0);
  }

  // =========================================================================
  // 4. THREE COZY ROADSIDE VILLAGES / HAMLETS (Fill Countryside Organically!)
  // =========================================================================
  // (a) South Suburb Hamlet (-180, 1180) — junction between Allied Alpha, Motor Pool & Downtown!
  {
    const vx = -180;
    const vz = 1180;
    const vy = getVisualTerrainHeight(vx, vz);
    const vPad = new THREE.Mesh(new THREE.CylinderGeometry(42, 44, 0.35, 18), plazaTexMat);
    vPad.position.set(vx, vy - 0.02, vz);
    vPad.receiveShadow = true;
    rawGroup.add(vPad);

    for (let h = 0; h < 11; h++) {
      const a = (h / 11) * Math.PI * 2 + 0.25;
      const rad = 64 + (h % 3) * 26;
      const hx = vx + Math.cos(a) * rad;
      const hz = vz + Math.sin(a) * rad;
      const hy = getVisualTerrainHeight(hx, hz);
      if (hy < 5.0) continue;
      if (isNearRoadGraph(hx, hz, 14, true)) continue; // off Hwy1/Hwy2 through the hamlet
      const cottage = buildToyHouse(
        13 + (h % 4),
        9 + (h % 5),
        12 + (h % 3),
        WALL_PALETTE[(h + 1) % WALL_PALETTE.length],
        ROOF_PALETTE[(h + 2) % ROOF_PALETTE.length],
        winMat,
        h % 3 === 0,
        true,
      );
      cottage.position.set(hx, hy, hz);
      cottage.rotation.y = -a + Math.PI * 0.5;
      rawGroup.add(cottage);
      addGardenTree(hx + Math.cos(a) * 15, hz + Math.sin(a) * 15, 0.95, h + 90);
      colliders.addBoxOriented(`south_hamlet_house_${h}`, hx, hz, (13 + (h % 4)) * 0.5 + 0.6, (12 + (h % 3)) * 0.5 + 0.6, -a + Math.PI * 0.5, hy - 2, hy + (9 + (h % 5)) + 7);
    }
    addLampPost(rawGroup, vx + 36, vy, vz + 26, poleMat, winMat, streetLampPositions, true);
    addLampPost(rawGroup, vx - 36, vy, vz - 26, poleMat, winMat, streetLampPositions, true);
  }

  // (b) Eastern Crossroads Market Town (Zone C: 1120, 260) — Chapel + Inn + 13 Village Houses
  {
    const cx = 1120;
    const cz = 260;
    const cy = getVisualTerrainHeight(cx, cz);
    const cPlaza = new THREE.Mesh(new THREE.CylinderGeometry(58, 60, 0.35, 20), plazaTexMat);
    cPlaza.position.set(cx, cy + 0.14, cz);
    cPlaza.receiveShadow = true;
    rawGroup.add(cPlaza);

    // Village Chapel with steeple on NE corner
    const chX = cx + 76;
    const chZ = cz - 68;
    const chY = getVisualTerrainHeight(chX, chZ);
    const chapel = buildToyHouse(14, 12, 22, 0xfaf2e4, 0x3b5875, winMat, false, false);
    chapel.position.set(chX, chY, chZ);
    chapel.rotation.y = -0.7;
    rawGroup.add(chapel);
    colliders.addBoxOriented('crossroads_chapel', chX, chZ, 14 * 0.5 + 0.95, 22 * 0.5 + 0.95, -0.7, chY - 2, chY + 12 + Math.max(3.6, 14 * 0.44) - 0.3);
    colliders.addCylinder('crossroads_chapel_steeple', chX, chZ, 4.4, chY + 14, chY + 30, 'building');
    const steeple = new THREE.Mesh(new THREE.ConeGeometry(4.2, 16, 4), copperDomeMat);
    steeple.rotation.y = Math.PI / 4;
    steeple.position.set(chX, chY + 22, chZ);
    rawGroup.add(steeple);

    for (let h = 0; h < 12; h++) {
      const a = (h / 12) * Math.PI * 2 + 0.2;
      const rad = 88 + (h % 3) * 28;
      const hx = cx + Math.cos(a) * rad;
      const hz = cz + Math.sin(a) * rad;
      if (Math.hypot(hx - chX, hz - chZ) < 28) continue;
      if (isNearRoadGraph(hx, hz, 15, true)) continue; // keep cottages off the crossroads dirt roads
      const hy = getVisualTerrainHeight(hx, hz);
      if (hy < 5.0) continue;
      const cottage = buildToyHouse(
        13 + (h % 4),
        9 + (h % 4),
        13 + (h % 3),
        WALL_PALETTE[h % WALL_PALETTE.length],
        ROOF_PALETTE[h % ROOF_PALETTE.length],
        winMat,
        h % 4 === 0,
        true,
      );
      cottage.position.set(hx, hy, hz);
      cottage.rotation.y = -a + Math.PI * 0.5;
      rawGroup.add(cottage);
      addGardenTree(hx + Math.cos(a) * 16, hz + Math.sin(a) * 16, 0.9, h + 130);
      colliders.addBoxOriented(`crossroads_village_${h}`, hx, hz, (13 + (h % 4)) * 0.5 + 0.6, (13 + (h % 3)) * 0.5 + 0.6, -a + Math.PI * 0.5, hy - 2, hy + (9 + (h % 4)) + 7);
    }
    addLampPost(rawGroup, cx + 48, cy, cz + 48, poleMat, winMat, streetLampPositions, true);
    addLampPost(rawGroup, cx - 48, cy, cz - 48, poleMat, winMat, streetLampPositions, true);
  }


  // =========================================================================
  // 5. DOWNTOWN SKYLINE CORE (Tier 1 hero towers + instanced skyscrapers)
  //    x -560..480, z -740..360 — avenues at x=-460/-160/140/420, z=-580/-340/-110/160
  // =========================================================================
  {
    const dtCx = -40;
    const dtCz = -190;
    const dtY = getVisualTerrainHeight(dtCx, dtCz);

    const decoMat = createToyMaterial({
      color: 0xffffff, roughness: 0.55, metalness: 0.08,
      map: getSkyscraperArtDecoTex(), emissive: 0xffc98a, emissiveIntensity: 0.05,
      emissiveMap: getBuildingEmissiveTex(),
    }) as THREE.MeshStandardMaterial;
    const glassMat = createToyMaterial({
      color: 0xffffff, roughness: 0.32, metalness: 0.18,
      map: getSkyscraperGlassTex(), emissive: 0xffc98a, emissiveIntensity: 0.05,
      emissiveMap: getBuildingEmissiveTex(),
    }) as THREE.MeshStandardMaterial;
    skylineEmissiveMats.push(decoMat, glassMat);
    const podiumMat = createToyMaterial({ color: 0x8e9296, roughness: 0.8 });
    const crownGoldMat = createToyMaterial({ color: 0xf4c44e, roughness: 0.35, metalness: 0.3 });
    const mastMat = createToyMaterial({ color: 0x3b444f, roughness: 0.5, metalness: 0.2 });

    const addTowerCollider = (id: string, x: number, z: number, half: number, topY: number) => {
      colliders.addBox({
        id, minX: x - half, maxX: x + half, minY: dtY - 4, maxY: topY,
        minZ: z - half, maxZ: z + half, kind: 'building',
      });
    };

    // Continuous urban plaza slab (strictly below road ribbons!) & northern seawall boardwalk.
    // Layout (user request): sidewalks run ALONG the avenues, and the blocks
    // between avenues are large lawns with the towers standing on them — not
    // thin grass strips across bare cobble.
    // Stack heights (top faces): slab 0.10 < lawns 0.14 < sidewalks 0.16.
    // The slab must stay BELOW the lawns/walks or it buries them; its own
    // top sits 0.10 above the flattened bench (terrain triangles there are
    // flat) and polygonOffset separates it from the terrain mesh.
    const downtownSlab = new THREE.Mesh(new THREE.BoxGeometry(1040, 0.4, 1060), plazaTexMat);
    downtownSlab.position.set(dtCx, dtY - 0.10, dtCz);
    downtownSlab.receiveShadow = true;
    rawGroup.add(downtownSlab);
    {
      const lawnMat = createToyMaterial({ color: 0x4da653, roughness: 0.9 });
      const walkMat = createToyMaterial({ color: 0xd8d2c4, roughness: 0.85 });
      // Avenue centerlines (see section header): x=-460/-160/140/420, z=-580/-340/-110/160
      const aveX = [-460, -160, 140, 420];
      const aveZ = [-580, -340, -110, 160];
      // Sidewalks: light strips flanking every avenue (roads sit on the centerline)
      const walkGeoNS = new THREE.BoxGeometry(4.5, 0.12, 1060);
      const walkGeoEW = new THREE.BoxGeometry(1040, 0.12, 4.5);
      for (const ax of aveX) {
        for (const s of [-1, 1]) {
          const w = new THREE.Mesh(walkGeoNS, walkMat);
          w.position.set(ax + s * 8.5, dtY + 0.1, dtCz);
          w.receiveShadow = true;
          rawGroup.add(w);
        }
      }
      for (const az of aveZ) {
        for (const s of [-1, 1]) {
          const w = new THREE.Mesh(walkGeoEW, walkMat);
          w.position.set(dtCx, dtY + 0.1, az + s * 8.5);
          w.receiveShadow = true;
          rawGroup.add(w);
        }
      }
      // Lawns: big green blocks filling the quarters between avenues; towers
      // stand on podium skirts above them.
      const lawnSpansX: Array<[number, number]> = [[-560, -472], [-448, -172], [-148, 128], [152, 408], [432, 480]];
      const lawnSpansZ: Array<[number, number]> = [[-740, -592], [-568, -352], [-328, -122], [-98, 148], [172, 360]];
      for (const [x0, x1] of lawnSpansX) {
        for (const [z0, z1] of lawnSpansZ) {
          const w = x1 - x0;
          const d = z1 - z0;
          const lawn = new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, d), lawnMat);
          lawn.position.set((x0 + x1) / 2, dtY + 0.09, (z0 + z1) / 2);
          lawn.receiveShadow = true;
          rawGroup.add(lawn);
        }
      }
    }
    const seawall = new THREE.Mesh(new THREE.BoxGeometry(1040, 3.6, 26), stoneMat);
    seawall.position.set(dtCx, dtY - 1.2, -755);
    seawall.receiveShadow = true;
    rawGroup.add(seawall);

    // HERO 1: Grand Spire (-60,-180) — 168 m stepped art-deco crown + gold cap + beacon mast
    {
      const hx = -60, hz = -180;
      const hero = new THREE.Group();
      hero.position.set(hx, dtY, hz);
      const tiers: Array<[number, number, number]> = [
        [34, 96, 0], [27, 34, 96], [19, 26, 130], [11, 12, 156],
      ];
      tiers.forEach(([w, h, y0], ti) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), ti % 2 === 0 ? decoMat : glassMat);
        m.position.y = y0 + h / 2;
        m.castShadow = true;
        m.receiveShadow = true;
        hero.add(m);
        const ledge = new THREE.Mesh(new THREE.BoxGeometry(w + 1.6, 1.2, w + 1.6), podiumMat);
        ledge.position.y = y0 + h;
        hero.add(ledge);
      });
      const cap = new THREE.Mesh(new THREE.ConeGeometry(8.5, 9, 4), crownGoldMat);
      cap.rotation.y = Math.PI / 4;
      cap.position.y = 172;
      cap.castShadow = true;
      hero.add(cap);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.6, 14, 6), mastMat);
      mast.position.y = 182;
      hero.add(mast);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.1, 8, 6), winMat);
      beacon.position.y = 189;
      hero.add(beacon);
      rawGroup.add(hero);
      tiers.forEach(([w, h, y0], ti) => {
        const half = w * 0.5;
        colliders.addBox({
          id: `downtown_grand_spire_t${ti}`,
          minX: hx - half,
          maxX: hx + half,
          minY: ti === 0 ? dtY - 4 : dtY + y0,
          maxY: dtY + y0 + h + (ti === tiers.length - 1 ? 6 : 0),
          minZ: hz - half,
          maxZ: hz + half,
          kind: 'building',
        });
      });
    }

    // HERO 2+3: Twin Glass Towers (-320,-610) 134 m / (-170,-610) 122 m with helipads
    const twinSpecs: Array<[number, number, number, number]> = [
      [-320, -645, 134, 30],
      [-170, -645, 122, 27],
    ];
    twinSpecs.forEach(([tx, tz, th, tw], ti) => {
      const g = new THREE.Group();
      g.position.set(tx, dtY, tz);
      const body = new THREE.Mesh(new THREE.BoxGeometry(tw, th, tw), glassMat);
      body.position.y = th / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      g.add(body);
      const shoulder = new THREE.Mesh(new THREE.BoxGeometry(tw * 0.8, 10, tw * 0.8), decoMat);
      shoulder.position.y = th + 5;
      shoulder.castShadow = true;
      g.add(shoulder);
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 7.5, 0.7, 14), podiumMat);
      pad.position.y = th + 10.3;
      g.add(pad);
      const padMark = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 4.6, 0.75, 14), crownGoldMat);
      padMark.position.y = th + 10.35;
      g.add(padMark);
      rawGroup.add(g);
      addTowerCollider(`downtown_twin_${ti}_base`, tx, tz, tw * 0.5, dtY + th);
      colliders.addBox({
        id: `downtown_twin_${ti}_crown`,
        minX: tx - tw * 0.4,
        maxX: tx + tw * 0.4,
        minY: dtY + th,
        maxY: dtY + th + 10.5,
        minZ: tz - tw * 0.4,
        maxZ: tz + tw * 0.4,
        kind: 'building',
      });
    });

    // Central Park (-240,-340): lush lawn pad above concrete slab, lake, footbridge, gazebo, trees, lamps
    {
      const px = -240, pz = -340;
      const py = getVisualTerrainHeight(px, pz);
      const parkLawn = new THREE.Mesh(new THREE.CylinderGeometry(92, 95, 0.24, 24), turfMat);
      parkLawn.position.set(px, py + 0.12, pz);
      parkLawn.receiveShadow = true;
      rawGroup.add(parkLawn);
      const lake = new THREE.Mesh(new THREE.CylinderGeometry(46, 48, 0.4, 20), parkWaterMat);
      lake.position.set(px, py + 0.24, pz);
      lake.receiveShadow = true;
      rawGroup.add(lake);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(52, 1.4, 6), stoneMat);
      bridge.position.set(px, py + 2.2, pz);
      bridge.castShadow = true;
      rawGroup.add(bridge);
      for (const bx of [-20, 20]) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(4, 3.4, 5), darkStoneMat);
        pier.position.set(px + bx, py + 0.8, pz);
        rawGroup.add(pier);
      }
      const gazebo = new THREE.Group();
      gazebo.position.set(px + 58, py, pz - 30);
      const gBase = new THREE.Mesh(new THREE.CylinderGeometry(6, 6.6, 1.2, 8), stoneMat);
      gBase.position.y = 0.6;
      gazebo.add(gBase);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 4.4, 5), chalkMat);
        col.position.set(Math.cos(a) * 5, 3.2, Math.sin(a) * 5);
        gazebo.add(col);
      }
      const gRoof = new THREE.Mesh(new THREE.ConeGeometry(7.4, 3.6, 8), createToyMaterial({ color: 0xe85a4a }));
      gRoof.position.y = 7.2;
      gazebo.add(gRoof);
      rawGroup.add(gazebo);
      for (let i = 0; i < 22; i++) {
        const a = (i / 22) * Math.PI * 2 + 0.4;
        const rad = 58 + (i % 3) * 16;
        addGardenTree(px + Math.cos(a) * rad, pz + Math.sin(a) * rad, 1.0 + (i % 3) * 0.2, i + 300);
      }
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        addLampPost(rawGroup, px + Math.cos(a) * 54, py, pz + Math.sin(a) * 54, poleMat, winMat, streetLampPositions, i % 2 === 0);
      }
    }

    // Avenue street lamps (both sides of the 8 avenues)
    const lampXs = [-460, -160, 140, 420];
    const lampZs = [-580, -340, -110, 160];
    for (const ax of lampXs) {
      for (let z = -720; z <= 340; z += 92) {
        if (Math.hypot(ax + 240, z + 340) < 70) continue;
        addLampPost(rawGroup, ax + 14, getVisualTerrainHeight(ax + 14, z), z, poleMat, winMat, streetLampPositions, ((z / 92) | 0) % 2 === 0);
      }
    }
    for (const az of lampZs) {
      for (let x = -540; x <= 460; x += 92) {
        if (Math.abs(x + 240) < 80 && Math.abs(az + 340) < 80) continue;
        addLampPost(rawGroup, x, getVisualTerrainHeight(x, az + 14), az + 14, poleMat, winMat, streetLampPositions, ((x / 92) | 0) % 2 === 0);
      }
    }

    // INSTANCED SKYSCRAPERS: towers in 5 layers (body deco/glass, podium, crown, penthouse)
    interface TowerSpec { x: number; z: number; w: number; d: number; h: number; yaw: number; glass: boolean }
    const towers: TowerSpec[] = [];
    const avenueXs = [-460, -160, 140, 420];
    const avenueZs = [-580, -340, -110, 160];
    const nearAvenue = (x: number, z: number, m: number) =>
      avenueXs.some((ax) => Math.abs(x - ax) < m) || avenueZs.some((az) => Math.abs(z - az) < m);
    let tSeed = 0;
    for (let gx = -540; gx <= 470; gx += 62) {
      for (let gz = -720; gz <= 350; gz += 62) {
        tSeed++;
        const jx = gx + (hash1(tSeed * 3.1) - 0.5) * 22;
        const jz = gz + (hash1(tSeed * 7.7) - 0.5) * 22;
        if (nearAvenue(jx, jz, 26)) continue;
        if (isNearRoadGraph(jx, jz, 19, true)) continue; // graph edge clearance (tower half ~18m)
        if (Math.hypot(jx + 240, jz + 340) < 92) continue;
        if (Math.hypot(jx - WORLD_LANDMARKS.industrial.x, jz - WORLD_LANDMARKS.industrial.z) < 105) continue;
        if (Math.hypot(jx - WORLD_LANDMARKS.grandSpire.x, jz - WORLD_LANDMARKS.grandSpire.z) < 42) continue;
        if (Math.hypot(jx + 320, jz + 610) < 40 || Math.hypot(jx + 170, jz + 610) < 40) continue;
        if (isNearRailway(jx, jz, 52)) continue;
        if (isBlockedForInfill(jx, jz, false)) continue;
        const centerDist = Math.hypot(jx + 60, jz + 180);
        const r = hash1(tSeed * 13.3);
        let hgt: number;
        if (centerDist < 260) hgt = 78 + r * 70;
        else if (centerDist < 520) hgt = 48 + r * 52;
        else hgt = 26 + r * 30;
        towers.push({
          x: jx, z: jz,
          w: 24 + hash1(tSeed * 5.9) * 12,
          d: 24 + hash1(tSeed * 9.4) * 12,
          h: hgt,
          yaw: (hash1(tSeed * 2.3) - 0.5) * 0.16,
          glass: hash1(tSeed * 4.7) < 0.42,
        });
      }
    }
    const decoTowers = towers.filter((tw) => !tw.glass);
    const glassTowers = towers.filter((tw) => tw.glass);
    const dummy = new THREE.Object3D();
    const fillLayer = (
      list: TowerSpec[],
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      place: (tw: TowerSpec) => void,
    ) => {
      if (list.length === 0) return;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      im.castShadow = true;
      im.receiveShadow = true;
      list.forEach((tw, i) => {
        dummy.position.set(tw.x, dtY, tw.z);
        dummy.rotation.set(0, tw.yaw, 0);
        dummy.scale.set(1, 1, 1);
        place(tw);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      });
      im.instanceMatrix.needsUpdate = true;
      rawGroup.add(im);
    };
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    unitBox.translate(0, 0.5, 0);
    fillLayer(decoTowers, unitBox, decoMat, (tw) => dummy.scale.set(tw.w, tw.h, tw.d));
    fillLayer(glassTowers, unitBox, glassMat, (tw) => dummy.scale.set(tw.w, tw.h, tw.d));
    fillLayer(towers, unitBox, podiumMat, (tw) => {
      dummy.scale.set(tw.w + 5, 7, tw.d + 5);
      dummy.position.y = dtY - 3.5;
    });
    fillLayer(towers, unitBox, decoMat, (tw) => {
      dummy.scale.set(tw.w * 0.72, tw.h * 0.16, tw.d * 0.72);
      dummy.position.y = dtY + tw.h;
    });
    fillLayer(towers, unitBox, podiumMat, (tw) => {
      dummy.scale.set(tw.w * 0.4, 3.2, tw.d * 0.4);
      dummy.position.y = dtY + tw.h * 1.16;
    });
    // Slim rooftop radio masts & antennas for rich downtown silhouette (+1 draw call)
    const mastLayerTowers = towers.filter((_, i) => i % 2 === 0);
    fillLayer(mastLayerTowers, unitBox, mastMat, (tw) => {
      dummy.scale.set(0.65, 9 + (tw.h % 9), 0.65);
      dummy.position.y = dtY + tw.h * 1.16 + 3.0;
    });
    towers.forEach((tw, i) => {
      colliders.addBoxOriented(`downtown_tower_${i}`, tw.x, tw.z, (tw.w + 5) * 0.5 + 0.15, (tw.d + 5) * 0.5 + 0.15, tw.yaw, dtY - 4, dtY + tw.h * 1.16 + 3.0);
    });
  }

  // =========================================================================
  // 6. MID-CITY + SUBURB BELTS (Tier 2/3 instanced fabric around the core)
  // =========================================================================
  {
    const urbanMat = createToyMaterial({
      color: 0xffffff, roughness: 0.62, metalness: 0.04,
      map: getUrbanFacadeTex(), emissive: 0xffc98a, emissiveIntensity: 0.05,
      emissiveMap: getBuildingEmissiveTex(),
    }) as THREE.MeshStandardMaterial;
    skylineEmissiveMats.push(urbanMat);
    const roofMat = createToyMaterial({ color: 0x6b5a4a, roughness: 0.78, map: getRoofShingleTex() });
    const dummy = new THREE.Object3D();
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    unitBox.translate(0, 0.5, 0);

    interface BlockSpec { x: number; y: number; z: number; w: number; d: number; h: number; yaw: number }
    const midBlocks: BlockSpec[] = [];
    const subBlocks: BlockSpec[] = [];
    const roofBlocks: BlockSpec[] = [];

    const pushBlock = (
      list: BlockSpec[],
      x: number, z: number,
      wMin: number, wMax: number,
      hMin: number, hMax: number,
      seed: number,
    ) => {
      const y = getVisualTerrainHeight(x, z);
      if (y < 4.5) return;
      const w = wMin + hash1(seed * 1.7) * (wMax - wMin);
      const d = wMin + hash1(seed * 2.9) * (wMax - wMin);
      const h = hMin + hash1(seed * 4.3) * (hMax - hMin);
      const yaw = (hash1(seed * 6.1) - 0.5) * 0.5;
      list.push({ x, y, z, w, d, h, yaw });
      roofBlocks.push({ x, y: y + h, z, w: w * 1.04, d: d * 1.04, h: 1.1, yaw });
    };

    // Tier 2 mid-city: town blocks ringing Harbor & Northern Citadel.
    // (The old tier-2 ring RIBBONS are gone: they duplicated the main rings
    // in parallel and the downtown-fringe ring cut diagonally across the
    // whole city — the graph rings are the only streets now. Blocks keep
    // clear of every graph road via isBlockedForInfill.)
    const midCenters: Array<[number, number, number, number]> = [
      // cx, cz, rMin, rMax
      [-1050, -220, 145, 310],
      [-710, -1850, 125, 250],
    ];
    let bSeed = 1000;
    for (const [ccx, ccz, rMin, rMax] of midCenters) {
      const midR = (rMin + rMax) * 0.5;
      const count = 34;
      for (let i = 0; i < count; i++) {
        bSeed++;
        const a = (i / count) * Math.PI * 2;
        const offsetSide = i % 2 === 0 ? -24 : 24;
        const rad = midR + offsetSide;
        const bx = ccx + Math.cos(a) * rad;
        const bz = ccz + Math.sin(a) * rad * 0.92;
        if (bz < -1080 + 190 && bz > -1080 - 190) continue; // strait band
        if (isBlockedForInfill(bx, bz, true)) continue;
        pushBlock(midBlocks, bx, bz, 17, 25, 13, 25, bSeed);
      }
    }

    // Tier 3 organized suburban quarters: each neighborhood has paved ring streets, a town ground pad, and cottages aligned neatly along streets (zero bare houses on grass!)
    const subQuarters: Array<[number, number, number]> = [
      [WORLD_LANDMARKS.southHamlet.x, WORLD_LANDMARKS.southHamlet.z, 195],
      [-1520, -260, 165],
      [740, 320, 175],
      [-710, -2340, 165],
      [-1680, 620, 160],
    ];
    for (const [qcx, qcz, qRad] of subQuarters) {
      const qy = getVisualTerrainHeight(qcx, qcz);
      if (qy < 4.5) continue;
      // Ring + cross streets are graph edges (see roadGraph.ts) rendered
      // by roadNetwork; houses below keep clear of them via the graph.
      const houseSlots = 22;
      for (let i = 0; i < houseSlots; i++) {
        bSeed++;
        const a = (i / houseSlots) * Math.PI * 2 + 0.14;
        // Alternate inner and outer side of the ring street so no house sits ON the street
        const rSlot = i % 2 === 0 ? qRad * 0.44 : qRad * 0.90;
        const bx = qcx + Math.cos(a) * rSlot;
        const bz = qcz + Math.sin(a) * rSlot;
        if (Math.hypot(bx - qcx, bz - qcz) > 22 && Math.abs(bx - qcx) < 16) continue;
        if (Math.abs(bz - qcz) < 16) continue;
        if (isBlockedForInfill(bx, bz, true)) continue;
        pushBlock(subBlocks, bx, bz, 10, 14, 6.0, 9.5, bSeed);
      }
    }

    const fillBlocks = (list: BlockSpec[], mat: THREE.Material, prefix: string) => {
      if (list.length === 0) return;
      const im = new THREE.InstancedMesh(unitBox, mat, list.length);
      im.castShadow = true;
      im.receiveShadow = true;
      list.forEach((b, i) => {
        dummy.position.set(b.x, b.y - 2.5, b.z);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(b.w, b.h + 2.5, b.d);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
        colliders.addBoxOriented(`${prefix}_${i}`, b.x, b.z, b.w * 0.5 + 0.6, b.d * 0.5 + 0.6, b.yaw, b.y - 3, b.y + b.h + 2.6);
      });
      im.instanceMatrix.needsUpdate = true;
      rawGroup.add(im);
    };
    fillBlocks(midBlocks, urbanMat, 'midcity_block');
    fillBlocks(subBlocks, urbanMat, 'suburb_home');
    // Roof caps for suburban homes only (mid-city keeps flat roofs with penthouse boxes above)
    const subRoofs = roofBlocks.slice(midBlocks.length);
    if (subRoofs.length > 0) {
      const rim = new THREE.InstancedMesh(unitBox, roofMat, subRoofs.length);
      rim.castShadow = true;
      rim.receiveShadow = true;
      subRoofs.forEach((b, i) => {
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(b.w, b.h, b.d);
        dummy.updateMatrix();
        rim.setMatrixAt(i, dummy.matrix);
      });
      rim.instanceMatrix.needsUpdate = true;
      rawGroup.add(rim);

      // Suburban yard garden trees beside homes (uses existing treeCrownPalette[0] = +1 instanced draw call)
      const yardTrees = subBlocks.filter((_, i) => i % 2 === 0);
      if (yardTrees.length > 0) {
        const yGeo = new THREE.IcosahedronGeometry(3.2, 0);
        const yInst = new THREE.InstancedMesh(yGeo, treeCrownPalette[0], yardTrees.length);
        yInst.receiveShadow = true;
        yardTrees.forEach((b, i) => {
          const ang = b.yaw + 0.8;
          const dist = Math.max(b.w, b.d) * 0.72 + 2.5;
          dummy.position.set(b.x + Math.cos(ang) * dist, b.y + 3.8, b.z + Math.sin(ang) * dist);
          dummy.rotation.set(0, ang, 0);
          const sc = 0.85 + hash1(i * 5.7) * 0.45;
          dummy.scale.setScalar(sc);
          dummy.updateMatrix();
          yInst.setMatrixAt(i, dummy.matrix);
        });
        yInst.instanceMatrix.needsUpdate = true;
        rawGroup.add(yInst);
      }
    }
  }

  // =========================================================================
  // 7. EXTRA VILLAGES: West Valley + Alpine chalets
  // =========================================================================
  {
    const addVillage = (
      vx: number, vz: number, count: number, rad: number,
      seedBase: number, idPrefix: string, chaletStyle: boolean,
    ) => {
      const vy = getVisualTerrainHeight(vx, vz);
      // Village square loop is a graph edge (see roadGraph.ts).
      for (let h = 0; h < count; h++) {
        const a = (h / count) * Math.PI * 2 + 0.3;
        const rr = rad * (0.55 + (h % 3) * 0.22);
        const hx = vx + Math.cos(a) * rr;
        const hz = vz + Math.sin(a) * rr;
        const hy = getVisualTerrainHeight(hx, hz);
        if (hy < 4.0 || isNearRailway(hx, hz, 28)) continue;
        if (isNearRoadGraph(hx, hz, 13, true)) continue; // off the village loop / through roads
        const cottage = buildToyHouse(
          12 + (h % 4),
          chaletStyle ? 10 + (h % 4) : 8 + (h % 4),
          11 + (h % 3),
          chaletStyle ? 0xe8dcc4 : WALL_PALETTE[(h + seedBase) % WALL_PALETTE.length],
          chaletStyle ? 0x6b4a32 : ROOF_PALETTE[(h + seedBase) % ROOF_PALETTE.length],
          winMat,
          h % 3 === 0,
          true,
        );
        cottage.position.set(hx, hy, hz);
        cottage.rotation.y = -a + Math.PI * 0.5;
        rawGroup.add(cottage);
        addGardenTree(hx + Math.cos(a) * 14, hz + Math.sin(a) * 14, 0.95, h + seedBase * 10);
        colliders.addBoxOriented(`${idPrefix}_${h}`, hx, hz, (12 + (h % 4)) * 0.5 + 0.6, (11 + (h % 3)) * 0.5 + 0.6, -a + Math.PI * 0.5, hy - 2, hy + (chaletStyle ? 10 + (h % 4) : 8 + (h % 4)) + 7);
      }
      addLampPost(rawGroup, vx + 30, vy, vz + 22, poleMat, winMat, streetLampPositions, true);
      addLampPost(rawGroup, vx - 30, vy, vz - 22, poleMat, winMat, streetLampPositions, true);
    };
    addVillage(WORLD_LANDMARKS.westValley.x, WORLD_LANDMARKS.westValley.z, 12, 130, 5, 'west_valley_house', false);
    addVillage(WORLD_LANDMARKS.alpineChalets.x, WORLD_LANDMARKS.alpineChalets.z, 9, 120, 9, 'alpine_chalet', true);
    addVillage(WORLD_LANDMARKS.nwVillage.x, WORLD_LANDMARKS.nwVillage.z, 11, 130, 13, 'nw_village_house', false);
    addVillage(WORLD_LANDMARKS.eastBayVillage.x, WORLD_LANDMARKS.eastBayVillage.z, 11, 130, 17, 'east_bay_house', false);
  }


  return { streetLampPositions, cityGlowCenters, extraSmokeStacks, skylineEmissiveMats };
}
