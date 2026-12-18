import * as THREE from 'three';
import { QualityPreset } from '../input/settings';
import { TimeOfDay } from '../input/settings';
import { clamp, lerp } from '../physics/math';
import { WeatherState } from './weather';
import { AIRFIELDS } from '../world/islandTerrain';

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
    top: 0x02040c,
    mid: 0x060d20,
    horizon: 0x0d1a33,
    fog: 0x0d1a33,
    fogDensity: 0.00012,
    lightCol: 0x8ab6fc,
    lightInt: 0.55,
    hemiSky: 0x22365c,
    hemiGround: 0x070b14,
    hemiInt: 0.24,
    godRay: 0.24,
    cloud: 0x2a3b5c,
    night: 1.0,
  },
  {
    hour: 5.75,
    top: 0x33477e,
    mid: 0xc98a9b,
    horizon: 0xf2b183,
    fog: 0xf2b183,
    fogDensity: 0.00014,
    lightCol: 0xffc9a3,
    lightInt: 2.2,
    hemiSky: 0xffc2a3,
    hemiGround: 0x4c4854,
    hemiInt: 0.72,
    godRay: 1.0,
    cloud: 0xffdcc8,
    night: 0.35,
  },
  {
    hour: 9.5,
    top: 0x2474d6,
    mid: 0x5ea9f2,
    horizon: 0xb6e4ff,
    fog: 0xb6e4ff,
    fogDensity: 0.000075,
    lightCol: 0xfff3d8,
    lightInt: 2.5,
    hemiSky: 0x9ed4ff,
    hemiGround: 0x5c7246,
    hemiInt: 1.05,
    godRay: 0.45,
    cloud: 0xffffff,
    night: 0.0,
  },
  {
    hour: 13.5,
    top: 0x1c6cd1,
    mid: 0x53a4f0,
    horizon: 0xbce6ff,
    fog: 0xbce6ff,
    fogDensity: 0.000075,
    lightCol: 0xfff6e8,
    lightInt: 2.45,
    hemiSky: 0xa8dcff,
    hemiGround: 0x647c4e,
    hemiInt: 1.02,
    godRay: 0.42,
    cloud: 0xffffff,
    night: 0.0,
  },
  {
    hour: 18.5,
    top: 0x1e2a63,
    mid: 0xb85a63,
    horizon: 0xff8b3d,
    fog: 0xff8b3d,
    fogDensity: 0.00013,
    lightCol: 0xff9e4a,
    lightInt: 2.9,
    hemiSky: 0xd8889e,
    hemiGround: 0x3b3346,
    hemiInt: 0.7,
    godRay: 1.0,
    cloud: 0xffc9a3,
    night: 0.40,
  },
  {
    hour: 20.3,
    top: 0x050a18,
    mid: 0x0b1834,
    horizon: 0x16294f,
    fog: 0x16294f,
    fogDensity: 0.00012,
    lightCol: 0x8ab6fc,
    lightInt: 0.54,
    hemiSky: 0x243a63,
    hemiGround: 0x080c16,
    hemiInt: 0.23,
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
    fogDensity: 0.00008,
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

function createSculptedCloudGeometry(): THREE.BufferGeometry {
  // Single closed continuous multi-lobe cumulus hull (zero internal sphere seams!)
  const geo = new THREE.SphereGeometry(1, 20, 12);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);

    // Organic asymmetric cumulus cauliflower lobes (elongated span + puffy crown + flat condensation base)
    // Stronger billow + taller crown: reads as a volume, never a flat disc/UFO.
    const billow =
      1.0 +
      0.34 * Math.sin(x * 2.5 + 0.4) * Math.cos(z * 2.1 - 0.3) +
      0.22 * Math.cos((x + y) * 3.4 - 0.7) +
      0.16 * Math.sin((z - y) * 4.2 + 1.1);

    let nx = x * 1.95 * billow;
    let nz = z * 1.38 * billow;
    // Central high cumulus dome
    const dome = Math.max(0, 1.0 - (x * x * 0.55 + z * z * 0.65));
    let ny = y * (0.95 + 0.75 * dome) * billow;

    // Gently flatten underside condensation deck while keeping soft rounded skirts
    if (ny < -0.22) {
      ny = -0.22 + (ny + 0.22) * 0.22;
      nx *= 1.04;
      nz *= 1.04;
    }

    pos.setXYZ(i, nx, ny, nz);

    // Subtle top-to-bottom baked ambient occlusion so the single cloud volume reads 3D cleanly
    const ao = clamp((ny + 0.35) / 1.45, 0, 1);
    const shade = 0.80 + ao * 0.24;
    colors[i * 3] = shade;
    colors[i * 3 + 1] = shade;
    colors[i * 3 + 2] = shade;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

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
  private readonly cloudPuffCount = 50;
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

          float h = dir.y; // signed: below-horizon dome must stay fog color, not mid-sky (seam!)
          vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.42, h)); // wider horizon blend: no hard seam line
          col = mix(col, uTopColor, smoothstep(0.20, 0.86, h));

          // Rayleigh/Mie horizon haze band blends land/ocean into sky with zero harsh seam
          float horizonBand = pow(max(1e-4, 1.0 - h), 5.5);
          col = mix(col, uHorizonColor, horizonBand * 0.30); // exactly fog color at h=0
          if (h < 0.0) col = uHorizonColor; // below-horizon dome == fog color: terrain/water edge meets sky seamlessly

          vec3 stormSky = mix(vec3(0.20, 0.24, 0.30), vec3(0.05, 0.07, 0.11), uNightFactor);
          col = mix(col, stormSky, uOvercast * 0.92);
          float lum = dot(col, vec3(0.333));
          col = mix(col, vec3(lum) * vec3(0.92, 0.98, 1.08), uOvercast * 0.38);

          // CRITICAL: at the horizon the SKY must equal the FOG color exactly,
          // otherwise fully-fogged terrain meets a differently-colored sky and
          // a hard horizontal seam/stripe appears (the reported storm bug).
          // Blend the sky toward the horizon(=fog) color as overcast rises,
          // strongest near h=0 so terrain, fog and sky form one seamless field.
          float fogBlend = uOvercast * smoothstep(0.50, 0.0, h);
          col = mix(col, uHorizonColor, fogBlend * 0.92);

          float clearVis = 1.0 - smoothstep(0.28, 0.90, uOvercast);

          if (sDir.y > -0.15) {
            float sunDot = dot(dir, sDir);
            float sunPosDot = max(1e-4, sunDot);
            float sunHorizonFade = smoothstep(-0.14, 0.06, sDir.y);

            col += uSunColor * pow(sunPosDot, 7.0) * 0.36 * sunHorizonFade * (1.0 - uOvercast * 0.82);

            // Soft radial sun glow only. The earlier angular ray pattern
            // (sin/cos of azimuth) read as hard vertical streaks across the
            // whole sky at dawn/sunset — removed; glow + disc + bloom carry it.
            float rayCone = pow(sunPosDot, 14.0) * (1.0 - smoothstep(0.996, 0.999, sunDot));
            col += uSunColor * rayCone * uGodRayStrength * 0.22 * sunHorizonFade * clearVis;

            float sunDisc = smoothstep(0.9985, 0.9992, sunDot) * sunHorizonFade * clearVis;
            col = mix(col, uSunColor * 1.65, sunDisc);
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

              col += vec3(0.55, 0.72, 0.98) * pow(moonPosDot, 42.0) * 0.30 * moonFade;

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
                vec3 moonCol = vec3(0.95, 0.97, 1.0) * (1.08 - crater);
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

    // One continuous sculpted cumulus hull per cloud (zero intersecting transparent sphere seams!).
    // Near-fade dissolves the hull smoothly before camera enters it (zero visible interior!).
    const cloudGeo = createSculptedCloudGeometry();
    this.cloudMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      depthWrite: true,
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
          float cloudNearFade = smoothstep(20.0, 82.0, max(0.0, vCloudViewZ));
          if (cloudNearFade < 0.06) discard;
          float topShade = mix(0.84, 1.12, smoothstep(-0.35, 0.65, vCloudWorldNormal.y));
          float silverRim = pow(max(1e-4, dot(normalize(vCloudViewDir), normalize(uCloudSunDir))), 3.5) * 0.28;
          diffuseColor.rgb = max(vec3(0.0), diffuseColor.rgb * topShade + uCloudSunColor * silverRim);
          diffuseColor.a *= cloudNearFade;`,
        );
    };
    this.cloudMat.customProgramCacheKey = () => 'cloud-sculpted-cumulus-v4';
    this.cloudMesh = new THREE.InstancedMesh(cloudGeo, this.cloudMat, this.cloudPuffCount);
    this.cloudMesh.frustumCulled = false;
    this.cloudMesh.renderOrder = 1; // transparent pass early: cockpit glass/reticle (order 10) always draw after clouds

    const clusterCount = 50;
    for (let i = 0; i < clusterCount; i++) {
      let cx = (Math.random() - 0.5) * 13500;
      let cz = (Math.random() - 0.5) * 13500;
      // Keep cloud clusters off the four airfields: a puff sitting on the
      // runway threshold (seen in live playtest) blocks takeoff view.
      for (const af of AIRFIELDS) {
        const acz = (af.minZ + af.maxZ) / 2;
        if (Math.abs(cx - af.cx) < 420 && Math.abs(cz - acz) < 760) {
          cx += af.cx < 0 ? -620 : 620;
          cz += acz < 0 ? -620 : 620;
          break;
        }
      }
      this.clouds.push({
        x: cx,
        y: 280 + Math.random() * 580,
        z: cz,
        speed: 4 + Math.random() * 6,
        scale: 34 + Math.random() * 40,
      });
    }
    this.updateCloudMatrices(1.0);
    scene.add(this.cloudMesh);
  }

  public setQuality(quality: QualityPreset): void {
    this.activeQuality = quality;
    this.cloudMesh.count =
      quality === 'high' ? this.cloudPuffCount : quality === 'medium' ? 32 : 18;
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

    this.tmpStormHemi.setHex(0x46536a).lerp(this.tmpNightLerp.setHex(0x101826), t.nightFactor);
    hemiLight.color.copy(t.hemiSky).lerp(this.tmpStormHemi, overcast * 0.65);
    hemiLight.groundColor.copy(t.hemiGround);
    hemiLight.intensity = t.hemiIntensity * (1 - overcast * 0.25) + flash * 0.9;

    this.tmpStormFog.setHex(0x323b47).lerp(this.tmpNightLerp.setHex(0x111a2a), t.nightFactor); // closer to night horizon: no dark seam vs sky
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.copy(t.fogColor).lerp(this.tmpStormFog, overcast * 0.88);
      scene.fog.density = t.fogDensity * fogMul * (1 + overcast * t.nightFactor * 0.9); // night storm: terrain dissolves fully before its edge
    }
    // Keep the sky horizon locked to the (possibly storm-blended) fog color so
    // the horizon seam can never reappear in any weather/time combination.
    this.skyUniforms.uHorizonColor.value.copy(scene.fog instanceof THREE.FogExp2 ? scene.fog.color : t.horizonColor);

    this.tmpStormCloud.setHex(0x4c586c).lerp(this.tmpNightLerp.setHex(0x0e141f), t.nightFactor);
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
    const n = Math.min(this.clouds.length, this.cloudPuffCount);
    for (let i = 0; i < n; i++) {
      const c = this.clouds[i];
      const sc = c.scale * scaleMul;
      dummy.position.set(c.x, c.y, c.z);
      dummy.rotation.set(0, (i * 1.37) % (Math.PI * 2), 0);
      dummy.scale.set(sc * 1.15, sc * 0.92, sc * 1.08);
      dummy.updateMatrix();
      this.cloudMesh.setMatrixAt(i, dummy.matrix);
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
        scene.fog.density = this.baseFogDensity.value + this.cloudImmersion * 0.085;
        // Keep the sky horizon locked to the immersion fog color, otherwise
        // the horizon band stays blue-grey while the terrain whitens.
        this.skyUniforms.uHorizonColor.value.copy(scene.fog.color);
        this.fogOverrideActive = true;
      } else if (this.fogOverrideActive) {
        scene.fog.color.copy(this.baseFogColor);
        scene.fog.density = this.baseFogDensity.value;
        this.fogOverrideActive = false;
      }
    }
  }

  /** Max sculpted cumulus hull falloff (0..1) at a world point; 1 = deep inside cloud core. */
  public getCloudDensityAt(pos: THREE.Vector3, scaleMul = 1): number {
    let best = 0;
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      const sc = c.scale * scaleMul;
      const rx = sc * 2.15;
      const ry = sc * 0.92;
      const rz = sc * 1.55;
      const ddx = (pos.x - c.x) / rx;
      if (ddx > 1 || ddx < -1) continue;
      const ddy = (pos.y - c.y) / ry;
      if (ddy > 1 || ddy < -1) continue;
      const ddz = (pos.z - c.z) / rz;
      if (ddz > 1 || ddz < -1) continue;
      const q = ddx * ddx + ddy * ddy + ddz * ddz;
      if (q < 1) {
        const v = 1 - q;
        if (v > best) best = v;
      }
    }
    return best;
  }
}
