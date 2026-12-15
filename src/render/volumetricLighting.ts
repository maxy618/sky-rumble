import * as THREE from 'three';
import { QualityPreset } from '../input/settings';
import { clamp } from '../physics/math';
import { AIRFIELDS, WORLD_LANDMARKS, getVisualTerrainHeight } from '../world/islandTerrain';
import { AtmosphereTheme } from './skyAtmosphere';

const MAX_SHAFTS = 64;
const MAX_LAMP_CONES = 220;

const SHAFT_VERTEX_SHADER = `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    mat4 worldInst = modelMatrix;
    #ifdef USE_INSTANCING
      worldInst = modelMatrix * instanceMatrix;
    #endif
    vec4 wp = worldInst * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vec4 mvPos = viewMatrix * wp;
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(mat3(viewMatrix * worldInst) * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const SHAFT_FRAGMENT_SHADER = `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTime;
  uniform float uNearFadeStart;
  uniform float uNearFadeEnd;
  uniform float uFarFadeStart;
  uniform float uFarFadeEnd;
  uniform float uBottomFade;
  uniform vec3 uSunDir;
  uniform float uMieBoost;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying vec3 vWorldPos;

  void main() {
    vec3 n = normalize(vNormalView);
    vec3 v = normalize(vViewPos);
    float fresnel = pow(max(1e-4, abs(dot(n, v))), 3.4); // soft core only: pow1.9 made giant pillars
    float vFade = smoothstep(0.0, uBottomFade, vUv.y) * smoothstep(1.0, 0.35, vUv.y);
    float dist = length(vViewPos);
    float nearFade = smoothstep(uNearFadeStart, uNearFadeEnd, dist);
    float farFade = smoothstep(uFarFadeStart, uFarFadeEnd, dist);
    float striation = 0.92 + 0.08 * sin(vUv.x * 18.849 + vUv.y * 5.0 - uTime * 0.35) * cos(vUv.x * 12.566 - vUv.y * 3.0);
    float mie = 1.0 + uMieBoost * pow(max(1e-4, dot(normalize(vWorldPos - cameraPosition), normalize(uSunDir))), 3.0);
    float alpha = fresnel * vFade * nearFade * farFade * striation * mie * uOpacity;
    if (alpha < 0.002) discard;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

const GLOW_VERTEX_SHADER = `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  void main() {
    vUv = uv;
    mat4 worldInst = modelMatrix;
    #ifdef USE_INSTANCING
      worldInst = modelMatrix * instanceMatrix;
    #endif
    vec4 mvPos = viewMatrix * worldInst * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(mat3(viewMatrix * worldInst) * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const GLOW_FRAGMENT_SHADER = `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  void main() {
    float horizonMask = smoothstep(0.5, 0.92, vUv.y);
    float centerSoft = pow(max(1e-4, abs(dot(normalize(vNormalView), normalize(vViewPos)))), 1.4);
    float alpha = horizonMask * centerSoft * uOpacity;
    if (alpha < 0.002) discard;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

interface SearchlightAnchor {
  x: number;
  y: number;
  z: number;
  phase: number;
  speed: number;
  tiltRad: number;
}

const WARM_RAY_TINT = new THREE.Color(0xffe8ba);

function makeShaftMaterial(
  colorHex: number,
  nearStart: number,
  nearEnd: number,
  farStart: number,
  farEnd: number,
  bottomFade = 0.25,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: false,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: 0 },
      uTime: { value: 0 },
      uNearFadeStart: { value: nearStart },
      uNearFadeEnd: { value: nearEnd },
      uFarFadeStart: { value: farStart },
      uFarFadeEnd: { value: farEnd },
      uBottomFade: { value: bottomFade },
      uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.5).normalize() },
      uMieBoost: { value: 0.0 },
    },
    vertexShader: SHAFT_VERTEX_SHADER,
    fragmentShader: SHAFT_FRAGMENT_SHADER,
  });
}

/**
 * Zero-FBO volumetric atmosphere lighting system (<= 4 draw calls total):
 * 1. Sun / Moon Fresnel-soft god-ray shafts snapped to a 460 m camera grid
 * 2. Sweeping night searchlights at all 4 airfields + major city landmarks
 * 3. Warm downward night street-lamp light cones (High preset)
 * 4. Distant city sky-glow domes
 */
export class VolumetricLightingSystem {
  private readonly shaftsInst: THREE.InstancedMesh;
  private readonly shaftsMat: THREE.ShaderMaterial;

  private readonly searchlightsInst: THREE.InstancedMesh;
  private readonly searchlightsMat: THREE.ShaderMaterial;
  private readonly searchlightAnchors: SearchlightAnchor[] = [];

  private readonly lampConesInst: THREE.InstancedMesh;
  private readonly lampConesMat: THREE.ShaderMaterial;
  private readonly lampConeCount: number;

  private readonly cityGlowInst: THREE.InstancedMesh;
  private readonly cityGlowMat: THREE.ShaderMaterial;
  private readonly cityGlowCount: number;

  private quality: QualityPreset = 'high';
  private elapsed = 0;

  private readonly tmpDummy = new THREE.Object3D();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpColor = new THREE.Color();

  constructor(
    scene: THREE.Scene,
    streetLampPositions: Array<{ x: number; y: number; z: number }>,
    cityGlowCenters: Array<{ x: number; y: number; z: number; radius: number }>,
  ) {
    // 1. Sun / Moon God-Ray Shafts (open-ended tapered cylinders oriented toward sun/moon)
    const shaftGeo = new THREE.CylinderGeometry(34, 108, 1250, 10, 1, true);
    this.shaftsMat = makeShaftMaterial(0xffe2ab, 45, 180, 3400, 1400, 0.25);
    this.shaftsInst = new THREE.InstancedMesh(shaftGeo, this.shaftsMat, MAX_SHAFTS);
    this.shaftsInst.frustumCulled = false;
    this.shaftsInst.renderOrder = 4;
    scene.add(this.shaftsInst);

    // 2. Night Searchlights (15 sweeping beams: 2 per airfield + 7 landmark beams)
    for (const af of AIRFIELDS) {
      const zMid = (af.minZ + af.maxZ) * 0.5;
      for (const offset of [-320, 320]) {
        const sx = af.cx + (af.apronMinX > af.cx ? -48 : 48);
        const sz = zMid + offset;
        this.searchlightAnchors.push({
          x: sx,
          y: af.elevation + 0.5,
          z: sz,
          phase: this.searchlightAnchors.length * 1.37,
          speed: 0.42 + (this.searchlightAnchors.length % 3) * 0.08,
          tiltRad: 0.34,
        });
      }
    }
    const landmarkBeams: Array<[number, number]> = [
      [WORLD_LANDMARKS.grandSpire.x - 45, WORLD_LANDMARKS.grandSpire.z - 25],
      [WORLD_LANDMARKS.grandSpire.x + 45, WORLD_LANDMARKS.grandSpire.z + 25],
      [WORLD_LANDMARKS.harbor.x - 45, WORLD_LANDMARKS.harbor.z - 40],
      [WORLD_LANDMARKS.harbor.x + 45, WORLD_LANDMARKS.harbor.z + 40],
      [WORLD_LANDMARKS.northern.x - 40, WORLD_LANDMARKS.northern.z - 30],
      [WORLD_LANDMARKS.northern.x + 40, WORLD_LANDMARKS.northern.z + 30],
      [WORLD_LANDMARKS.lighthouse.x, WORLD_LANDMARKS.lighthouse.z],
    ];
    for (const [lx, lz] of landmarkBeams) {
      this.searchlightAnchors.push({
        x: lx,
        y: getVisualTerrainHeight(lx, lz) + 2,
        z: lz,
        phase: this.searchlightAnchors.length * 1.15,
        speed: 0.38 + (this.searchlightAnchors.length % 4) * 0.07,
        tiltRad: 0.28,
      });
    }

    const searchGeo = new THREE.CylinderGeometry(30, 3.0, 640, 10, 1, true);
    searchGeo.translate(0, 320, 0); // Pivot at ground projector
    this.searchlightsMat = makeShaftMaterial(0xd6ecff, 12, 60, 4800, 1800, 0.08);
    this.searchlightsInst = new THREE.InstancedMesh(
      searchGeo,
      this.searchlightsMat,
      this.searchlightAnchors.length,
    );
    this.searchlightsInst.frustumCulled = false;
    this.searchlightsInst.renderOrder = 4;
    scene.add(this.searchlightsInst);

    // 3. Night Street-Lamp Cones (evenly sampled up to 220 lamps, High preset only)
    const sampledLamps: Array<{ x: number; y: number; z: number }> = [];
    if (streetLampPositions.length > 0) {
      const step = Math.max(1, Math.floor(streetLampPositions.length / MAX_LAMP_CONES));
      for (let i = 0; i < streetLampPositions.length && sampledLamps.length < MAX_LAMP_CONES; i += step) {
        sampledLamps.push(streetLampPositions[i]);
      }
    }
    this.lampConeCount = sampledLamps.length;
    const lampGeo = new THREE.CylinderGeometry(1.1, 7.2, 11.5, 8, 1, true);
    this.lampConesMat = makeShaftMaterial(0xffc978, 4, 18, 1300, 450, 0.12);
    this.lampConesInst = new THREE.InstancedMesh(lampGeo, this.lampConesMat, Math.max(1, this.lampConeCount));
    this.lampConesInst.count = this.lampConeCount;
    this.lampConesInst.frustumCulled = false;
    this.lampConesInst.renderOrder = 3;
    for (let i = 0; i < this.lampConeCount; i++) {
      const lp = sampledLamps[i];
      this.tmpDummy.position.set(lp.x, lp.y + 5.6, lp.z);
      this.tmpDummy.rotation.set(0, 0, 0);
      this.tmpDummy.scale.setScalar(1);
      this.tmpDummy.updateMatrix();
      this.lampConesInst.setMatrixAt(i, this.tmpDummy.matrix);
    }
    this.lampConesInst.instanceMatrix.needsUpdate = true;
    scene.add(this.lampConesInst);

    // 4. Night City Sky-Glow Domes (warm atmospheric haze over urban districts)
    this.cityGlowCount = cityGlowCenters.length;
    const glowGeo = new THREE.SphereGeometry(1, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5);
    this.cityGlowMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      fog: false,
      toneMapped: false,
      uniforms: {
        uColor: { value: new THREE.Color(0xffb45a) },
        uOpacity: { value: 0 },
      },
      vertexShader: GLOW_VERTEX_SHADER,
      fragmentShader: GLOW_FRAGMENT_SHADER,
    });
    this.cityGlowInst = new THREE.InstancedMesh(glowGeo, this.cityGlowMat, Math.max(1, this.cityGlowCount));
    this.cityGlowInst.count = this.cityGlowCount;
    this.cityGlowInst.frustumCulled = false;
    this.cityGlowInst.renderOrder = 2;
    for (let i = 0; i < this.cityGlowCount; i++) {
      const cg = cityGlowCenters[i];
      this.tmpDummy.position.set(cg.x, cg.y - 10, cg.z);
      this.tmpDummy.rotation.set(0, 0, 0);
      this.tmpDummy.scale.set(cg.radius, cg.radius * 0.48, cg.radius);
      this.tmpDummy.updateMatrix();
      this.cityGlowInst.setMatrixAt(i, this.tmpDummy.matrix);
    }
    this.cityGlowInst.instanceMatrix.needsUpdate = true;
    scene.add(this.cityGlowInst);
  }

  public setQuality(quality: QualityPreset): void {
    this.quality = quality;
    this.shaftsInst.count = quality === 'high' ? 48 : quality === 'medium' ? 24 : 0;
    this.shaftsInst.visible = quality !== 'low';
    this.searchlightsInst.visible = quality !== 'low';
    this.lampConesInst.visible = quality === 'high' && this.lampConeCount > 0;
  }

  public update(dt: number, camera: THREE.Camera, theme: AtmosphereTheme, overcast: number): void {
    this.elapsed += dt;
    const weatherFade = 1 - clamp(overcast * 0.88, 0, 0.94);

    // 1. Sun / Moon god-ray shafts snapped to 420 m grid cells around camera XZ
    // Kept VERY subtle: low opacity only. Tall bright cylinders with strong
    // striation read as hard vertical streaks across the whole sky
    // (playtester blocker) — near-flat striation + low opacity fixes it.
    const shaftCount = this.quality === 'high' ? 48 : this.quality === 'medium' ? 24 : 0;
    const isDaySun = theme.sunDir.y > -0.06;
    const activeCelestial = isDaySun ? theme.sunDir : theme.moonDir;
    const baseStrength = isDaySun ? theme.godRayStrength : Math.max(theme.godRayStrength, theme.nightFactor * 0.30);
    const highSunAtten = isDaySun ? 1.0 - clamp((activeCelestial.y - 0.35) / 0.55, 0, 0.58) : 1.0;
    // Day shafts disabled: tall additive cylinders read as hard vertical
    // streaks across the whole sky at dawn/sunset (playtester blocker,
    // confirmed by A/B screenshots). Sun glow sprite + disc + bloom carry
    // the sun; shafts remain only as faint moonlight at night.
    const shaftOpacity = clamp(baseStrength * highSunAtten * weatherFade * (isDaySun ? 0.0 : 0.075), 0, 0.10);

    this.shaftsInst.visible = shaftCount > 0 && shaftOpacity > 0.004 && activeCelestial.y > -0.05;
    if (this.shaftsInst.visible) {
      this.shaftsInst.count = shaftCount;
      this.shaftsMat.uniforms.uTime.value = this.elapsed;
      this.shaftsMat.uniforms.uOpacity.value = shaftOpacity;
      this.shaftsMat.uniforms.uSunDir.value.copy(activeCelestial).normalize();
      this.shaftsMat.uniforms.uMieBoost.value = isDaySun ? 0.95 : 0.35;
      if (isDaySun) {
        this.tmpColor.copy(theme.sunColor);
        this.shaftsMat.uniforms.uColor.value.copy(this.tmpColor).lerp(WARM_RAY_TINT, 0.22);
      } else {
        this.shaftsMat.uniforms.uColor.value.setHex(0x9dc0ff);
      }

      this.tmpDir.copy(activeCelestial).normalize();
      this.tmpQuat.setFromUnitVectors(this.tmpUp, this.tmpDir);

      const cellSize = 420;
      const baseCellX = Math.round(camera.position.x / cellSize);
      const baseCellZ = Math.round(camera.position.z / cellSize);

      let placed = 0;
      const ringRadius = 4;
      for (let gx = -ringRadius; gx <= ringRadius && placed < shaftCount; gx++) {
        for (let gz = -ringRadius; gz <= ringRadius && placed < shaftCount; gz++) {
          const cx = baseCellX + gx;
          const cz = baseCellZ + gz;
          const seed = Math.sin(cx * 127.1 + cz * 311.7) * 43758.5453;
          const h1 = seed - Math.floor(seed);
          const h2 = Math.sin(seed * 1.7 + 9.2);
          const h3 = h2 - Math.floor(h2);
          if (h1 < 0.20) continue;

          const wx = cx * cellSize + (h1 - 0.5) * cellSize * 0.72;
          const wz = cz * cellSize + (h3 - 0.5) * cellSize * 0.72;
          const wy = 240 + h1 * 180;
          const scaleW = 0.75 + h3 * 0.75;
          const scaleLen = 0.82 + h1 * 0.45;

          this.tmpDummy.position.set(wx, wy, wz);
          this.tmpDummy.quaternion.copy(this.tmpQuat);
          this.tmpDummy.scale.set(scaleW, scaleLen, scaleW);
          this.tmpDummy.updateMatrix();
          this.shaftsInst.setMatrixAt(placed++, this.tmpDummy.matrix);
        }
      }
      this.shaftsInst.count = placed;
      this.shaftsInst.instanceMatrix.needsUpdate = true;
    }

    // 2. Night Searchlights — true night only. At dawn/dusk (nightFactor
    // 0.35-0.40) sweeping beams read as stray vertical streaks in a bright
    // sky (playtester blocker), so they arm only once it is properly dark.
    const night = theme.nightFactor;
    const searchVis = this.quality !== 'low' && night > 0.55;
    this.searchlightsInst.visible = searchVis;
    if (searchVis) {
      this.searchlightsMat.uniforms.uTime.value = this.elapsed;
      this.searchlightsMat.uniforms.uOpacity.value = clamp((night - 0.55) * 0.5 * weatherFade, 0, 0.15);
      for (let i = 0; i < this.searchlightAnchors.length; i++) {
        const a = this.searchlightAnchors[i];
        const yaw = this.elapsed * a.speed + a.phase;
        const tilt = a.tiltRad + Math.sin(this.elapsed * 0.7 + a.phase) * 0.16;
        this.tmpDummy.position.set(a.x, a.y, a.z);
        this.tmpDummy.rotation.set(Math.cos(yaw) * tilt, yaw * 0.35, Math.sin(yaw) * tilt);
        this.tmpDummy.scale.setScalar(1);
        this.tmpDummy.updateMatrix();
        this.searchlightsInst.setMatrixAt(i, this.tmpDummy.matrix);
      }
      this.searchlightsInst.instanceMatrix.needsUpdate = true;
    }

    // 3. Night Street-Lamp Cones
    const lampVis = this.quality === 'high' && this.lampConeCount > 0 && night > 0.20;
    this.lampConesInst.visible = lampVis;
    if (lampVis) {
      this.lampConesMat.uniforms.uTime.value = this.elapsed;
      this.lampConesMat.uniforms.uOpacity.value = clamp((night - 0.2) * 0.22 * (1 - overcast * 0.35), 0, 0.18);
    }

    // 4. Night City Sky-Glow Domes
    const glowVis = this.cityGlowCount > 0 && night > 0.15;
    this.cityGlowInst.visible = glowVis;
    if (glowVis) {
      this.cityGlowMat.uniforms.uOpacity.value = clamp((night - 0.15) * 0.20 * (1 - overcast * 0.25), 0, 0.18);
    }
  }
}
