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
  };

  // Pre-allocated color temporaries (zero per-frame GC churn!)
  private readonly dayDeep = new THREE.Color(0x0c3452);
  private readonly duskDeep = new THREE.Color(0x040b1a);
  private readonly stormDeep = new THREE.Color(0x132234);
  private readonly dayShallow = new THREE.Color(0x2e8e94);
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
      uDeepColor: { value: new THREE.Color(0x0c3452) },
      uShallowColor: { value: new THREE.Color(0x2e8e94) },
      uFogColor: { value: new THREE.Color(0x9ed8fc) },
      uFogDensity: { value: 0.00017 },
      uWaveChop: { value: 1.0 },
      uDayLight: { value: 1.0 },
      uNightFactor: { value: 0.0 },
      uOvercast: { value: 0.0 },
      uSkyTopColor: { value: new THREE.Color(0x1c6cd1) },
      uHorizonColor: { value: new THREE.Color(0xbce6ff) },
    };

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: `
        uniform float uTime;
        uniform float uWaveChop;
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          float w = (sin(wp.x * 0.025 + wp.z * 0.019 + uTime * 1.3 * uWaveChop) * 0.16 +
                     cos(wp.x * -0.017 + wp.z * 0.031 + uTime * 1.0 * uWaveChop) * 0.16) * uWaveChop;
          wp.y += w;
          vWorldPos = wp.xyz;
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
        varying vec3 vWorldPos;

        float waterWaveHeight(vec2 q, float t) {
          mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
          vec2 uv = q * 0.045 + vec2(t * 0.11, t * 0.07);
          float h = 0.0;
          float amp = 0.55;
          for (int i = 0; i < 4; i++) {
            vec2 cell = floor(uv);
            vec2 f = fract(uv);
            vec2 uu = f * f * (3.0 - 2.0 * f);
            float h00 = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
            float h10 = fract(sin(dot(cell + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5453);
            float h01 = fract(sin(dot(cell + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
            float h11 = fract(sin(dot(cell + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
            h += amp * mix(mix(h00, h10, uu.x), mix(h01, h11, uu.x), uu.y);
            uv = rot * uv * 1.9 + vec2(3.7, 1.3);
            amp *= 0.5;
          }
          return h;
        }

        void main() {
          float distFromCenter = length(vWorldPos.xz);
          float shallowMix = 1.0 - smoothstep(700.0, 3400.0, distFromCenter);
          vec3 waterCol = mix(uDeepColor, uShallowColor, shallowMix);

          float camDist = length(cameraPosition - vWorldPos);
          float dFade = 1.0 - smoothstep(260.0, 2600.0, camDist);

          // Organic rotated value-noise FBM waves (zero orthogonal grids / moire, distance-faded highs)
          vec2 p = vWorldPos.xz;
          float wDistFade = 1.0 - smoothstep(180.0, 2600.0, camDist);
          float wChop = (0.14 + 0.86 * dFade) * uWaveChop;
          float wEps = 0.6;
          float wH0 = waterWaveHeight(p, uTime);
          float wHx = waterWaveHeight(p + vec2(wEps, 0.0), uTime);
          float wHz = waterWaveHeight(p + vec2(0.0, wEps), uTime);
          float wSlope = 1.35 * wChop * (0.25 + 0.75 * wDistFade);
          float nx = (wHx - wH0) * wSlope;
          float nz = (wHz - wH0) * wSlope;
          float s1 = wH0 * 2.0 - 1.0;
          float s2 = nx * 3.0;
          float s3 = nz * 3.0;
          float s4 = wH0;

          vec3 n = normalize(vec3(nx, 1.0, nz));

          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          float ndv = max(dot(n, viewDir), 0.0);
          float fresnel = 0.03 + 0.97 * pow(max(1e-4, 1.0 - ndv), 4.0);

          vec3 skyReflect = mix(uHorizonColor, uSkyTopColor, clamp(ndv * 0.72, 0.0, 1.0));
          skyReflect = mix(skyReflect, uFogColor, uOvercast * 0.6);

          vec3 col = mix(waterCol, skyReflect, fresnel * 0.62);

          // Smooth dual-lobe GGX-inspired celestial sun/moon reflection path (zero hard dot blobs!)
          vec3 halfVec = normalize(normalize(uSunDir) + viewDir);
          float ndh = max(dot(n, halfVec), 1e-4);
          float specCore = pow(ndh, 240.0) * 1.45;
          float specSheen = pow(ndh, 28.0) * 0.22;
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

  public update(dt: number, theme: AtmosphereTheme, nightFactor: number, weather?: WeatherState, sceneFog?: THREE.FogExp2 | null): void {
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
    if (sceneFog) {
      // Mirror the LIVE scene fog (includes cloud-immersion whiteout and
      // storm blending, which sky.update applies before water.update in
      // the frame loop). The old theme-only values left rivers dark and
      // high-contrast while the terrain around them whitened in cloud.
      this.uniforms.uFogColor.value.copy(sceneFog.color);
      this.uniforms.uFogDensity.value = sceneFog.density;
    } else {
      this.uniforms.uFogColor.value.copy(theme.fogColor).lerp(this.tmpStormFog, overcast * 0.78);
      this.uniforms.uFogDensity.value = theme.fogDensity * (weather?.fogMultiplier ?? 1);
    }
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
