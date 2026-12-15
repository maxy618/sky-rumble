import * as THREE from 'three';
import { createToyMaterial } from '../render/toonPbrMaterial';
import { ColliderWorld } from './colliderWorld';

const texCache = new Map<string, THREE.CanvasTexture>();

function makeCanvasTex(
  key: string,
  size: number,
  repeatX: number,
  repeatY: number,
  draw: (ctx: CanvasRenderingContext2D, s: number) => void,
): THREE.CanvasTexture {
  const existing = texCache.get(key);
  if (existing) return existing;
  if (typeof document === 'undefined') {
    const fallback = new THREE.CanvasTexture({ width: 1, height: 1 } as unknown as TexImageSource);
    texCache.set(key, fallback);
    return fallback;
  }
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  texCache.set(key, tex);
  return tex;
}

export function getRoofShingleTex(): THREE.CanvasTexture {
  return makeCanvasTex('roof_shingles', 128, 3, 3, (ctx, s) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, s, s);
    const rows = 8;
    const cols = 6;
    const rh = s / rows;
    const cw = s / cols;
    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (cw * 0.5);
      for (let c = -1; c <= cols; c++) {
        const tone = 228 + ((r * 17 + c * 31) % 24);
        ctx.fillStyle = `rgb(${tone}, ${tone}, ${tone})`;
        ctx.fillRect(c * cw + offset + 1, r * rh + 1, cw - 2, rh - 2);
      }
      ctx.fillStyle = 'rgba(0,0,0,0.14)';
      ctx.fillRect(0, (r + 1) * rh - 2, s, 2);
    }
  });
}

export function getWoodPlankTex(): THREE.CanvasTexture {
  return makeCanvasTex('wood_planks', 128, 2, 2, (ctx, s) => {
    ctx.fillStyle = '#f8f8f8';
    ctx.fillRect(0, 0, s, s);
    const rows = 8;
    const rh = s / rows;
    for (let r = 0; r < rows; r++) {
      const shade = 236 + ((r * 19) % 18);
      ctx.fillStyle = `rgb(${shade}, ${shade}, ${shade})`;
      ctx.fillRect(0, r * rh, s, rh - 1.5);
      ctx.fillStyle = 'rgba(0,0,0,0.12)';
      ctx.fillRect(0, (r + 1) * rh - 1.5, s, 1.5);
    }
  });
}

export function getStoneWallTex(): THREE.CanvasTexture {
  return makeCanvasTex('stone_wall', 128, 3, 2, (ctx, s) => {
    ctx.fillStyle = '#d8d4cc';
    ctx.fillRect(0, 0, s, s);
    const rows = 6;
    const cols = 4;
    const rh = s / rows;
    const cw = s / cols;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * (cw * 0.5);
      for (let c = -1; c <= cols; c++) {
        const v = 212 + ((r * 23 + c * 37) % 36);
        ctx.fillStyle = `rgb(${v}, ${v - 4}, ${v - 10})`;
        ctx.fillRect(c * cw + off + 2, r * rh + 2, cw - 4, rh - 4);
      }
    }
  });
}

export function getRunwayAsphaltTex(): THREE.CanvasTexture {
  return makeCanvasTex('runway_asphalt', 256, 2, 26, (ctx, s) => {
    ctx.fillStyle = '#333942';
    ctx.fillRect(0, 0, s, s);
    // Crisp concrete expansion slabs
    ctx.strokeStyle = 'rgba(18, 22, 28, 0.45)';
    ctx.lineWidth = 2;
    for (let y = 0; y < s; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(s, y);
      ctx.stroke();
    }
    for (let x = 0; x < s; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, s);
      ctx.stroke();
    }
    // Subtle painted toy tarmac grain
    for (let i = 0; i < 420; i++) {
      const gx = (Math.sin(i * 19.3) * 0.5 + 0.5) * s;
      const gy = (Math.cos(i * 41.7) * 0.5 + 0.5) * s;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.06)';
      ctx.fillRect(gx, gy, 3, 3);
    }
  });
}

export function getApronConcreteTex(): THREE.CanvasTexture {
  return makeCanvasTex('apron_concrete', 256, 2, 30, (ctx, s) => {
    ctx.fillStyle = '#7d858f';
    ctx.fillRect(0, 0, s, s);
    // fine aggregate grain (no big slab grid — reads as poured concrete)
    for (let i = 0; i < 2600; i++) {
      const gx = (Math.sin(i * 12.9898) * 0.5 + 0.5) * s;
      const gy = (Math.cos(i * 78.233) * 0.5 + 0.5) * s;
      const v = i % 3;
      ctx.fillStyle = v === 0 ? 'rgba(255,255,255,0.05)' : v === 1 ? 'rgba(0,0,0,0.055)' : 'rgba(90,98,108,0.08)';
      ctx.fillRect(gx, gy, 2, 2);
    }
    // faint large tonal patches so the slab is not one flat tone
    for (let i = 0; i < 14; i++) {
      const px = (Math.sin(i * 39.7) * 0.5 + 0.5) * s;
      const py = (Math.cos(i * 17.3) * 0.5 + 0.5) * s;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(40,46,54,0.05)';
      ctx.beginPath();
      ctx.arc(px, py, 22 + (i % 4) * 9, 0, Math.PI * 2);
      ctx.fill();
    }
    // hairline expansion joints every 128px, very subtle
    ctx.strokeStyle = 'rgba(30,36,44,0.20)';
    ctx.lineWidth = 1;
    for (let y = 0; y <= s; y += 128) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(s, y); ctx.stroke(); }
    for (let x = 0; x <= s; x += 128) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, s); ctx.stroke(); }
  });
}

export function getSkyscraperArtDecoTex(): THREE.CanvasTexture {
  return makeCanvasTex('skyscraper_art_deco', 256, 2, 6, (ctx, s) => {
    ctx.fillStyle = '#cbb693';
    ctx.fillRect(0, 0, s, s);
    const cols = 6;
    const rows = 10;
    const cw = s / cols;
    const rh = s / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const tone = 196 + ((r * 13 + c * 29) % 30);
        ctx.fillStyle = `rgb(${tone}, ${tone - 22}, ${tone - 62})`;
        ctx.fillRect(c * cw + 2, r * rh + 2, cw - 4, rh - 4);
        // recessed dark window pane
        ctx.fillStyle = 'rgba(38,44,54,0.85)';
        ctx.fillRect(c * cw + cw * 0.28, r * rh + rh * 0.22, cw * 0.44, rh * 0.56);
        // stone lintel highlight
        ctx.fillStyle = 'rgba(255,244,214,0.5)';
        ctx.fillRect(c * cw + 3, r * rh + 2, cw - 6, 3);
      }
      // spandrel band between floors
      ctx.fillStyle = 'rgba(120,96,64,0.55)';
      ctx.fillRect(0, (r + 1) * rh - 3, s, 3);
    }
    // vertical piers
    ctx.fillStyle = 'rgba(146,118,78,0.6)';
    for (let c = 0; c <= cols; c++) ctx.fillRect(c * cw - 2, 0, 4, s);
  });
}

export function getSkyscraperGlassTex(): THREE.CanvasTexture {
  return makeCanvasTex('skyscraper_glass', 256, 3, 8, (ctx, s) => {
    ctx.fillStyle = '#5d7d94';
    ctx.fillRect(0, 0, s, s);
    const cols = 8;
    const rows = 12;
    const cw = s / cols;
    const rh = s / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const v = (r * 7 + c * 11) % 5;
        const tones = ['#7fa8c4', '#6d97b5', '#8db4cf', '#5f869f', '#749db8'];
        ctx.fillStyle = tones[v];
        ctx.fillRect(c * cw + 1, r * rh + 1, cw - 2, rh - 2);
        ctx.fillStyle = 'rgba(230,244,255,0.35)';
        ctx.fillRect(c * cw + 2, r * rh + 2, cw * 0.4, rh * 0.3);
      }
    }
    ctx.fillStyle = 'rgba(30,42,54,0.8)';
    for (let c = 0; c <= cols; c++) ctx.fillRect(c * cw - 1, 0, 2, s);
    for (let r = 0; r <= rows; r++) ctx.fillRect(0, r * rh - 1, s, 2);
  });
}

export function getUrbanFacadeTex(): THREE.CanvasTexture {
  return makeCanvasTex('urban_facade', 256, 2, 2, (ctx, s) => {
    ctx.fillStyle = '#d9c9a8';
    ctx.fillRect(0, 0, s, s);
    const cols = 5;
    const rows = 4;
    const cw = s / cols;
    const rh = s / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const tone = 205 + ((r * 17 + c * 23) % 26);
        ctx.fillStyle = `rgb(${tone}, ${tone - 18}, ${tone - 52})`;
        ctx.fillRect(c * cw + 3, r * rh + 3, cw - 6, rh - 6);
        ctx.fillStyle = 'rgba(44,52,64,0.85)';
        ctx.fillRect(c * cw + cw * 0.24, r * rh + rh * 0.2, cw * 0.52, rh * 0.6);
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.fillRect(c * cw + cw * 0.24, r * rh + rh * 0.2, cw * 0.52, 3);
      }
    }
    // ground-floor arcade shadow band
    ctx.fillStyle = 'rgba(70,58,40,0.5)';
    ctx.fillRect(0, s - 14, s, 14);
  });
}

export function getBuildingEmissiveTex(): THREE.CanvasTexture {
  return makeCanvasTex('building_emissive', 256, 2, 6, (ctx, s) => {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, s, s);
    let seed = 987654321;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const cols = 6;
    const rows = 10;
    const cw = s / cols;
    const rh = s / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (rand() < 0.42) continue;
        const warm = rand();
        ctx.fillStyle =
          warm < 0.75 ? 'rgba(255,196,110,0.95)' : warm < 0.9 ? 'rgba(255,224,160,0.95)' : 'rgba(190,220,255,0.9)';
        ctx.fillRect(c * cw + cw * 0.28, r * rh + rh * 0.22, cw * 0.44, rh * 0.56);
      }
    }
  });
}

/**
 * Clean 100% zero-skew symmetric gable roof centered at (x=0, y=0..ridgeHeight, z=-depth/2..+depth/2).
 */
export function createGableRoofGeometry(
  width: number,
  depth: number,
  ridgeHeight: number,
  overhang = 0.9,
): THREE.BufferGeometry {
  const hw = width * 0.5 + overhang;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(0, ridgeHeight);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: depth + overhang * 2,
    bevelEnabled: false,
    steps: 1,
  });
  geo.translate(0, 0, -(depth * 0.5 + overhang));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Clean 100% zero-skew classic 5-point gambrel barn roof extruded straight along Z.
 */
export function createGambrelBarnRoofGeometry(
  width: number,
  depth: number,
  ridgeHeight: number,
  overhang = 0.85,
): THREE.BufferGeometry {
  const hw = width * 0.5 + overhang;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(hw * 0.72, ridgeHeight * 0.58);
  shape.lineTo(0, ridgeHeight);
  shape.lineTo(-hw * 0.72, ridgeHeight * 0.58);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: depth + overhang * 2,
    bevelEnabled: false,
    steps: 1,
  });
  geo.translate(0, 0, -(depth * 0.5 + overhang));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a single merged post-and-rail pasture fence segment centered at x=0, y=0 (ground), z=0.
 */
export function createFenceSegmentGeometry(): THREE.BufferGeometry {
  const posts = [
    { x: -4.8, y: 1.05, z: 0, w: 0.42, h: 2.3, d: 0.42 },
    { x: 0, y: 1.05, z: 0, w: 0.42, h: 2.3, d: 0.42 },
    { x: 4.8, y: 1.05, z: 0, w: 0.42, h: 2.3, d: 0.42 },
    { x: 0, y: 1.55, z: 0, w: 10.6, h: 0.28, d: 0.22 },
    { x: 0, y: 0.88, z: 0, w: 10.6, h: 0.28, d: 0.22 },
  ];

  const posList: number[] = [];
  const normList: number[] = [];
  const uvList: number[] = [];
  const idxList: number[] = [];
  let vertOffset = 0;

  for (const part of posts) {
    const g = new THREE.BoxGeometry(part.w, part.h, part.d);
    g.translate(part.x, part.y, part.z);
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const u = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      posList.push(p.getX(i), p.getY(i), p.getZ(i));
      normList.push(n.getX(i), n.getY(i), n.getZ(i));
      uvList.push(u.getX(i), u.getY(i));
    }
    const idx = g.getIndex()!;
    for (let i = 0; i < idx.count; i++) {
      idxList.push(idx.getX(i) + vertOffset);
    }
    vertOffset += p.count;
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(posList, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normList, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvList, 2));
  out.setIndex(idxList);
  return out;
}

export function buildToyBarn(
  w: number,
  h: number,
  d: number,
  wallColor: number,
  roofColor: number,
  winMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const trimMat = createToyMaterial({ color: 0xf7f2e8, roughness: 0.55 });
  const stoneMat = createToyMaterial({ color: 0x8d8882, roughness: 0.86 });
  const wallMat = createToyMaterial({ color: wallColor, roughness: 0.62, map: getWoodPlankTex() });
  const roofMat = createToyMaterial({ color: roofColor, roughness: 0.54, map: getRoofShingleTex() });

  // Stone foundation extending -4m below grade so slopes never expose floating walls
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(w + 0.6, 5.2, d + 0.6), stoneMat);
  plinth.position.y = -1.6;
  plinth.receiveShadow = true;
  g.add(plinth);

  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
  body.position.y = h * 0.5;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  const roof = new THREE.Mesh(createGambrelBarnRoofGeometry(w, d, h * 0.68, 1.15), roofMat);
  roof.position.y = h - 0.1;
  roof.castShadow = true;
  roof.receiveShadow = true;
  g.add(roof);

  // White corner trim & X-braced front/rear double barn doors
  for (const zSign of [-1, 1]) {
    const doorBg = new THREE.Mesh(new THREE.BoxGeometry(w * 0.42, h * 0.62, 0.45), trimMat);
    doorBg.position.set(0, h * 0.32, zSign * (d * 0.5 + 0.08));
    g.add(doorBg);

    const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(w * 0.36, h * 0.56, 0.56), wallMat);
    doorPanel.position.set(0, h * 0.31, zSign * (d * 0.5 + 0.12));
    g.add(doorPanel);

    // Loft hay window
    const loft = new THREE.Mesh(new THREE.BoxGeometry(w * 0.22, h * 0.20, 0.45), winMat);
    loft.position.set(0, h * 0.96, zSign * (d * 0.5 + 0.08));
    g.add(loft);
  }

  // Side windows with crisp white frames
  for (const xSign of [-1, 1]) {
    for (const zOff of [-d * 0.24, d * 0.24]) {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.42, 2.5, 2.8), trimMat);
      frame.position.set(xSign * (w * 0.5 + 0.05), h * 0.55, zOff);
      g.add(frame);

      const pane = new THREE.Mesh(new THREE.BoxGeometry(0.48, 2.0, 2.2), winMat);
      pane.position.set(xSign * (w * 0.5 + 0.09), h * 0.55, zOff);
      g.add(pane);
    }
  }

  return g;
}

export function buildToySilo(radius: number, height: number): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = createToyMaterial({ color: 0xebe6da, roughness: 0.58 });
  const ringMat = createToyMaterial({ color: 0x8f9aa4, roughness: 0.45, metalness: 0.22 });
  const capMat = createToyMaterial({ color: 0xc2ccd6, roughness: 0.38, metalness: 0.26 });

  const body = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height + 3.5, 16), bodyMat);
  body.position.y = (height - 3.5) * 0.5;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  // Steel reinforcing bands flush around exact silo radius
  for (let b = 0; b < 3; b++) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(radius + 0.14, radius + 0.14, 0.42, 16), ringMat);
    band.position.y = 3.2 + b * (height * 0.28);
    g.add(band);
  }

  // Exact matching hemispherical dome cap (no gap!)
  const cap = new THREE.Mesh(
    new THREE.SphereGeometry(radius + 0.05, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
    capMat,
  );
  cap.position.y = height - 0.05;
  cap.castShadow = true;
  g.add(cap);

  return g;
}

export function buildToyHouse(
  w: number,
  h: number,
  d: number,
  wallColor: number,
  roofColor: number,
  winMat: THREE.Material,
  hasAwning = false,
  hasChimney = true,
): THREE.Group {
  const g = new THREE.Group();
  const stoneMat = createToyMaterial({ color: 0x8d867e, roughness: 0.85 });
  const trimMat = createToyMaterial({ color: 0xf9f5eb, roughness: 0.55 });
  const doorMat = createToyMaterial({ color: 0x6f4326, roughness: 0.72 });
  const wallMat = createToyMaterial({ color: wallColor, roughness: 0.65 });
  const roofMat = createToyMaterial({ color: roofColor, roughness: 0.52, map: getRoofShingleTex() });

  // Deep foundation plinth extending -3.5m underground
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(w + 0.5, 4.5, d + 0.5), stoneMat);
  plinth.position.y = -1.35;
  plinth.receiveShadow = true;
  g.add(plinth);

  const walls = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
  walls.position.y = h * 0.5;
  walls.castShadow = true;
  walls.receiveShadow = true;
  g.add(walls);

  const roofH = Math.max(3.6, w * 0.44);
  const roof = new THREE.Mesh(createGableRoofGeometry(w, d, roofH, 0.95), roofMat);
  roof.position.y = h - 0.08;
  roof.castShadow = true;
  roof.receiveShadow = true;
  g.add(roof);

  if (hasChimney) {
    const chim = new THREE.Mesh(
      new THREE.BoxGeometry(1.7, roofH * 0.75 + 1.8, 1.7),
      createToyMaterial({ color: 0xb65442, roughness: 0.8 }),
    );
    chim.position.set(w * 0.25, h + roofH * 0.55, -d * 0.22);
    chim.castShadow = true;
    g.add(chim);
  }

  // Front Door
  const door = new THREE.Mesh(new THREE.BoxGeometry(2.1, 3.6, 0.35), doorMat);
  door.position.set(0, 1.8, d * 0.5 + 0.08);
  g.add(door);

  if (hasAwning) {
    const awning = new THREE.Mesh(
      new THREE.BoxGeometry(w * 0.76, 0.45, 2.2),
      createToyMaterial({ color: roofColor === 0xd9483b ? 0x2b7de9 : 0xd9483b, roughness: 0.55 }),
    );
    awning.position.set(0, 3.85, d * 0.5 + 1.0);
    awning.rotation.x = 0.25;
    g.add(awning);
  }

  // Framed windows on all 4 sides
  for (const zSign of [-1, 1]) {
    for (const xOff of [-w * 0.28, w * 0.28]) {
      const f = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.3, 0.34), trimMat);
      f.position.set(xOff, h * 0.62, zSign * (d * 0.5 + 0.04));
      g.add(f);
      const p = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.8, 0.40), winMat);
      p.position.set(xOff, h * 0.62, zSign * (d * 0.5 + 0.07));
      g.add(p);
    }
  }
  for (const xSign of [-1, 1]) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(0.34, 2.3, 2.2), trimMat);
    f.position.set(xSign * (w * 0.5 + 0.04), h * 0.60, 0);
    g.add(f);
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.40, 1.8, 1.7), winMat);
    p.position.set(xSign * (w * 0.5 + 0.07), h * 0.60, 0);
    g.add(p);
  }

  return g;
}

export function buildCastleLandmark(
  x: number,
  y: number,
  z: number,
  colliders: ColliderWorld,
): THREE.Group {
  const cg = new THREE.Group();
  cg.position.set(x, y, z);

  const stoneMat = createToyMaterial({ color: 0xc2b8aa, roughness: 0.82, map: getStoneWallTex() });
  const roofMat = createToyMaterial({ color: 0xd94436, roughness: 0.5, map: getRoofShingleTex() });
  const darkMat = createToyMaterial({ color: 0x3b4450, roughness: 0.7 });

  // Outer curtain walls
  const wallBox = new THREE.Mesh(new THREE.BoxGeometry(44, 18, 44), stoneMat);
  wallBox.position.y = 6;
  wallBox.castShadow = true;
  wallBox.receiveShadow = true;
  cg.add(wallBox);

  // Central tall keep tower
  const keep = new THREE.Mesh(new THREE.BoxGeometry(18, 34, 18), stoneMat);
  keep.position.y = 14;
  keep.castShadow = true;
  cg.add(keep);

  const keepRoof = new THREE.Mesh(createGableRoofGeometry(18, 18, 10, 1.1), roofMat);
  keepRoof.position.y = 30.8;
  keepRoof.castShadow = true;
  cg.add(keepRoof);

  // 4 Corner turrets
  const corners: Array<[number, number]> = [
    [-21, -21],
    [21, -21],
    [-21, 21],
    [21, 21],
  ];
  for (const [tx, tz] of corners) {
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 5.2, 26, 12), stoneMat);
    turret.position.set(tx, 10, tz);
    turret.castShadow = true;
    cg.add(turret);

    const tCap = new THREE.Mesh(new THREE.ConeGeometry(5.8, 9, 12), roofMat);
    tCap.position.set(tx, 27.5, tz);
    tCap.castShadow = true;
    cg.add(tCap);
  }

  // Arched wooden gate
  const gate = new THREE.Mesh(new THREE.BoxGeometry(8, 11, 2), darkMat);
  gate.position.set(0, 5.5, -22.2);
  cg.add(gate);

  // Flagpole + red banner on keep summit
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 12, 6), darkMat);
  pole.position.set(0, 45, 0);
  cg.add(pole);
  const banner = new THREE.Mesh(new THREE.BoxGeometry(6.5, 3.2, 0.3), roofMat);
  banner.position.set(3.4, 49, 0);
  cg.add(banner);

  colliders.addBox({
    id: 'southern_castle_outer',
    minX: x - 22.5,
    maxX: x + 22.5,
    minY: y - 4,
    maxY: y + 16,
    minZ: z - 22.5,
    maxZ: z + 22.5,
    kind: 'building',
  });
  colliders.addBox({
    id: 'southern_castle_keep',
    minX: x - 9.5,
    maxX: x + 9.5,
    minY: y + 10,
    maxY: y + 41,
    minZ: z - 9.5,
    maxZ: z + 9.5,
    kind: 'building',
  });
  corners.forEach(([tx, tz], ti) => {
    colliders.addCylinder(`southern_castle_turret_${ti}`, x + tx, z + tz, 5.2, y - 2, y + 32, 'building');
  });

  return cg;
}

/**
 * Grounded Arch Bridge: anchors into both shorelines with sloped stone approach ramps,
 * 4 full-depth piers (-8m to deck), upper steel arch + vertical suspender cables, and colliders.
 */
export function buildGroundedArchBridge(
  id: string,
  cx: number,
  cz: number,
  length: number,
  deckY: number,
  rotY: number,
  getTerrainY: (x: number, z: number) => number,
  colliders: ColliderWorld,
  lampMat: THREE.Material,
): THREE.Group {
  const bGroup = new THREE.Group();
  bGroup.position.set(cx, 0, cz);
  bGroup.rotation.y = rotY;

  const stoneMat = createToyMaterial({ color: 0xd8cfc2, roughness: 0.72, map: getStoneWallTex() });
  const roadMat = createToyMaterial({ color: 0x4b535e, roughness: 0.88 });
  const steelMat = createToyMaterial({ color: 0xd9483b, roughness: 0.44 });

  // Main deck
  const deck = new THREE.Mesh(new THREE.BoxGeometry(length, 4.4, 22), stoneMat);
  deck.position.y = deckY;
  deck.castShadow = true;
  deck.receiveShadow = true;
  bGroup.add(deck);

  const deckRoad = new THREE.Mesh(new THREE.BoxGeometry(length - 2, 0.35, 16), roadMat);
  deckRoad.position.y = deckY + 2.25;
  deckRoad.receiveShadow = true;
  bGroup.add(deckRoad);

  // Side parapets & bridge lamps
  for (const sz of [-9.8, 9.8]) {
    const curb = new THREE.Mesh(new THREE.BoxGeometry(length, 1.8, 1.4), stoneMat);
    curb.position.set(0, deckY + 2.9, sz);
    bGroup.add(curb);
  }
  for (let lx = -length * 0.4; lx <= length * 0.4; lx += length * 0.2) {
    for (const sz of [-9.8, 9.8]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.3, 6.5, 6), steelMat);
      post.position.set(lx, deckY + 6.5, sz);
      bGroup.add(post);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.65, 8, 6), lampMat);
      bulb.position.set(lx, deckY + 9.8, sz);
      bGroup.add(bulb);
    }
  }

  // Twin full-depth piers at both deck edges (center lane clear underneath),
  // reaching safely from seabed (-8m) flush to deck underside
  const pierOffsets = [-length * 0.46, -length * 0.24, length * 0.24, length * 0.46];
  for (const px of pierOffsets) {
    const ph = deckY + 8;
    for (const pzOff of [-8.5, 8.5]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(16, ph, 7), stoneMat);
      pillar.position.set(px, ph * 0.5 - 8, pzOff);
      pillar.castShadow = true;
      pillar.receiveShadow = true;
      bGroup.add(pillar);
    }
  }

  // Central high steel arch + vertical suspender cables strictly above the deck
  const archR = length * 0.26;
  const archSpan = new THREE.Mesh(new THREE.TorusGeometry(archR, 3.2, 8, 28, Math.PI), steelMat);
  archSpan.position.set(0, deckY + 1.8, 0);
  archSpan.castShadow = true;
  bGroup.add(archSpan);

  for (let i = -3; i <= 3; i++) {
    const xOff = i * (archR * 0.24);
    const cableH = Math.sqrt(Math.max(0, archR * archR - xOff * xOff)) + 1.5;
    if (cableH > 3) {
      for (const sz of [-8.8, 8.8]) {
        const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, cableH, 6), steelMat);
        cable.position.set(xOff, deckY + 1.8 + cableH * 0.5, sz);
        bGroup.add(cable);
      }
    }
  }

  // Grounded stone approach ramps sloping cleanly down into exact shoreline terrain on BOTH ends!
  const alongX = Math.abs(rotY) < 0.1;
  for (const dir of [-1, 1]) {
    const endLocalX = dir * (length * 0.5);
    const rampLen = 74;
    const midLocalX = endLocalX + dir * (rampLen * 0.5);
    const farWorldX = alongX ? cx + endLocalX + dir * rampLen : cx;
    const farWorldZ = alongX ? cz : cz - (endLocalX + dir * rampLen);
    const farGroundY = Math.max(0, getTerrainY(farWorldX, farWorldZ));

    const abutmentH = Math.max(8, deckY - farGroundY + 6);
    const abutment = new THREE.Mesh(new THREE.BoxGeometry(18, abutmentH + 8, 24), stoneMat);
    abutment.position.set(endLocalX, deckY - (abutmentH + 8) * 0.5 + 1.5, 0);
    abutment.castShadow = true;
    bGroup.add(abutment);

    const dropY = deckY - farGroundY;
    const slopeAng = Math.atan2(dropY, rampLen);
    const rampHyp = Math.hypot(rampLen, dropY);
    const ramp = new THREE.Mesh(new THREE.BoxGeometry(rampHyp + 4, 4.4, 21), stoneMat);
    ramp.position.set(midLocalX, (deckY + farGroundY) * 0.5, 0);
    ramp.rotation.z = dir > 0 ? -slopeAng : slopeAng;
    ramp.castShadow = true;
    ramp.receiveShadow = true;
    bGroup.add(ramp);
  }

  // Colliders aligned along bridge axis
  if (alongX) {
    colliders.addBox({
      id: `${id}_deck`,
      minX: cx - length * 0.52,
      maxX: cx + length * 0.52,
      minY: deckY - 2.4,
      maxY: deckY + 3.2,
      minZ: cz - 11,
      maxZ: cz + 11,
      kind: 'bridge',
    });
    for (const px of pierOffsets) {
      for (const pzOff of [-8.5, 8.5]) {
        colliders.addBox({
          id: `${id}_pillar_${px}_${pzOff < 0 ? 'l' : 'r'}`,
          minX: cx + px - 8,
          maxX: cx + px + 8,
          minY: -6,
          maxY: deckY + 2,
          minZ: cz + pzOff - 3.5,
          maxZ: cz + pzOff + 3.5,
          kind: 'bridge',
        });
      }
    }
  } else {
    colliders.addBox({
      id: `${id}_deck`,
      minX: cx - 11,
      maxX: cx + 11,
      minY: deckY - 2.4,
      maxY: deckY + 3.2,
      minZ: cz - length * 0.52,
      maxZ: cz + length * 0.52,
      kind: 'bridge',
    });
    for (const pz of pierOffsets) {
      for (const pxOff of [-8.5, 8.5]) {
        colliders.addBox({
          id: `${id}_pillar_${pz}_${pxOff < 0 ? 'l' : 'r'}`,
          minX: cx + pxOff - 3.5,
          maxX: cx + pxOff + 3.5,
          minY: -6,
          maxY: deckY + 2,
          minZ: cz - pz - 8,
          maxZ: cz - pz + 8,
          kind: 'bridge',
        });
      }
    }
  }

  return bGroup;
}

/**
 * Multi-arch Alpine Canyon Viaduct spanning cliff-to-cliff cleanly at high elevation.
 */
export function buildCanyonViaduct(
  id: string,
  cx: number,
  cz: number,
  length: number,
  deckY: number,
  colliders: ColliderWorld,
): THREE.Group {
  const vg = new THREE.Group();
  vg.position.set(cx, 0, cz);

  const stoneMat = createToyMaterial({ color: 0xd9cfc0, roughness: 0.78, map: getStoneWallTex() });
  const trimMat = createToyMaterial({ color: 0xb8503c, roughness: 0.52 });
  const roadMat = createToyMaterial({ color: 0x4b535e, roughness: 0.88 });

  const deck = new THREE.Mesh(new THREE.BoxGeometry(length, 5.2, 22), stoneMat);
  deck.position.y = deckY;
  deck.castShadow = true;
  deck.receiveShadow = true;
  vg.add(deck);

  const road = new THREE.Mesh(new THREE.BoxGeometry(length, 0.4, 16), roadMat);
  road.position.y = deckY + 2.65;
  vg.add(road);

  for (const sz of [-10.2, 10.2]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(length, 2.0, 1.4), trimMat);
    rail.position.set(0, deckY + 3.5, sz);
    vg.add(rail);
  }

  // 6 twin stone piers (one at each deck edge, center lane clear to drive/fly
  // under) reaching from seabed -8m flush up to deck underside + 5 stone arches
  const bays = 5;
  const baySpan = length / bays;
  for (let i = 0; i <= bays; i++) {
    const px = -length * 0.5 + i * baySpan;
    const ph = deckY + 8;
    for (const pzOff of [-8.5, 8.5]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(15, ph, 7), stoneMat);
      pier.position.set(px, ph * 0.5 - 8, pzOff);
      pier.castShadow = true;
      pier.receiveShadow = true;
      vg.add(pier);
    }

    if (i < bays) {
      const arch = new THREE.Mesh(
        new THREE.TorusGeometry(baySpan * 0.44, 4.2, 8, 16, Math.PI),
        stoneMat,
      );
      arch.position.set(px + baySpan * 0.5, deckY - baySpan * 0.44 - 1.5, 0);
      arch.scale.set(1, 0.9, 2.4);
      vg.add(arch);
    }

    for (const pzOff of [-8.5, 8.5]) {
      colliders.addBox({
        id: `${id}_pier_${i}_${pzOff < 0 ? 'l' : 'r'}`,
        minX: cx + px - 7.5,
        maxX: cx + px + 7.5,
        minY: -6,
        maxY: deckY + 3,
        minZ: cz + pzOff - 3.5,
        maxZ: cz + pzOff + 3.5,
        kind: 'bridge',
      });
    }
  }

  colliders.addBox({
    id: `${id}_deck`,
    minX: cx - length * 0.5,
    maxX: cx + length * 0.5,
    minY: deckY - 3,
    maxY: deckY + 3.8,
    minZ: cz - 11,
    maxZ: cz + 11,
    kind: 'bridge',
  });

  return vg;
}

/**
 * Hydroelectric Dam + Mountain Reservoir Lake + Spillway Waterfall.
 */
export function buildHydroDam(
  cx: number,
  cz: number,
  colliders: ColliderWorld,
): THREE.Group {
  const dg = new THREE.Group();
  const wallMat = createToyMaterial({ color: 0xd8dce0, roughness: 0.72 });
  const trimMat = createToyMaterial({ color: 0x3b4856, roughness: 0.65 });
  const foamMat = new THREE.MeshBasicMaterial({ color: 0xe6f9ff, transparent: true, opacity: 0.75 });
  const lakeMat = createToyMaterial({ color: 0x26b4cf, roughness: 0.16, metalness: 0.08 });

  // Massive wall-to-wall concrete dam anchored cleanly into canyon cliffs
  const damWall = new THREE.Mesh(new THREE.BoxGeometry(360, 64, 34), wallMat);
  damWall.position.set(cx, 24, cz);
  damWall.castShadow = true;
  damWall.receiveShadow = true;
  dg.add(damWall);

  const crestRoad = new THREE.Mesh(new THREE.BoxGeometry(364, 3.2, 38), trimMat);
  crestRoad.position.set(cx, 56.5, cz);
  dg.add(crestRoad);

  // Spillway chutes & waterfall mist
  for (let s = -2; s <= 2; s++) {
    const sx = cx + s * 46;
    const chute = new THREE.Mesh(new THREE.BoxGeometry(22, 54, 8), foamMat);
    chute.position.set(sx, 24, cz - 19);
    chute.rotation.x = 0.22;
    dg.add(chute);
  }

  // Turbine powerhouse at dam toe
  const powerHouse = new THREE.Mesh(new THREE.BoxGeometry(110, 18, 28), wallMat);
  powerHouse.position.set(cx, 7, cz - 32);
  powerHouse.castShadow = true;
  dg.add(powerHouse);

  // Elevated Mountain Reservoir Lake cradled naturally inside canyon walls (y = 48m)
  const lake = new THREE.Mesh(new THREE.CircleGeometry(195, 24), lakeMat);
  lake.rotation.x = -Math.PI / 2;
  lake.scale.set(0.62, 1.08, 1);
  lake.position.set(cx, 48, cz + 230);
  lake.receiveShadow = true;
  dg.add(lake);

  colliders.addBox({
    id: 'hydro_dam_wall',
    minX: cx - 180,
    maxX: cx + 180,
    minY: -4,
    maxY: 58,
    minZ: cz - 20,
    maxZ: cz + 18,
    kind: 'building',
  });

  return dg;
}

/**
 * Snowy Peak Astronomical Observatory with rotating dome.
 */
export function buildObservatory(
  x: number,
  y: number,
  z: number,
  colliders: ColliderWorld,
): { group: THREE.Group; dome: THREE.Group } {
  const og = new THREE.Group();
  og.position.set(x, y, z);

  const stoneMat = createToyMaterial({ color: 0xe6e1d6, roughness: 0.72 });
  const metalMat = createToyMaterial({ color: 0xc8d2dc, roughness: 0.34, metalness: 0.25 });
  const darkMat = createToyMaterial({ color: 0x2c3540, roughness: 0.6 });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(16, 19, 18, 16), stoneMat);
  base.position.y = 6;
  base.castShadow = true;
  base.receiveShadow = true;
  og.add(base);

  const domeGroup = new THREE.Group();
  domeGroup.position.y = 14.5;
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(15.2, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
    metalMat,
  );
  dome.castShadow = true;
  domeGroup.add(dome);

  const scope = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.6, 15, 10), darkMat);
  scope.rotation.z = -0.65;
  scope.position.set(9, 7, 0);
  domeGroup.add(scope);
  og.add(domeGroup);

  colliders.addCylinder('alpine_observatory', x, z, 15.6, y - 3, y + 29.5, 'building');

  return { group: og, dome: domeGroup };
}

/**
 * Southeastern Industrial Fuel Refinery & Tank Farm.
 */
export function buildRefinery(
  cx: number,
  y: number,
  cz: number,
  winMat: THREE.Material,
  colliders: ColliderWorld,
): THREE.Group {
  const rg = new THREE.Group();
  rg.position.set(cx, y, cz);

  const tankMat = createToyMaterial({ color: 0xf0f2f5, roughness: 0.48 });
  const accentMat = createToyMaterial({ color: 0xd9483b, roughness: 0.48 });
  const steelMat = createToyMaterial({ color: 0x6e7884, roughness: 0.52 });

  // 4 Large Cylindrical Fuel Storage Tanks
  for (let t = 0; t < 4; t++) {
    const tx = -54 + (t % 2) * 34;
    const tz = -34 + Math.floor(t / 2) * 34;
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(12, 12, 16, 18), t === 1 ? accentMat : tankMat);
    tank.position.set(tx, 7.5, tz);
    tank.castShadow = true;
    tank.receiveShadow = true;
    rg.add(tank);
  }

  // 2 Spherical Gas Hortonspheres on legs
  for (let s = 0; s < 2; s++) {
    const sx = -2;
    const sz = -30 + s * 52;
    const sph = new THREE.Mesh(new THREE.SphereGeometry(10, 14, 10), tankMat);
    sph.position.set(sx, 14, sz);
    sph.castShadow = true;
    rg.add(sph);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(6, 8, 8, 8), steelMat);
    base.position.set(sx, 4, sz);
    rg.add(base);
  }

  // Tall Red-and-White Striped Smokestacks
  for (let c = 0; c < 2; c++) {
    const sx = 125;
    const sz = -18 + c * 32;
    for (let seg = 0; seg < 4; seg++) {
      const stack = new THREE.Mesh(
        new THREE.CylinderGeometry(2.6 - seg * 0.25, 2.9 - seg * 0.25, 11, 10),
        seg % 2 === 0 ? accentMat : tankMat,
      );
      stack.position.set(sx, 5 + seg * 11, sz);
      stack.castShadow = true;
      rg.add(stack);
    }
  }

  const depot = buildToyHouse(26, 11, 18, 0xd8dce2, 0x3b5875, winMat, false, false);
  depot.position.set(-38, 0, 42);
  rg.add(depot);

  for (let t = 0; t < 4; t++) {
    const tx = -54 + (t % 2) * 34;
    const tz = -34 + Math.floor(t / 2) * 34;
    colliders.addCylinder(`refinery_tank_${t}`, cx + tx, cz + tz, 12.0, y - 1, y + 15.5, 'building');
  }
  for (let s = 0; s < 2; s++) {
    const sz = -30 + s * 52;
    colliders.addCylinder(`refinery_sphere_${s}`, cx - 2, cz + sz, 10.0, y - 1, y + 24.0, 'building');
  }
  colliders.addBox({
    id: 'refinery_depot',
    minX: cx - 51,
    maxX: cx - 25,
    minY: y - 1,
    maxY: y + 14,
    minZ: cz + 33,
    maxZ: cz + 51,
    kind: 'building',
  });
  for (let c = 0; c < 2; c++) {
    const sz = -18 + c * 32;
    colliders.addCylinder(`refinery_stack_${c}`, cx + 125, cz + sz, 2.8, y - 1, y + 44.0, 'building');
  }

  return rg;
}

/**
 * Offshore Toy Aircraft Carrier (landable flight deck!) + Escort Destroyers.
 */
export function buildAircraftCarrier(
  cx: number,
  cz: number,
  colliders: ColliderWorld,
): { group: THREE.Group; radar: THREE.Group } {
  const cg = new THREE.Group();
  cg.position.set(cx, 0, cz);

  const hullMat = createToyMaterial({ color: 0x4b5563, roughness: 0.7 });
  const deckMat = createToyMaterial({ color: 0x363d47, roughness: 0.88 });
  const whiteMat = createToyMaterial({ color: 0xeef1f5, roughness: 0.8 });
  const accentMat = createToyMaterial({ color: 0xd94436, roughness: 0.55 });

  // Hull + overhanging flight deck
  const hull = new THREE.Mesh(new THREE.BoxGeometry(28, 12, 168), hullMat);
  hull.position.set(0, 4.5, 0);
  hull.castShadow = true;
  cg.add(hull);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(36, 2.2, 190), deckMat);
  deck.position.set(0, 11.2, 0);
  deck.receiveShadow = true;
  deck.castShadow = true;
  cg.add(deck);

  // Centerline stripe + bow numbers
  for (let z = -78; z <= 78; z += 18) {
    const dash = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.1, 10), whiteMat);
    dash.position.set(0, 12.36, z);
    cg.add(dash);
  }

  // Starboard Control Island & Radar
  const island = new THREE.Mesh(new THREE.BoxGeometry(8, 14, 28), hullMat);
  island.position.set(13, 18.5, -10);
  island.castShadow = true;
  cg.add(island);

  const bridge = new THREE.Mesh(new THREE.BoxGeometry(9.5, 4.5, 16), accentMat);
  bridge.position.set(13, 25, -14);
  cg.add(bridge);

  const radarPivot = new THREE.Group();
  radarPivot.position.set(13, 29, -14);
  const dish = new THREE.Mesh(new THREE.BoxGeometry(6.5, 1.5, 0.8), whiteMat);
  radarPivot.add(dish);
  cg.add(radarPivot);

  // 2 Escort Destroyers flanking carrier
  for (const [dx, dz] of [[-78, -45], [82, 55]]) {
    const dh = new THREE.Mesh(new THREE.BoxGeometry(10, 6.5, 64), hullMat);
    dh.position.set(dx, 2.5, dz);
    dh.castShadow = true;
    cg.add(dh);
    const dc = new THREE.Mesh(new THREE.BoxGeometry(7, 7, 18), whiteMat);
    dc.position.set(dx, 8, dz - 6);
    dc.castShadow = true;
    cg.add(dc);
  }

  colliders.addBox({
    id: 'carrier_hull',
    minX: cx - 18,
    maxX: cx + 18,
    minY: 0,
    maxY: 12.3,
    minZ: cz - 95,
    maxZ: cz + 95,
    kind: 'bridge',
  });
  colliders.addBox({
    id: 'carrier_island',
    minX: cx + 8,
    maxX: cx + 18,
    minY: 12,
    maxY: 30,
    minZ: cz - 24,
    maxZ: cz + 4,
    kind: 'building',
  });

  return { group: cg, radar: radarPivot };
}

/**
 * Central Industrial Factory City: brick sawtooth-roof manufacturing halls,
 * tall striped smokestacks, gantry cranes, rail freight yard, coal silos & avenues.
 */
export function buildIndustrialCity(
  cx: number,
  y: number,
  cz: number,
  winMat: THREE.Material,
  colliders: ColliderWorld,
): THREE.Group {
  const ig = new THREE.Group();
  ig.position.set(cx, y, cz);

  const brickMat = createToyMaterial({ color: 0xb85b46, roughness: 0.78 });
  const darkBrickMat = createToyMaterial({ color: 0x8f4636, roughness: 0.8 });
  const steelMat = createToyMaterial({ color: 0x5c6876, roughness: 0.55 });
  const hallMat = createToyMaterial({ color: 0xbec7d1, roughness: 0.52 });
  const gantryMat = createToyMaterial({ color: 0xf0ad24, roughness: 0.48 });
  const whiteMat = createToyMaterial({ color: 0xf4f2ec, roughness: 0.45 });
  const redMat = createToyMaterial({ color: 0xd93829, roughness: 0.48 });

  // (Factory boulevards removed: the downtown avenue grid from the road
  // graph already provides the paved corridors here — the old interior
  // boxes duplicated them and cut through the halls.)

  // 4 Sawtooth-Roof Brick Factory Halls positioned neatly outside Central Factory Square Plaza
  // Halls sit in the four sub-blocks around the old central square, kept
  // clear of the avenue grid (x=140/420, z=-340/-110) that frames the site.
  // Local coords relative to the industrial landmark (285,-225). Halls sit
  // in the x 140..420 / z -340..-110 block, clear of every avenue edge.
  const halls: Array<[number, number, number, number, number]> = [
    [-85, -70, 82, 16, 48],
    [-85, 65, 82, 16, 48],
    [80, -70, 74, 18, 46],
    [80, 60, 74, 19, 46],
  ];
  halls.forEach(([hx, hz, hw, hh, hd], idx) => {
    const body = new THREE.Mesh(new THREE.BoxGeometry(hw, hh, hd), idx % 2 === 0 ? brickMat : darkBrickMat);
    body.position.set(hx, hh * 0.5 - 1.0, hz);
    body.castShadow = true;
    body.receiveShadow = true;
    ig.add(body);

    // Sawtooth skylight bays
    const bays = 4;
    const bayW = hw / bays;
    for (let b = 0; b < bays; b++) {
      const bx = hx - hw * 0.5 + (b + 0.5) * bayW;
      const roof = new THREE.Mesh(createGableRoofGeometry(bayW * 0.94, hd - 2, 5.2, 0.2), steelMat);
      roof.position.set(bx, hh - 1.0, hz);
      roof.castShadow = true;
      ig.add(roof);
    }

    // Lit factory clerestory strips
    for (const sz of [-1, 1]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(hw * 0.86, 3.2, 0.5), winMat);
      win.position.set(hx, hh * 0.62, hz + sz * (hd * 0.5 + 0.1));
      ig.add(win);
    }

    colliders.addBox({
      id: `factory_hall_${idx}`,
      minX: cx + hx - hw * 0.5,
      maxX: cx + hx + hw * 0.5,
      minY: y - 2,
      maxY: y + hh + 5,
      minZ: cz + hz - hd * 0.5,
      maxZ: cz + hz + hd * 0.5,
      kind: 'building',
    });
  });

  // 3 Tall Red-and-White Striped Smokestacks (62 m tall!)
  const stacks: Array<[number, number]> = [
    [-10, -210],
    [95, -210],
    [205, -195],
  ];
  stacks.forEach(([sx, sz], idx) => {
    for (let seg = 0; seg < 6; seg++) {
      const cyl = new THREE.Mesh(
        new THREE.CylinderGeometry(3.4 - seg * 0.28, 3.8 - seg * 0.28, 10.5, 10),
        seg % 2 === 0 ? brickMat : seg === 5 ? redMat : whiteMat,
      );
      cyl.position.set(sx, 4.5 + seg * 10.2, sz);
      cyl.castShadow = true;
      ig.add(cyl);
    }
    colliders.addCylinder(`factory_stack_${idx}`, cx + sx, cz + sz, 3.6, y - 2, y + 62, 'building');
  });

  // Twin Yellow Overhead Gantry Cranes over Steel Freight Yard (120, -40)
  for (let g = 0; g < 2; g++) {
    const gx = 120 + g * 38;
    const gz = -40;
    for (const sx of [-12, 12]) {
      for (const sz of [-24, 24]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(2.2, 24, 2.2), gantryMat);
        leg.position.set(gx + sx, 12, gz + sz);
        leg.castShadow = true;
        ig.add(leg);
      }
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(28, 3.2, 54), gantryMat);
    bridge.position.set(gx, 24, gz);
    bridge.castShadow = true;
    ig.add(bridge);
    colliders.addBox({
      id: `factory_gantry_${g}`,
      minX: cx + gx - 14,
      maxX: cx + gx + 14,
      minY: y + 18,
      maxY: y + 26,
      minZ: cz + gz - 27,
      maxZ: cz + gz + 27,
      kind: 'building',
    });
  }

  // Water Tower & 2 Storage Silos at Industrial Core (-210, 0)
  const wtLegs = new THREE.Mesh(new THREE.CylinderGeometry(5, 7, 26, 8), steelMat);
  wtLegs.position.set(-210, 13, 180);
  ig.add(wtLegs);
  const wtTank = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 8.5, 10, 12), hallMat);
  wtTank.position.set(-210, 30, 180);
  wtTank.castShadow = true;
  ig.add(wtTank);
  const wtRoof = new THREE.Mesh(new THREE.ConeGeometry(9.4, 5.5, 12), redMat);
  wtRoof.position.set(-210, 37.5, 180);
  ig.add(wtRoof);
  colliders.addCylinder('factory_water_tower_stem', cx - 210, cz + 180, 6.5, y, y + 25, 'building');
  colliders.addCylinder('factory_water_tower_tank', cx - 210, cz + 180, 8.6, y + 25, y + 39, 'building');

  // Brick Workers' Apartment Blocks framing west edge of Industrial District
  for (let b = 0; b < 4; b++) {
    const bx = -225;
    const bz = -165 + b * 75;
    const apt = buildToyHouse(22, 16, 26, b % 2 === 0 ? 0xd99e7e : 0xe5d3b5, 0x3b4d5e, winMat, false, true);
    apt.position.set(bx, 0, bz);
    ig.add(apt);
    colliders.addBox({
      id: `factory_apt_${b}`,
      minX: cx + bx - 11.5,
      maxX: cx + bx + 11.5,
      minY: y - 2,
      maxY: y + 24,
      minZ: cz + bz - 13.5,
      maxZ: cz + bz + 13.5,
      kind: 'building',
    });
  }

  return ig;
}
