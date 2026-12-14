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
  };

  // Pre-allocated color temporaries (zero per-frame GC churn!)
  private readonly dayDeep = new THREE.Color(0x0f5f9c);
  private readonly duskDeep = new THREE.Color(0x091d3b);
  private readonly stormDeep = new THREE.Color(0x1b344d);
  private readonly dayShallow = new THREE.Color(0x28b8c5);
  private readonly duskShallow = new THREE.Color(0x16415c);
  private readonly stormShallow = new THREE.Color(0x2e5e6e);
  private readonly stormFogDay = new THREE.Color(0x738294);
  private readonly stormFogNight = new THREE.Color(0x151e2e);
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
    };

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: `
        uniform float uTime;
        uniform float uWaveChop;
        varying vec3 vWorldPos;
        varying float vWave;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          float w = (sin(wp.x * 0.035 + uTime * 1.4 * uWaveChop) * 0.35 + cos(wp.z * 0.042 + uTime * 1.1 * uWaveChop) * 0.35) * uWaveChop;
          wp.y += w;
          vWave = w;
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
        varying vec3 vWorldPos;
        varying float vWave;

        void main() {
          float distFromCenter = length(vWorldPos.xz);
          float shallowMix = 1.0 - smoothstep(700.0, 3400.0, distFromCenter);
          vec3 waterCol = mix(uDeepColor, uShallowColor, shallowMix);

          float camDist = length(cameraPosition - vWorldPos);
          float dFade = 1.0 - smoothstep(400.0, 3200.0, camDist);
          float w1 = cos(vWorldPos.x * 0.047 + vWorldPos.z * 0.031 + uTime * 1.45);
          float w2 = sin(vWorldPos.x * -0.029 + vWorldPos.z * 0.053 - uTime * 1.15);
          float w3 = cos(vWorldPos.x * 0.019 - vWorldPos.z * 0.024 + uTime * 0.85);
          float chop = (0.25 + 0.75 * dFade) * uWaveChop;
          float nx = (w1 * 0.065 + w2 * 0.045 + w3 * 0.035) * chop;
          float nz = (w2 * 0.065 - w1 * 0.042 + w3 * 0.038) * chop;
          vec3 n = normalize(vec3(nx, 1.0, nz));

          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          vec3 halfVec = normalize(normalize(uSunDir) + viewDir);
          float spec = pow(max(dot(n, halfVec), 0.0), 82.0);
          float sparkle = smoothstep(0.24, 0.44, spec) * 0.85 + spec * 0.65;

          float fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 3.0);
          vec3 col = mix(waterCol, uFogColor * 0.92, fresnel * 0.44);
          col += uSunColor * sparkle * 0.82;
          col += vec3(0.86, 0.97, 1.0) * smoothstep(0.42, 0.85, vWave) * (0.12 + 0.14 * (uWaveChop - 1.0)) * dFade;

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

  public update(dt: number, theme: AtmosphereTheme, nightFactor: number, weather?: WeatherState): void {
    this.uniforms.uTime.value += dt;
    const activeDir = theme.sunDir.y > -0.05 ? theme.sunDir : theme.moonDir;
    this.uniforms.uSunDir.value.copy(activeDir);
    this.uniforms.uSunColor.value.copy(theme.sunColor);

    const overcast = weather?.overcast ?? 0;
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
