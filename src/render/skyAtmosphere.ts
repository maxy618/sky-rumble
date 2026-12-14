import * as THREE from 'three';
import { QualityPreset } from '../input/settings';
import { TimeOfDay } from '../input/settings';
import { clamp, lerp } from '../physics/math';
import { WeatherState } from './weather';

export interface AtmosphereTheme {
  topColor: THREE.Color;
  midColor: THREE.Color;
  horizonColor: THREE.Color;
  fogColor: THREE.Color;
  fogDensity: number;
  sunDir: THREE.Vector3;
  moonDir: THREE.Vector3;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  godRayStrength: number;
  cloudTint: THREE.Color;
  nightFactor: number;
}

interface SkyKeyframe {
  hour: number;
  top: number;
  mid: number;
  horizon: number;
  fog: number;
  fogDensity: number;
  lightCol: number;
  lightInt: number;
  hemiSky: number;
  hemiGround: number;
  hemiInt: number;
  godRay: number;
  cloud: number;
  night: number;
}

const KEYFRAMES: readonly SkyKeyframe[] = [
  {
    hour: 0.0,
    top: 0x030714,
    mid: 0x08132a,
    horizon: 0x11203e,
    fog: 0x0b152a,
    fogDensity: 0.00023,
    lightCol: 0x82acfa,
    lightInt: 0.58,
    hemiSky: 0x263b66,
    hemiGround: 0x0a0f1c,
    hemiInt: 0.36,
    godRay: 0.24,
    cloud: 0x2a3b5c,
    night: 1.0,
  },
  {
    hour: 5.75,
    top: 0x2c4882,
    mid: 0xd9808a,
    horizon: 0xffb778,
    fog: 0xf4ae84,
    fogDensity: 0.00021,
    lightCol: 0xffc088,
    lightInt: 1.95,
    hemiSky: 0xffc2a3,
    hemiGround: 0x4c4854,
    hemiInt: 0.84,
    godRay: 0.88,
    cloud: 0xffdcc8,
    night: 0.35,
  },
  {
    hour: 9.5,
    top: 0x2474d6,
    mid: 0x5ea9f2,
    horizon: 0xb6e4ff,
    fog: 0xa2dafc,
    fogDensity: 0.00016,
    lightCol: 0xfff6e2,
    lightInt: 2.35,
    hemiSky: 0xc4ecff,
    hemiGround: 0x6a9458,
    hemiInt: 1.12,
    godRay: 0.45,
    cloud: 0xffffff,
    night: 0.0,
  },
  {
    hour: 13.5,
    top: 0x1c6cd1,
    mid: 0x53a4f0,
    horizon: 0xbce6ff,
    fog: 0xa7ddfc,
    fogDensity: 0.00015,
    lightCol: 0xfff9ea,
    lightInt: 2.45,
    hemiSky: 0xcceeff,
    hemiGround: 0x709a5c,
    hemiInt: 1.16,
    godRay: 0.42,
    cloud: 0xffffff,
    night: 0.0,
  },
  {
    hour: 18.5,
    top: 0x2d3770,
    mid: 0xc46d7b,
    horizon: 0xff9f59,
    fog: 0xf6a472,
    fogDensity: 0.00022,
    lightCol: 0xffb468,
    lightInt: 2.65,
    hemiSky: 0xffb58a,
    hemiGround: 0x4b3b4e,
    hemiInt: 0.85,
    godRay: 1.0,
    cloud: 0xffd2b3,
    night: 0.40,
  },
  {
    hour: 20.3,
    top: 0x050a18,
    mid: 0x0b1834,
    horizon: 0x16294f,
    fog: 0x0f1c36,
    fogDensity: 0.00023,
    lightCol: 0x86aef8,
    lightInt: 0.62,
    hemiSky: 0x2b416e,
    hemiGround: 0x0c1120,
    hemiInt: 0.39,
    godRay: 0.25,
    cloud: 0x314366,
    night: 0.96,
  },
];

export const TIME_PRESET_HOURS: Record<Exclude<TimeOfDay, 'cycle'>, number> = {
  dawn: 5.85,
  day: 12.8,
  sunset: 18.45,
  night: 23.0,
};

function createAtmosphereContainer(): AtmosphereTheme {
  return {
    topColor: new THREE.Color(),
    midColor: new THREE.Color(),
    horizonColor: new THREE.Color(),
    fogColor: new THREE.Color(),
    fogDensity: 0.00016,
    sunDir: new THREE.Vector3(0, 1, 0),
    moonDir: new THREE.Vector3(0, -1, 0),
    sunColor: new THREE.Color(),
    sunIntensity: 2.35,
    hemiSky: new THREE.Color(),
    hemiGround: new THREE.Color(),
    hemiIntensity: 0.95,
    godRayStrength: 0.24,
    cloudTint: new THREE.Color(),
    nightFactor: 0,
  };
}

const TMP_COL_A = new THREE.Color();
const TMP_COL_B = new THREE.Color();

export function computeCelestialDirections(
  hour: number,
  outSun?: THREE.Vector3,
  outMoon?: THREE.Vector3,
): { sunDir: THREE.Vector3; moonDir: THREE.Vector3 } {
  const h = ((hour % 24) + 24) % 24;
  const sunAngle = ((h - 6.0) / 24.0) * Math.PI * 2;
  const sunX = Math.cos(sunAngle);
  const sunY = Math.sin(sunAngle) * 0.86;
  const sunZ = -0.35 - Math.sin(sunAngle * 0.5) * 0.45;
  const sunDir = (outSun ?? new THREE.Vector3()).set(sunX, sunY, sunZ).normalize();

  const moonAngle = sunAngle + Math.PI;
  const moonDir = (outMoon ?? new THREE.Vector3())
    .set(Math.cos(moonAngle) * 0.85, Math.sin(moonAngle) * 0.72, -0.55)
    .normalize();

  return { sunDir, moonDir };
}

export function evaluateAtmosphereAtHour(hour: number, target?: AtmosphereTheme): AtmosphereTheme {
  const out = target ?? createAtmosphereContainer();
  const h = ((hour % 24) + 24) % 24;
  let k0 = KEYFRAMES[KEYFRAMES.length - 1];
  let k1 = KEYFRAMES[0];
  let span = 24 - k0.hour + k1.hour;
  let elapsed = h >= k0.hour ? h - k0.hour : 24 - k0.hour + h;

  for (let i = 0; i < KEYFRAMES.length - 1; i++) {
    if (h >= KEYFRAMES[i].hour && h < KEYFRAMES[i + 1].hour) {
      k0 = KEYFRAMES[i];
      k1 = KEYFRAMES[i + 1];
      span = k1.hour - k0.hour;
      elapsed = h - k0.hour;
      break;
    }
  }

  const t = clamp(elapsed / Math.max(0.001, span), 0, 1);
  const s = t * t * (3 - 2 * t);
  const cMix = (dest: THREE.Color, a: number, b: number) => {
    dest.setHex(a).lerp(TMP_COL_B.setHex(b), s);
  };

  computeCelestialDirections(h, out.sunDir, out.moonDir);
  cMix(out.topColor, k0.top, k1.top);
  cMix(out.midColor, k0.mid, k1.mid);
  cMix(out.horizonColor, k0.horizon, k1.horizon);
  cMix(out.fogColor, k0.fog, k1.fog);
  out.fogDensity = lerp(k0.fogDensity, k1.fogDensity, s);
  cMix(out.sunColor, k0.lightCol, k1.lightCol);
  out.sunIntensity = lerp(k0.lightInt, k1.lightInt, s);
  cMix(out.hemiSky, k0.hemiSky, k1.hemiSky);
  cMix(out.hemiGround, k0.hemiGround, k1.hemiGround);
  out.hemiIntensity = lerp(k0.hemiInt, k1.hemiInt, s);
  out.godRayStrength = lerp(k0.godRay, k1.godRay, s);
  cMix(out.cloudTint, k0.cloud, k1.cloud);
  out.nightFactor = lerp(k0.night, k1.night, s);

  return out;
}

interface CloudCluster {
  x: number;
  y: number;
  z: number;
  speed: number;
  scale: number;
}

const CLOUD_PUFF_OFFSETS: readonly [number, number, number, number][] = [
  [0, 0, 0, 1.3],
  [1.2, -0.2, 0.3, 0.95],
  [-1.2, -0.25, -0.2, 0.9],
  [0.5, 0.35, -0.6, 0.85],
  [-0.6, 0.25, 0.65, 0.8],
  [0.1, -0.3, 0.1, 1.05],
];

export class SkyAtmosphere {
  public currentTheme: AtmosphereTheme = evaluateAtmosphereAtHour(10.5);
  public currentMode: TimeOfDay = 'cycle';
  public hour = 10.5;
  public readonly cycleSpeedHoursPerSec = 0.11;

  private skyDome: THREE.Mesh;
  private skyUniforms: {
    uTopColor: { value: THREE.Color };
    uMidColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uMoonDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uNightFactor: { value: number };
    uGodRayStrength: { value: number };
    uOvercast: { value: number };
    uLightning: { value: number };
    uTime: { value: number };
    uRtxMode: { value: number };
  };

  private cloudMesh: THREE.InstancedMesh;
  private cloudMat: THREE.MeshLambertMaterial;
  private clouds: CloudCluster[] = [];
  /** Smoothed 0..1 presence inside cloud volume at the sampled point (immersion whiteout). */
  public cloudImmersion = 0;
  private readonly cloudDensityCol = new THREE.Color();
  private readonly baseFogColor = new THREE.Color();
  private readonly baseFogDensity = { value: 0.00015 };
  private fogOverrideActive = false;
  private readonly cloudPuffCount = 300;
  private readonly cloudSunDirUniform = { value: new THREE.Vector3(0.4, 0.8, -0.3) };
  private readonly cloudSunColorUniform = { value: new THREE.Color(0xfff4dd) };
  private activeQuality: QualityPreset = 'high';
  private lastOvercastScale = 1.0;
  private lastAppliedHour = -999;
  private lastAppliedOvercast = -1;
  private lastAppliedLightning = -1;
  private cloudUpdateAccum = 0;

  // Pre-allocated scratch math objects (0 per-frame GC allocations!)
  private readonly tmpDummy = new THREE.Object3D();
  private readonly tmpStormHemi = new THREE.Color();
  private readonly tmpStormFog = new THREE.Color();
  private readonly tmpStormCloud = new THREE.Color();
  private readonly tmpNightLerp = new THREE.Color();
  private readonly tmpFlashCol = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.skyUniforms = {
      uTopColor: { value: this.currentTheme.topColor.clone() },
      uMidColor: { value: this.currentTheme.midColor.clone() },
      uHorizonColor: { value: this.currentTheme.horizonColor.clone() },
      uSunDir: { value: this.currentTheme.sunDir.clone() },
      uMoonDir: { value: this.currentTheme.moonDir.clone() },
      uSunColor: { value: this.currentTheme.sunColor.clone() },
      uNightFactor: { value: 0 },
      uGodRayStrength: { value: 0.24 },
      uOvercast: { value: 0 },
      uLightning: { value: 0 },
      uTime: { value: 0 },
      uRtxMode: { value: 0 },
    };

    const skyGeo = new THREE.SphereGeometry(10800, 36, 24);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      clipping: false,
      uniforms: this.skyUniforms,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uTopColor;
        uniform vec3 uMidColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uSunDir;
        uniform vec3 uMoonDir;
        uniform vec3 uSunColor;
        uniform float uNightFactor;
        uniform float uGodRayStrength;
        uniform float uOvercast;
        uniform float uLightning;
        uniform float uTime;
        uniform float uRtxMode;
        varying vec3 vDir;

        float hash31(vec3 p) {
          p = fract(p * vec3(443.897, 441.423, 437.195));
          p += dot(p, p.yzx + 19.19);
          return fract((p.x + p.y) * p.z);
        }

        void main() {
          vec3 dir = normalize(vDir);
          vec3 sDir = normalize(uSunDir);
          vec3 mDir = normalize(uMoonDir);

          float h = clamp(dir.y, 0.0, 1.0);
          vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.26, h));
          col = mix(col, uTopColor, smoothstep(0.20, 0.86, h));

          // Rayleigh/Mie horizon haze band blends land/ocean into sky with zero harsh seam
          float horizonBand = pow(max(1e-4, 1.0 - h), 5.5);
          col = mix(col, uHorizonColor * 1.06, horizonBand * 0.42);

          vec3 stormSky = mix(vec3(0.32, 0.39, 0.47), vec3(0.08, 0.11, 0.17), uNightFactor);
          col = mix(col, stormSky, uOvercast * 0.85);

          float clearVis = 1.0 - smoothstep(0.28, 0.90, uOvercast);

          if (sDir.y > -0.15) {
            float sunDot = dot(dir, sDir);
            float sunPosDot = max(1e-4, sunDot);
            float sunHorizonFade = smoothstep(-0.14, 0.06, sDir.y);

            col += uSunColor * pow(sunPosDot, 7.0) * 0.36 * sunHorizonFade * (1.0 - uOvercast * 0.82);

            // Crepuscular radial sun rays in upper/horizon sky (0 extra post-FX cost!)
            vec3 refUp = abs(sDir.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
            vec3 sRight = normalize(cross(refUp, sDir));
            vec3 sUp = cross(sDir, sRight);
            float ang = atan(dot(dir, sUp), dot(dir, sRight));
            float rayPattern = 0.5 + 0.5 * sin(ang * 7.0 + uTime * 0.12) * cos(ang * 4.0 - 0.6);
            float rayCone = pow(sunPosDot, 4.5) * (1.0 - smoothstep(0.991, 0.999, sunDot));
            float rtxRayScale = uRtxMode > 0.5 ? 1.45 : 1.0;
            col += uSunColor * rayPattern * rayCone * uGodRayStrength * 0.42 * rtxRayScale * sunHorizonFade * clearVis;

            if (uRtxMode > 0.5) {
              col += uSunColor * (pow(sunPosDot, 42.0) * 0.85 + pow(sunPosDot, 10.0) * 0.14) * sunHorizonFade * clearVis;
            }

            float sunDisc = smoothstep(0.9985, 0.9992, sunDot) * sunHorizonFade * clearVis;
            col = mix(col, uSunColor * (uRtxMode > 0.5 ? 4.4 : 1.65), sunDisc);
          }

          if (uNightFactor > 0.20) {
            float nightAlpha = smoothstep(0.20, 0.85, uNightFactor) * clearVis;

            vec3 starCell = floor(dir * 260.0);
            float starRand = hash31(starCell);
            if (starRand > 0.993 && dir.y > 0.04) {
              vec3 cellCenter = normalize(starCell + 0.5);
              float starDist = length(dir - cellCenter) * 260.0;
              float twinkle = 0.65 + 0.35 * sin(uTime * 2.5 + starRand * 40.0);
              float starBright = smoothstep(0.32, 0.05, starDist) * smoothstep(0.04, 0.22, dir.y) * twinkle;
              col += vec3(0.86, 0.93, 1.0) * starBright * 0.95 * nightAlpha;
            }

            if (mDir.y > -0.10) {
              float moonDot = dot(dir, mDir);
              float moonPosDot = max(1e-4, moonDot);
              float moonFade = smoothstep(-0.08, 0.06, mDir.y) * nightAlpha;

              col += vec3(0.55, 0.72, 0.98) * pow(moonPosDot, 42.0) * (uRtxMode > 0.5 ? 0.65 : 0.30) * moonFade;

              float moonDisc = smoothstep(0.99875, 0.99915, moonDot) * moonFade;
              if (moonDisc > 0.001) {
                vec3 mRefUp = abs(mDir.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
                vec3 mRight = normalize(cross(mRefUp, mDir));
                vec3 mUp = cross(mDir, mRight);
                vec2 mUv = vec2(dot(dir, mRight), dot(dir, mUp)) / 0.045;
                float crater =
                  smoothstep(0.45, 0.1, length(mUv - vec2(-0.22, 0.18))) * 0.14 +
                  smoothstep(0.35, 0.08, length(mUv - vec2(0.28, -0.15))) * 0.11 +
                  smoothstep(0.26, 0.06, length(mUv - vec2(0.05, 0.32))) * 0.09;
                vec3 moonCol = vec3(0.95, 0.97, 1.0) * (uRtxMode > 0.5 ? 2.2 : 1.08 - crater);
                col = mix(col, moonCol, moonDisc);
              }
            }
          }

          col += vec3(0.65, 0.78, 1.0) * uLightning * (0.35 + 0.45 * (1.0 - h));

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyDome = new THREE.Mesh(skyGeo, skyMat);
    this.skyDome.frustumCulled = false;
    scene.add(this.skyDome);

    // 80-tri crisp low-poly rounded puff shaded with fast Lambert + silver-lining backlit scattering.
    // Near-fade dissolves puffs smoothly before camera enters them (zero visible interior!).
    const puffGeo = new THREE.IcosahedronGeometry(1, 1);
    this.cloudMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      transparent: true,
    });
    this.cloudMat.onBeforeCompile = (shader) => {
      shader.uniforms.uCloudSunDir = this.cloudSunDirUniform;
      shader.uniforms.uCloudSunColor = this.cloudSunColorUniform;
      shader.vertexShader =
        'varying float vCloudViewZ;\nvarying vec3 vCloudWorldNormal;\nvarying vec3 vCloudViewDir;\n' +
        shader.vertexShader.replace(
          '#include <project_vertex>',
          `#include <project_vertex>
          vCloudViewZ = -mvPosition.z;
          #ifdef USE_INSTANCING
            vec4 cWorldPos = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
            vCloudWorldNormal = normalize(mat3(modelMatrix * instanceMatrix) * objectNormal);
          #else
            vec4 cWorldPos = modelMatrix * vec4(transformed, 1.0);
            vCloudWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
          #endif
          vec3 cvd = cWorldPos.xyz - cameraPosition;
          float cvLen = length(cvd);
          vCloudViewDir = cvLen > 0.001 ? cvd / cvLen : vec3(0.0, 1.0, 0.0);`,
        );
      shader.fragmentShader =
        'uniform vec3 uCloudSunDir;\nuniform vec3 uCloudSunColor;\nvarying float vCloudViewZ;\nvarying vec3 vCloudWorldNormal;\nvarying vec3 vCloudViewDir;\n' +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float cloudNearFade = smoothstep(22.0, 95.0, max(0.0, vCloudViewZ));
          if (cloudNearFade < 0.02) discard;
          float topShade = mix(0.84, 1.10, smoothstep(-0.35, 0.65, vCloudWorldNormal.y));
          float silverRim = pow(max(1e-4, dot(normalize(vCloudViewDir), normalize(uCloudSunDir))), 3.2) * 0.28;
          diffuseColor.rgb = max(vec3(0.0), diffuseColor.rgb * topShade + uCloudSunColor * silverRim);
          diffuseColor.a *= cloudNearFade;`,
        );
    };
    this.cloudMat.customProgramCacheKey = () => 'cloud-silver-nearfade-v3';
    this.cloudMesh = new THREE.InstancedMesh(puffGeo, this.cloudMat, this.cloudPuffCount);
    this.cloudMesh.frustumCulled = false;

    const clusterCount = 50;
    for (let i = 0; i < clusterCount; i++) {
      this.clouds.push({
        x: (Math.random() - 0.5) * 13500,
        y: 280 + Math.random() * 580,
        z: (Math.random() - 0.5) * 13500,
        speed: 4 + Math.random() * 6,
        scale: 30 + Math.random() * 38,
      });
    }
    this.updateCloudMatrices(1.0);
    scene.add(this.cloudMesh);
  }

  public setQuality(quality: QualityPreset): void {
    this.activeQuality = quality;
    this.skyUniforms.uRtxMode.value = quality === 'ultra' ? 1.0 : 0.0;
    this.cloudMesh.count =
      quality === 'ultra' || quality === 'high' ? this.cloudPuffCount : quality === 'medium' ? 150 : 84;
  }

  public formatClock(): string {
    const h = Math.floor(this.hour) % 24;
    const m = Math.floor((this.hour - Math.floor(this.hour)) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  public getPhaseLabelRu(): string {
    const h = this.hour;
    if (h < 5.0 || h >= 21.0) return 'Night';
    if (h < 7.5) return 'Dawn';
    if (h < 11.5) return 'Morning';
    if (h < 17.0) return 'Day';
    if (h < 19.6) return 'Sunset';
    return 'Dusk';
  }

  public setTimeMode(
    mode: TimeOfDay,
    sunLight: THREE.DirectionalLight,
    hemiLight: THREE.HemisphereLight,
    scene: THREE.Scene,
    customHour?: number,
    weather?: WeatherState,
  ): void {
    this.currentMode = mode;
    if (mode !== 'cycle') {
      this.hour = TIME_PRESET_HOURS[mode];
    } else if (customHour !== undefined) {
      this.hour = ((customHour % 24) + 24) % 24;
    }
    this.applyCurrentHour(sunLight, hemiLight, scene, weather);
  }

  public setHour(
    hour: number,
    sunLight: THREE.DirectionalLight,
    hemiLight: THREE.HemisphereLight,
    scene: THREE.Scene,
    weather?: WeatherState,
  ): void {
    this.hour = ((hour % 24) + 24) % 24;
    this.applyCurrentHour(sunLight, hemiLight, scene, weather);
  }

  public applyCurrentHour(
    sunLight: THREE.DirectionalLight,
    hemiLight: THREE.HemisphereLight,
    scene: THREE.Scene,
    weather?: WeatherState,
  ): void {
    const t = evaluateAtmosphereAtHour(this.hour, this.currentTheme);

    const overcast = weather?.overcast ?? 0;
    const fogMul = weather?.fogMultiplier ?? 1;
    const flash = weather?.lightningFlash ?? 0;

    this.skyUniforms.uTopColor.value.copy(t.topColor);
    this.skyUniforms.uMidColor.value.copy(t.midColor);
    this.skyUniforms.uHorizonColor.value.copy(t.horizonColor);
    this.skyUniforms.uSunDir.value.copy(t.sunDir);
    this.skyUniforms.uMoonDir.value.copy(t.moonDir);
    this.skyUniforms.uSunColor.value.copy(t.sunColor);
    this.skyUniforms.uNightFactor.value = t.nightFactor;
    this.skyUniforms.uGodRayStrength.value = t.godRayStrength;
    this.skyUniforms.uOvercast.value = overcast;
    this.skyUniforms.uLightning.value = flash;

    const activeDir = t.sunDir.y > -0.05 ? t.sunDir : t.moonDir;
    this.cloudSunDirUniform.value.copy(activeDir).normalize();
    this.cloudSunColorUniform.value.copy(t.sunColor);
    const lightFade = 1 - overcast * 0.62;
    this.tmpFlashCol.setHex(0xcce2ff);
    sunLight.color.copy(t.sunColor).lerp(this.tmpFlashCol, flash * 0.7);
    sunLight.intensity = t.sunIntensity * lightFade + flash * 2.2;
    sunLight.position.copy(activeDir).multiplyScalar(1800);

    this.tmpStormHemi.setHex(0x5d6a7a).lerp(this.tmpNightLerp.setHex(0x182130), t.nightFactor);
    hemiLight.color.copy(t.hemiSky).lerp(this.tmpStormHemi, overcast * 0.65);
    hemiLight.groundColor.copy(t.hemiGround);
    hemiLight.intensity = t.hemiIntensity * (1 - overcast * 0.25) + flash * 0.9;

    this.tmpStormFog.setHex(0x738294).lerp(this.tmpNightLerp.setHex(0x151e2e), t.nightFactor);
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.copy(t.fogColor).lerp(this.tmpStormFog, overcast * 0.78);
      scene.fog.density = t.fogDensity * fogMul;
    }

    this.tmpStormCloud.setHex(0x6b7788).lerp(this.tmpNightLerp.setHex(0x161c28), t.nightFactor);
    this.cloudMat.color.copy(t.cloudTint).lerp(this.tmpStormCloud, overcast * 0.78);
    this.tmpFlashCol.setHex(0xbad4ff);
    this.cloudMat.emissive.copy(this.cloudMat.color).lerp(this.tmpFlashCol, flash * 0.8);
    this.cloudMat.emissiveIntensity =
      (this.currentMode === 'night' || t.nightFactor > 0.7 ? 0.07 : 0.14) + flash * 0.9;

    this.lastAppliedHour = this.hour;
    this.lastAppliedOvercast = overcast;
    this.lastAppliedLightning = flash;
    // Remember the clean weather fog so cloud immersion can blend from it per-frame
    if (scene.fog instanceof THREE.FogExp2) {
      this.baseFogColor.copy(scene.fog.color);
      this.baseFogDensity.value = scene.fog.density;
    }
    void this.activeQuality;
    void TMP_COL_A;
  }

  private updateCloudMatrices(scaleMul: number): void {
    const dummy = this.tmpDummy;
    let idx = 0;
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      const sc = c.scale * scaleMul;
      for (let j = 0; j < CLOUD_PUFF_OFFSETS.length; j++) {
        if (idx >= this.cloudPuffCount) break;
        const [ox, oy, oz, r] = CLOUD_PUFF_OFFSETS[j];
        dummy.position.set(c.x + ox * sc, c.y + oy * sc, c.z + oz * sc);
        dummy.scale.set(sc * r * 1.25, sc * r * 0.72, sc * r * 1.15);
        dummy.updateMatrix();
        this.cloudMesh.setMatrixAt(idx++, dummy.matrix);
      }
    }
    this.cloudMesh.instanceMatrix.needsUpdate = true;
  }

  public update(
    dt: number,
    cameraPos: THREE.Vector3,
    sunLight: THREE.DirectionalLight,
    hemiLight: THREE.HemisphereLight,
    scene: THREE.Scene,
    weather?: WeatherState,
    planePos?: THREE.Vector3,
  ): void {
    this.skyUniforms.uTime.value += dt;
    this.skyDome.position.copy(cameraPos);

    if (this.currentMode === 'cycle') {
      this.hour = (this.hour + dt * this.cycleSpeedHoursPerSec) % 24;
    }
    const overcast = weather?.overcast ?? 0;
    const flash = weather?.lightningFlash ?? 0;
    if (
      Math.abs(this.hour - this.lastAppliedHour) > 0.002 ||
      Math.abs(overcast - this.lastAppliedOvercast) > 0.002 ||
      Math.abs(flash - this.lastAppliedLightning) > 0.002
    ) {
      this.applyCurrentHour(sunLight, hemiLight, scene, weather);
    }

    const scaleMul = 1.0 + overcast * 0.45;
    const windSpeedMul = 1.0 + overcast * 1.2;

    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.x += c.speed * windSpeedMul * dt;
      if (c.x > 6800) c.x = -6800;
    }

    this.cloudUpdateAccum += dt;
    if (this.cloudUpdateAccum >= 0.066 || Math.abs(scaleMul - this.lastOvercastScale) > 0.01) {
      this.cloudUpdateAccum = 0;
      this.lastOvercastScale = scaleMul;
      this.updateCloudMatrices(scaleMul);
    }

    // Cloud immersion: sample density at BOTH the camera and the aircraft nose/CG
    // so flying into a cloud smoothly blends fog & mist to match current sky/cloud tint.
    const camDens = this.getCloudDensityAt(cameraPos, scaleMul);
    const planeDens = planePos ? this.getCloudDensityAt(planePos, scaleMul) : 0;
    const density = Math.max(camDens, planeDens);
    const target = density > 0.48 ? Math.min(1, (density - 0.48) / 0.52) : 0;
    this.cloudImmersion += (target - this.cloudImmersion) * (1 - Math.exp(-2.8 * dt));
    if (scene.fog instanceof THREE.FogExp2) {
      if (this.cloudImmersion > 0.003) {
        this.cloudDensityCol.copy(this.cloudMat.color).lerp(this.tmpNightLerp.setHex(0xe8edf2), 0.35 * (1 - this.currentTheme.nightFactor));
        scene.fog.color.copy(this.baseFogColor).lerp(this.cloudDensityCol, this.cloudImmersion * 0.92);
        scene.fog.density = this.baseFogDensity.value + this.cloudImmersion * 0.048;
        this.fogOverrideActive = true;
      } else if (this.fogOverrideActive) {
        scene.fog.color.copy(this.baseFogColor);
        scene.fog.density = this.baseFogDensity.value;
        this.fogOverrideActive = false;
      }
    }
  }

  /** Max puff falloff (0..1) at a world point; 1 = deep inside a puff core. */
  public getCloudDensityAt(pos: THREE.Vector3, scaleMul = 1): number {
    let best = 0;
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      const dx = pos.x - c.x;
      if (dx > 260 || dx < -260) continue;
      const dy = pos.y - c.y;
      const dz = pos.z - c.z;
      if (dz > 260 || dz < -260 || dy > 160 || dy < -160) continue;
      const sc = c.scale * scaleMul;
      for (let j = 0; j < CLOUD_PUFF_OFFSETS.length; j++) {
        const [ox, oy, oz, r] = CLOUD_PUFF_OFFSETS[j];
        const px = c.x + ox * sc;
        const py = c.y + oy * sc;
        const pz = c.z + oz * sc;
        const rad = sc * r * 1.15;
        const ddx = (pos.x - px) / rad;
        const ddy = (pos.y - py) / (rad * 0.62);
        const ddz = (pos.z - pz) / rad;
        const q = ddx * ddx + ddy * ddy + ddz * ddz;
        if (q < 1) {
          const v = 1 - q;
          if (v > best) best = v;
        }
      }
    }
    return best;
  }
}
