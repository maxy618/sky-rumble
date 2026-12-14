import * as THREE from 'three';
import { AtmosphereTheme } from './skyAtmosphere';
import { WeatherState } from './weather';

export class StylizedWater {
  public readonly mesh: THREE.Mesh;
  private uniforms: {
    uTime: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uDeepColor: { value: THREE.Color };
    uShallowColor: { value: THREE.Color };
    uFogColor: { value: THREE.Color };
    uFogDensity: { value: number };
    uWaveChop: { value: number };
    uDayLight: { value: number };
    uNightFactor: { value: number };
    uOvercast: { value: number };
    uSkyTopColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uRtxMode: { value: number };
    uHasReflMap: { value: number };
    uReflectionMap: { value: THREE.Texture | null };
    uReflMatrix: { value: THREE.Matrix4 };
  };

  // Pre-allocated color temporaries (zero per-frame GC churn!)
  private readonly dayDeep = new THREE.Color(0x0f5f9c);
  private readonly duskDeep = new THREE.Color(0x040b1a);
  private readonly stormDeep = new THREE.Color(0x132234);
  private readonly dayShallow = new THREE.Color(0x28b8c5);
  private readonly duskShallow = new THREE.Color(0x0a1c30);
  private readonly stormShallow = new THREE.Color(0x1e3c4c);
  private readonly stormFogDay = new THREE.Color(0x738294);
  private readonly stormFogNight = new THREE.Color(0x0a101c);
  private readonly tmpStormFog = new THREE.Color();

  constructor(scene: THREE.Scene) {
    // 36x36 grid saves 11,520 triangles while preserving crisp procedural fragment waves & sun reflection
    const geo = new THREE.PlaneGeometry(24000, 24000, 36, 36);
    geo.rotateX(-Math.PI / 2);

    this.uniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.5, 0.7, 0.5).normalize() },
      uSunColor: { value: new THREE.Color(0xfff4d8) },
      uDeepColor: { value: new THREE.Color(0x0f5f9c) },
      uShallowColor: { value: new THREE.Color(0x28b8c5) },
      uFogColor: { value: new THREE.Color(0x9ed8fc) },
      uFogDensity: { value: 0.00017 },
      uWaveChop: { value: 1.0 },
      uDayLight: { value: 1.0 },
      uNightFactor: { value: 0.0 },
      uOvercast: { value: 0.0 },
      uSkyTopColor: { value: new THREE.Color(0x1c6cd1) },
      uHorizonColor: { value: new THREE.Color(0xbce6ff) },
      uRtxMode: { value: 0.0 },
      uHasReflMap: { value: 0.0 },
      uReflectionMap: { value: null },
      uReflMatrix: { value: new THREE.Matrix4() },
    };

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: `
        uniform float uTime;
        uniform float uWaveChop;
        uniform mat4 uReflMatrix;
        varying vec3 vWorldPos;
        varying vec4 vReflClip;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          float w = (sin(wp.x * 0.025 + wp.z * 0.019 + uTime * 1.3 * uWaveChop) * 0.16 +
                     cos(wp.x * -0.017 + wp.z * 0.031 + uTime * 1.0 * uWaveChop) * 0.16) * uWaveChop;
          wp.y += w;
          vWorldPos = wp.xyz;
          vReflClip = uReflMatrix * wp;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uDeepColor;
        uniform vec3 uShallowColor;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        uniform float uWaveChop;
        uniform float uDayLight;
        uniform float uNightFactor;
        uniform float uOvercast;
        uniform vec3 uSkyTopColor;
        uniform vec3 uHorizonColor;
        uniform float uRtxMode;
        uniform float uHasReflMap;
        uniform sampler2D uReflectionMap;
        varying vec3 vWorldPos;
        varying vec4 vReflClip;

        void main() {
          float distFromCenter = length(vWorldPos.xz);
          float shallowMix = 1.0 - smoothstep(700.0, 3400.0, distFromCenter);
          vec3 waterCol = mix(uDeepColor, uShallowColor, shallowMix);

          float camDist = length(cameraPosition - vWorldPos);
          float dFade = 1.0 - smoothstep(260.0, 2600.0, camDist);

          // 5 non-aligned golden-angle directional wave octaves (eliminates checkerboard/polka-dot grids!)
          vec2 p = vWorldPos.xz;
          float s1 = sin(dot(p, vec2(0.118, 0.055)) + uTime * 1.55);
          float s2 = sin(dot(p, vec2(-0.195, 0.186)) - uTime * 1.95);
          float s3 = sin(dot(p, vec2(0.412, -0.335)) + uTime * 2.40);
          float s4 = sin(dot(p, vec2(-0.740, -0.770)) - uTime * 3.10);
          float s5 = sin(dot(p, vec2(1.480, 1.560)) + uTime * 3.85);

          float chop = (0.14 + 0.86 * dFade) * uWaveChop;
          float nx = (s1 * 0.022 + s2 * 0.024 + s3 * 0.020 + s4 * 0.015 + s5 * 0.009) * chop;
          float nz = (s1 * 0.016 - s2 * 0.022 + s3 * 0.024 - s4 * 0.014 + s5 * 0.010) * chop;

          if (uRtxMode > 0.5) {
            float rtxFade = 1.0 - smoothstep(180.0, 1900.0, camDist);
            float s6 = sin(dot(p, vec2(-2.95, 2.31)) + uTime * 4.4);
            float s7 = cos(dot(p, vec2(4.18, -3.72)) - uTime * 5.2);
            float s8 = sin(dot(p, vec2(-6.30, -5.85)) + uTime * 6.1);
            nx += (s6 * 0.013 + s7 * 0.010 + s8 * 0.006) * rtxFade * uWaveChop;
            nz += (s6 * 0.011 - s7 * 0.012 + s8 * 0.007) * rtxFade * uWaveChop;

            // Animated Minecraft-RTX underwater interference caustics in shallow coastal/harbor waters
            vec2 cUv1 = p * 0.072 + vec2(uTime * 0.22, -uTime * 0.16);
            vec2 cUv2 = p * 0.068 - vec2(uTime * 0.18, uTime * 0.25);
            float c1 = sin(cUv1.x + sin(cUv1.y * 1.4)) * cos(cUv1.y - cos(cUv1.x * 1.2));
            float c2 = sin(cUv2.x * 1.3 - cos(cUv2.y)) * cos(cUv2.y * 1.2 + sin(cUv2.x));
            float causticWeb = pow(max(1e-4, 1.0 - abs(c1 - c2)), 5.0);
            float causticFade = shallowMix * rtxFade * uDayLight * (1.0 - uOvercast * 0.65);
            waterCol += mix(vec3(0.22, 0.78, 0.86), uSunColor, 0.35) * causticWeb * causticFade * 0.52;
          }

          vec3 n = normalize(vec3(nx, 1.0, nz));

          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          float ndv = max(dot(n, viewDir), 0.0);
          float fresnel = 0.03 + 0.97 * pow(max(1e-4, 1.0 - ndv), uRtxMode > 0.5 ? 4.2 : 4.0);

          vec3 skyReflect = mix(uHorizonColor, uSkyTopColor, clamp(ndv * 0.72, 0.0, 1.0));
          skyReflect = mix(skyReflect, uFogColor, uOvercast * 0.6);

          if (uRtxMode > 0.5 && uHasReflMap > 0.5 && vReflClip.w > 0.001) {
            vec2 reflUv = (vReflClip.xy / vReflClip.w) * 0.5 + 0.5;
            float distFade = 1.0 - smoothstep(1400.0, 6200.0, camDist);
            vec2 rippleShift = vec2(nx, nz) * (0.34 + 0.48 * (1.0 - ndv));
            vec2 safeUv = clamp(reflUv + rippleShift, vec2(0.004), vec2(0.996));
            vec3 planarCol = texture2D(uReflectionMap, safeUv).rgb;
            float edgeFade = smoothstep(0.0, 0.08, reflUv.x) * smoothstep(1.0, 0.92, reflUv.x) *
                             smoothstep(0.0, 0.08, reflUv.y) * smoothstep(1.0, 0.92, reflUv.y);
            skyReflect = mix(skyReflect, planarCol, edgeFade * distFade * 0.94);
          }

          vec3 col = mix(waterCol, skyReflect, fresnel * (uRtxMode > 0.5 ? 0.88 : 0.62));

          // Smooth dual-lobe GGX-inspired celestial sun/moon reflection path (zero hard dot blobs!)
          vec3 halfVec = normalize(normalize(uSunDir) + viewDir);
          float ndh = max(dot(n, halfVec), 1e-4);
          float specCore = pow(ndh, uRtxMode > 0.5 ? 520.0 : 240.0) * (uRtxMode > 0.5 ? 5.6 : 1.45);
          float specSheen = pow(ndh, uRtxMode > 0.5 ? 64.0 : 28.0) * (uRtxMode > 0.5 ? 0.75 : 0.22);
          float specStrength = mix(1.20, 0.26, uNightFactor) * (1.0 - uOvercast * 0.88);
          col += uSunColor * (specCore + specSheen) * specStrength;

          // Subtle night warm city-lights shimmer on urban strait (Downtown & Harbor waterfront)
          if (uNightFactor > 0.05) {
            float cityProx = (1.0 - smoothstep(450.0, 1450.0, length(p - vec2(-350.0, -780.0)))) *
                             (1.0 - smoothstep(320.0, 950.0, abs(p.y + 820.0)));
            float ripGlow = 0.55 + 0.45 * sin(s3 * 2.6 + s4 * 1.8);
            col += vec3(1.0, 0.68, 0.30) * cityProx * ripGlow * uNightFactor * (0.18 + 0.55 * fresnel) * (1.0 - uOvercast * 0.35);
          }

          // Storm-only organic patchy whitecaps (silky smooth ocean on clear calm days, zero parallel tick lines!)
          float stormFoamWeight = clamp(uOvercast + max(0.0, uWaveChop - 1.0), 0.0, 1.0);
          float patchEnv = 0.5 + 0.5 * sin(p.x * 0.011 + s1 * 1.6) * cos(p.y * 0.013 - s2 * 1.4);
          float foamNoise = max(0.0, s2 * 0.4 + s3 * 0.35 + s4 * 0.25) * patchEnv;
          float foamMask = smoothstep(0.62, 0.96, foamNoise) * (0.04 + 0.96 * uDayLight) * stormFoamWeight * dFade;
          col += vec3(0.84, 0.94, 0.99) * foamMask * 0.28;

          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * camDist * camDist);
          col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.position.y = 0;
    this.mesh.receiveShadow = false;
    scene.add(this.mesh);
  }

  public setRtxReflection(
    rtxEnabled: boolean,
    texture: THREE.Texture | null,
    reflMatrix?: THREE.Matrix4,
  ): void {
    this.uniforms.uRtxMode.value = rtxEnabled ? 1.0 : 0.0;
    this.uniforms.uHasReflMap.value = rtxEnabled && texture ? 1.0 : 0.0;
    this.uniforms.uReflectionMap.value = texture;
    if (reflMatrix) {
      this.uniforms.uReflMatrix.value.copy(reflMatrix);
    }
  }

  public update(dt: number, theme: AtmosphereTheme, nightFactor: number, weather?: WeatherState): void {
    this.uniforms.uTime.value += dt;
    const activeDir = theme.sunDir.y > -0.05 ? theme.sunDir : theme.moonDir;
    this.uniforms.uSunDir.value.copy(activeDir);
    this.uniforms.uSunColor.value.copy(theme.sunColor);

    const overcast = weather?.overcast ?? 0;
    this.uniforms.uOvercast.value = overcast;
    this.uniforms.uNightFactor.value = nightFactor;
    this.uniforms.uDayLight.value = Math.max(0.05, (1 - nightFactor) * (1 - overcast * 0.65));
    this.uniforms.uSkyTopColor.value.copy(theme.topColor);
    this.uniforms.uHorizonColor.value.copy(theme.horizonColor);

    this.tmpStormFog.copy(this.stormFogDay).lerp(this.stormFogNight, nightFactor);
    this.uniforms.uFogColor.value.copy(theme.fogColor).lerp(this.tmpStormFog, overcast * 0.78);
    this.uniforms.uFogDensity.value = theme.fogDensity * (weather?.fogMultiplier ?? 1);
    this.uniforms.uWaveChop.value = weather?.waveChop ?? 1.0;

    this.uniforms.uDeepColor.value
      .copy(this.dayDeep)
      .lerp(this.duskDeep, nightFactor)
      .lerp(this.stormDeep, overcast * 0.55);

    this.uniforms.uShallowColor.value
      .copy(this.dayShallow)
      .lerp(this.duskShallow, nightFactor)
      .lerp(this.stormShallow, overcast * 0.55);
  }
}
