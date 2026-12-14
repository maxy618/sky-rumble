import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { QualityPreset } from '../input/settings';
import { clamp } from '../physics/math';
import { AtmosphereTheme } from './skyAtmosphere';
import type { StylizedWater } from './water';

const RTX_GODRAY_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uSunScreenPos: { value: new THREE.Vector2(0.5, 0.5) },
    uSunColor: { value: new THREE.Color(0xffe5b8) },
    uRayStrength: { value: 0.0 },
    uFlareStrength: { value: 0.0 },
    uAspect: { value: 1.777 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uSunScreenPos;
    uniform vec3 uSunColor;
    uniform float uRayStrength;
    uniform float uFlareStrength;
    uniform float uAspect;
    varying vec2 vUv;

    float igNoise(vec2 p) {
      return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
    }

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 col = base.rgb;

      if (uRayStrength > 0.002) {
        vec2 deltaUv = (vUv - uSunScreenPos) * 0.92;
        float distSun = length(vec2((vUv.x - uSunScreenPos.x) * uAspect, vUv.y - uSunScreenPos.y));
        float radialFalloff = 1.0 - smoothstep(0.05, 1.25, distSun);

        if (radialFalloff > 0.005) {
          const int SAMPLES = 24;
          vec2 stepUv = deltaUv / float(SAMPLES);
          float dither = igNoise(gl_FragCoord.xy);
          vec2 sampleUv = vUv - stepUv * dither;
          float illuminationDecay = 1.0;
          vec3 accum = vec3(0.0);

          for (int i = 0; i < SAMPLES; i++) {
            sampleUv -= stepUv;
            vec3 s = texture2D(tDiffuse, clamp(sampleUv, vec2(0.002), vec2(0.998))).rgb;
            float luma = dot(s, vec3(0.2126, 0.7152, 0.0722));
            float sunMask = smoothstep(1.38, 3.4, luma);
            accum += s * sunMask * illuminationDecay;
            illuminationDecay *= 0.945;
          }
          col += (accum / float(SAMPLES)) * uSunColor * uRayStrength * radialFalloff * 0.78;
        }

        if (uFlareStrength > 0.002) {
          vec2 d = vec2((vUv.x - uSunScreenPos.x) * uAspect, (vUv.y - uSunScreenPos.y) * 9.5);
          float streak = exp(-length(d) * 4.2) * uFlareStrength;
          vec2 haloDiff = vec2((vUv.x - (1.0 - uSunScreenPos.x)) * uAspect, vUv.y - (1.0 - uSunScreenPos.y));
          float ghostRing = exp(-abs(length(haloDiff) - 0.24) * 28.0) * 0.14 * uFlareStrength;
          col += uSunColor * (streak * 0.34 + ghostRing);
        }
      }

      // Subtle cinematic RTX edge vignette
      vec2 vCentered = vUv - 0.5;
      float vig = 1.0 - dot(vCentered, vCentered) * 0.22;
      col *= clamp(vig, 0.84, 1.0);

      gl_FragColor = vec4(col, base.a);
    }
  `,
};

function createCelestialGlowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const cx = size * 0.5;
  const cy = size * 0.5;
  const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, cx);
  grad.addColorStop(0.0, 'rgba(255, 252, 238, 0.95)');
  grad.addColorStop(0.16, 'rgba(255, 232, 186, 0.52)');
  grad.addColorStop(0.45, 'rgba(255, 206, 140, 0.16)');
  grad.addColorStop(1.0, 'rgba(255, 195, 120, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Subtle diagonal sunbeam flares baked once into the 2-triangle glow sprite
  ctx.save();
  ctx.translate(cx, cy);
  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 6);
    const beam = ctx.createLinearGradient(-cx, 0, cx, 0);
    beam.addColorStop(0, 'rgba(255, 235, 190, 0.0)');
    beam.addColorStop(0.35, 'rgba(255, 240, 205, 0.07)');
    beam.addColorStop(0.5, 'rgba(255, 250, 230, 0.18)');
    beam.addColorStop(0.65, 'rgba(255, 240, 205, 0.07)');
    beam.addColorStop(1, 'rgba(255, 235, 190, 0.0)');
    ctx.fillStyle = beam;
    ctx.fillRect(-cx, -7, size, 14);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class SceneManager {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public lastDrawCalls = 0;
  public lastTriangles = 0;

  private quality: QualityPreset = 'high';
  private shadowUpdateAccum = 0;
  private forceShadowRefresh = true;
  private sunGlowSprite: THREE.Sprite;
  private sunGlowMat: THREE.SpriteMaterial;
  private tempVec = new THREE.Vector3();
  private tempSunDir = new THREE.Vector3();
  private tempSunCol = new THREE.Color(0xfff4dd);
  private tempProjVec = new THREE.Vector3();

  // Lazy-allocated Ultra RTX pipeline (zero cost on Low / Medium / High!)
  private composer: EffectComposer | null = null;
  private rtxRenderTarget: THREE.WebGLRenderTarget | null = null;
  private rtxGodRayPass: ShaderPass | null = null;
  private rtxBloomPass: UnrealBloomPass | null = null;
  private reflTarget: THREE.WebGLRenderTarget | null = null;
  private reflCamera: THREE.PerspectiveCamera | null = null;
  private readonly reflMatrix = new THREE.Matrix4();
  private readonly waterClipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.35);
  private readonly tmpReflFwd = new THREE.Vector3();
  private readonly tmpReflUp = new THREE.Vector3();

  private pmremGen: THREE.PMREMGenerator | null = null;
  private envScene: THREE.Scene | null = null;
  private envSkyMat: THREE.ShaderMaterial | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private lastEnvSunY = -99;
  private lastEnvOvercast = -99;
  private lastEnvNight = -99;

  constructor(canvas: HTMLCanvasElement, initialQuality: QualityPreset) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
    });
    // Hardware MSAA direct-to-canvas rendering with ACES Filmic tone mapping (0 extra FBO passes -> 100+ FPS on iGPU/mobile!)
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x9bd2f7, 0.00013);

    this.camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.4, 22000);

    this.hemiLight = new THREE.HemisphereLight(0xc2e9ff, 0x5c7f48, 0.98);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff4dd, 2.45);
    this.sunLight.position.set(1100, 1400, 900);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.camera.near = 60;
    this.sunLight.shadow.camera.far = 3400;
    const shadowHalf = 145;
    this.sunLight.shadow.camera.left = -shadowHalf;
    this.sunLight.shadow.camera.right = shadowHalf;
    this.sunLight.shadow.camera.top = shadowHalf;
    this.sunLight.shadow.camera.bottom = -shadowHalf;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // 2-triangle additive celestial glow & sunbeam flare (replaces 15-pass HalfFloat EffectComposer!)
    const glowTex = createCelestialGlowTexture();
    this.sunGlowMat = new THREE.SpriteMaterial({
      map: glowTex ?? undefined,
      color: 0xffe6ba,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      fog: false,
      toneMapped: false,
    });
    this.sunGlowSprite = new THREE.Sprite(this.sunGlowMat);
    this.sunGlowSprite.frustumCulled = false;
    this.sunGlowSprite.renderOrder = 10;
    this.scene.add(this.sunGlowSprite);

    this.setQuality(initialQuality);
    this.onResize();
    window.addEventListener('resize', () => this.onResize());
  }

  public setQuality(quality: QualityPreset): void {
    this.quality = quality;
    const isCoarsePointer = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
    const maxDpr = isCoarsePointer
      ? quality === 'ultra'
        ? 1.25
        : quality === 'high'
          ? 1.15
          : quality === 'medium'
            ? 0.90
            : 0.72
      : quality === 'ultra'
        ? 1.45
        : quality === 'high'
          ? 1.25
          : quality === 'medium'
            ? 1.0
            : 0.80;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    this.renderer.setPixelRatio(dpr);

    const shadowMapSize = isCoarsePointer
      ? quality === 'ultra'
        ? 1024
        : quality === 'high'
          ? 768
          : 512
      : quality === 'ultra'
        ? 2048
        : quality === 'high'
          ? 1024
          : quality === 'medium'
            ? 768
            : 512;

    const shadowHalf = quality === 'ultra' ? 250 : quality === 'high' ? 145 : quality === 'medium' ? 115 : 100;
    this.sunLight.shadow.camera.left = -shadowHalf;
    this.sunLight.shadow.camera.right = shadowHalf;
    this.sunLight.shadow.camera.top = shadowHalf;
    this.sunLight.shadow.camera.bottom = -shadowHalf;
    this.sunLight.shadow.camera.updateProjectionMatrix();

    this.camera.far = quality === 'ultra' ? 26000 : quality === 'high' ? 22000 : quality === 'medium' ? 14500 : 10500;
    this.camera.updateProjectionMatrix();

    this.renderer.shadowMap.type = quality === 'ultra' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    this.sunLight.castShadow = quality !== 'low';
    if (this.sunLight.shadow.mapSize.width !== shadowMapSize) {
      this.sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }

    if (quality !== 'ultra') {
      this.scene.environment = null;
    } else {
      this.lastEnvSunY = -99; // force fresh IBL update
    }

    this.forceShadowRefresh = true;
    this.renderer.shadowMap.needsUpdate = true;
    this.onResize();
  }

  private ensureRtxPipeline(): void {
    if (this.composer) return;
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const dpr = this.renderer.getPixelRatio();

    this.rtxRenderTarget = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(w * dpr)),
      Math.max(1, Math.floor(h * dpr)),
      {
        type: THREE.HalfFloatType,
        samples: 4,
      },
    );
    this.composer = new EffectComposer(this.renderer, this.rtxRenderTarget);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);

    this.composer.addPass(new RenderPass(this.scene, this.camera));

    this.rtxGodRayPass = new ShaderPass(RTX_GODRAY_SHADER);
    this.composer.addPass(this.rtxGodRayPass);

    this.rtxBloomPass = new UnrealBloomPass(new THREE.Vector2(Math.floor(w * 0.5), Math.floor(h * 0.5)), 0.42, 0.52, 0.96);
    this.composer.addPass(this.rtxBloomPass);

    this.composer.addPass(new OutputPass());

    this.reflTarget = new THREE.WebGLRenderTarget(640, 360, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
    });
    this.reflCamera = new THREE.PerspectiveCamera();
  }

  private updateRtxEnvironment(theme: AtmosphereTheme, overcast: number): void {
    if (
      Math.abs(theme.sunDir.y - this.lastEnvSunY) < 0.08 &&
      Math.abs(overcast - this.lastEnvOvercast) < 0.16 &&
      Math.abs(theme.nightFactor - this.lastEnvNight) < 0.12 &&
      this.scene.environment
    ) {
      return;
    }
    this.lastEnvSunY = theme.sunDir.y;
    this.lastEnvOvercast = overcast;
    this.lastEnvNight = theme.nightFactor;

    if (!this.pmremGen) {
      this.pmremGen = new THREE.PMREMGenerator(this.renderer);
      this.pmremGen.compileEquirectangularShader();
      this.envScene = new THREE.Scene();
      this.envSkyMat = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        uniforms: {
          uTop: { value: new THREE.Color() },
          uHorizon: { value: new THREE.Color() },
          uGround: { value: new THREE.Color() },
          uSunDir: { value: new THREE.Vector3(0, 1, 0) },
          uSunCol: { value: new THREE.Color() },
        },
        vertexShader: `
          varying vec3 vD;
          void main() { vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
        `,
        fragmentShader: `
          uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uGround; uniform vec3 uSunDir; uniform vec3 uSunCol;
          varying vec3 vD;
          void main() {
            vec3 d = normalize(vD);
            vec3 c = d.y >= 0.0 ? mix(uHorizon, uTop, smoothstep(0.0, 0.65, d.y)) : mix(uHorizon * 0.7, uGround, smoothstep(0.0, 0.4, -d.y));
            float s = pow(max(1e-4, dot(d, normalize(uSunDir))), 32.0);
            c += uSunCol * s * 2.2;
            gl_FragColor = vec4(c, 1.0);
          }
        `,
      });
      this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(20, 16, 12), this.envSkyMat));
    }

    if (this.envSkyMat && this.envScene && this.pmremGen) {
      const activeDir = theme.sunDir.y > -0.05 ? theme.sunDir : theme.moonDir;
      this.envSkyMat.uniforms.uTop.value.copy(theme.topColor);
      this.envSkyMat.uniforms.uHorizon.value.copy(theme.horizonColor).lerp(theme.fogColor, overcast * 0.7);
      this.envSkyMat.uniforms.uGround.value.copy(theme.hemiGround);
      this.envSkyMat.uniforms.uSunDir.value.copy(activeDir).normalize();
      this.envSkyMat.uniforms.uSunCol.value.copy(theme.sunColor).multiplyScalar(1 - overcast * 0.7);

      const nextRt = this.pmremGen.fromScene(this.envScene, 0.02);
      this.envRenderTarget?.dispose();
      this.envRenderTarget = nextRt;
      this.scene.environment = nextRt.texture;
      this.scene.environmentIntensity = clamp(0.72 - theme.nightFactor * 0.35 - overcast * 0.22, 0.20, 0.78);
    }
  }

  public getQuality(): QualityPreset {
    return this.quality;
  }

  public updateAtmospherePostFx(
    theme: AtmosphereTheme,
    overcast: number,
    lightningFlash: number,
  ): void {
    const isSun = theme.sunDir.y > -0.10;
    const activeDir = isSun ? theme.sunDir : theme.moonDir;
    const camFwd = this.tempVec.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    const lookDot = camFwd.dot(activeDir);
    const align = clamp((lookDot - 0.12) / 0.78, 0, 1);

    const weatherFade = 1 - overcast * 0.82;
    const horizonBoost = isSun ? (Math.abs(activeDir.y) < 0.45 ? 0.62 : 0.34) : 0.22;
    const opacity = clamp(align * horizonBoost * weatherFade, 0, 0.68);

    this.sunGlowSprite.visible = this.quality !== 'low' && opacity > 0.01;
    if (this.sunGlowSprite.visible) {
      this.sunGlowSprite.position.set(
        this.camera.position.x + activeDir.x * 5200,
        this.camera.position.y + activeDir.y * 5200,
        this.camera.position.z + activeDir.z * 5200,
      );
      const scale = lerpVal(1500, 2600, clamp(1 - Math.abs(activeDir.y) * 1.4, 0, 1));
      this.sunGlowSprite.scale.set(scale, scale, 1);
      if (isSun) {
        this.tempSunCol.copy(theme.sunColor);
      } else {
        this.tempSunCol.setHex(0xb8d4ff);
      }
      this.sunGlowMat.color.copy(this.tempSunCol);
      this.sunGlowMat.opacity = opacity;
    }

    this.renderer.toneMappingExposure = (this.quality === 'ultra' ? 1.08 : 1.12) + lightningFlash * 0.22;

    if (this.quality === 'ultra') {
      this.ensureRtxPipeline();
      this.updateRtxEnvironment(theme, overcast);

      if (this.rtxGodRayPass) {
        this.tempProjVec.copy(this.camera.position).addScaledVector(activeDir, 5000).project(this.camera);
        this.rtxGodRayPass.uniforms.uSunScreenPos.value.set(
          this.tempProjVec.x * 0.5 + 0.5,
          this.tempProjVec.y * 0.5 + 0.5,
        );
        const frontFade = clamp((lookDot + 0.15) / 0.55, 0, 1);
        const rayBase = isSun ? (0.48 + theme.godRayStrength * 0.62) : 0.28;
        this.rtxGodRayPass.uniforms.uRayStrength.value = clamp(rayBase * frontFade * weatherFade, 0, 1.15);
        this.rtxGodRayPass.uniforms.uFlareStrength.value = isSun
          ? clamp(((lookDot - 0.55) / 0.45) * weatherFade, 0, 1.0)
          : 0;
        this.rtxGodRayPass.uniforms.uSunColor.value.copy(isSun ? theme.sunColor : this.tempSunCol.setHex(0xa8c9ff));
        this.rtxGodRayPass.uniforms.uAspect.value = this.camera.aspect || 1.777;
      }

      if (this.rtxBloomPass) {
        const sunsetBoost = theme.godRayStrength * 0.16;
        const nightBoost = theme.nightFactor * 0.22;
        this.rtxBloomPass.strength = clamp(0.24 + sunsetBoost + nightBoost - overcast * 0.08, 0.16, 0.52);
        this.rtxBloomPass.threshold = theme.nightFactor > 0.5 ? 1.02 : 1.32;
      }
    }
  }

  public updateShadowCenter(targetPos: THREE.Vector3, dt = 1 / 60): void {
    this.tempSunDir.copy(this.sunLight.position).sub(this.sunLight.target.position).normalize();
    this.sunLight.target.position.set(targetPos.x, 0, targetPos.z);
    this.sunLight.position.copy(this.sunLight.target.position).addScaledVector(this.tempSunDir, 2100);
    this.sunLight.target.updateMatrixWorld();

    if (this.sunLight.castShadow) {
      const interval = this.quality === 'ultra' || this.quality === 'high' ? 1 / 60 : 1 / 30;
      this.shadowUpdateAccum += dt;
      if (this.forceShadowRefresh || this.shadowUpdateAccum >= interval) {
        this.shadowUpdateAccum = 0;
        this.forceShadowRefresh = false;
        this.renderer.shadowMap.needsUpdate = true;
      }
    }
  }

  public onResize(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer && this.quality === 'ultra') {
      const dpr = this.renderer.getPixelRatio();
      this.composer.setPixelRatio(dpr);
      this.composer.setSize(w, h);
      this.rtxBloomPass?.resolution.set(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
    }
  }

  public render(water?: StylizedWater): void {
    if (this.quality === 'ultra') {
      this.ensureRtxPipeline();
      if (water && this.reflTarget && this.reflCamera && this.camera.position.y > 0.5) {
        this.reflCamera.fov = this.camera.fov;
        this.reflCamera.aspect = this.camera.aspect;
        this.reflCamera.near = this.camera.near;
        this.reflCamera.far = Math.min(this.camera.far, 7800);
        this.reflCamera.updateProjectionMatrix();

        this.tmpReflFwd.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
        this.tmpReflUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
        this.reflCamera.position.set(this.camera.position.x, -this.camera.position.y, this.camera.position.z);
        this.reflCamera.up.set(-this.tmpReflUp.x, this.tmpReflUp.y, -this.tmpReflUp.z);
        this.reflCamera.lookAt(
          this.camera.position.x + this.tmpReflFwd.x * 100,
          -(this.camera.position.y + this.tmpReflFwd.y * 100),
          this.camera.position.z + this.tmpReflFwd.z * 100,
        );
        this.reflCamera.updateMatrixWorld();
        this.reflMatrix.multiplyMatrices(this.reflCamera.projectionMatrix, this.reflCamera.matrixWorldInverse);

        const prevWaterVis = water.mesh.visible;
        const prevCastShadow = this.sunLight.castShadow;
        water.mesh.visible = false;
        this.sunLight.castShadow = false;
        this.renderer.clippingPlanes = [this.waterClipPlane];
        this.renderer.setRenderTarget(this.reflTarget);
        this.renderer.render(this.scene, this.reflCamera);
        this.renderer.setRenderTarget(null);
        this.renderer.clippingPlanes = [];
        this.sunLight.castShadow = prevCastShadow;
        water.mesh.visible = prevWaterVis;
        water.setRtxReflection(true, this.reflTarget.texture, this.reflMatrix);
      } else if (water) {
        water.setRtxReflection(false, null);
      }

      if (this.composer) {
        this.composer.render();
        this.lastDrawCalls = this.renderer.info.render.calls;
        this.lastTriangles = this.renderer.info.render.triangles;
        return;
      }
    } else if (water) {
      water.setRtxReflection(false, null);
    }

    this.renderer.render(this.scene, this.camera);
    this.lastDrawCalls = this.renderer.info.render.calls;
    this.lastTriangles = this.renderer.info.render.triangles;
  }
}

function lerpVal(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
