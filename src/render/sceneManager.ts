import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { QualityPreset } from '../input/settings';
import { clamp } from '../physics/math';
import { AtmosphereTheme } from './skyAtmosphere';
import type { StylizedWater } from './water';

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
  private qualityApplied = false;
  private shadowUpdateAccum = 0;
  private forceShadowRefresh = true;
  private sunGlowSprite: THREE.Sprite;
  private sunGlowMat: THREE.SpriteMaterial;
  private tempVec = new THREE.Vector3();
  private tempSunDir = new THREE.Vector3();
  private tempSunCol = new THREE.Color(0xfff4dd);
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private bloomEnabled = false;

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
    this.scene.fog = new THREE.FogExp2(0x9bd2f7, 0.00008);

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
    this.sunLight.shadow.normalBias = 0.6;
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
      depthTest: true,
      fog: false,
      toneMapped: false,
    });
    this.sunGlowSprite = new THREE.Sprite(this.sunGlowMat);
    this.sunGlowSprite.frustumCulled = false;
    this.sunGlowSprite.renderOrder = 1;
    this.scene.add(this.sunGlowSprite);

    // HDR composer for bloom (high/medium presets). RenderTarget carries MSAA
    // samples so we don't lose the direct-to-canvas AA; OutputPass applies the
    // same ACES tone mapping + sRGB the direct path uses.
    const rt = new THREE.WebGLRenderTarget(
      Math.max(1, window.innerWidth),
      Math.max(1, window.innerHeight),
      { type: THREE.HalfFloatType, samples: 4 },
    );
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, window.innerWidth / 2), Math.max(1, window.innerHeight / 2)),
      0.55,
      0.65,
      0.85,
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.setQuality(initialQuality);
    this.onResize();
    window.addEventListener('resize', () => this.onResize());
  }

  public setQuality(quality: QualityPreset): void {
    // applySettings() runs on EVERY time/weather change; re-applying the same
    // quality would dispose the shadow map and resize the composer each time
    // (GPU churn that can drop the WebGL context on weak devices). No-op when
    // unchanged after the first application.
    if (this.qualityApplied && quality === this.quality) return;
    this.qualityApplied = true;
    this.quality = quality;
    const isCoarsePointer = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
    const maxDpr = isCoarsePointer
      ? quality === 'high'
          ? 1.15
          : quality === 'medium'
            ? 0.90
            : 0.72
      : quality === 'high'
          ? 1.25
          : quality === 'medium'
            ? 1.0
            : 0.80;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    this.renderer.setPixelRatio(dpr);

    const shadowMapSize = isCoarsePointer
      ? quality === 'high'
          ? 768
          : 512
      : quality === 'high'
          ? 1024
          : quality === 'medium'
            ? 768
            : 512;

    const shadowHalf = quality === 'high' ? 230 : quality === 'medium' ? 170 : 120; // wider box: shadows no longer pop in at frame edges
    this.sunLight.shadow.camera.left = -shadowHalf;
    this.sunLight.shadow.camera.right = shadowHalf;
    this.sunLight.shadow.camera.top = shadowHalf;
    this.sunLight.shadow.camera.bottom = -shadowHalf;
    this.sunLight.shadow.camera.updateProjectionMatrix();

    this.camera.far = quality === 'high' ? 30000 : quality === 'medium' ? 23000 : 16000;
    this.camera.updateProjectionMatrix();

    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.sunLight.castShadow = quality !== 'low';

    // Bloom per preset: low = direct render (cheapest), medium = gentle,
    // high = full glow. Thresholds sit ABOVE sky/horizon HDR luminance
    // (~1.2-1.5 at dawn/sunset) so the bright horizon band never blooms
    // into vertical streaks — only the sun disc (x1.65+sprite), lamps,
    // tracers and windows glow.
    this.bloomEnabled = quality !== 'low' && this.composer !== null;
    if (this.bloomPass) {
      if (quality === 'high') {
        this.bloomPass.strength = 0.42;
        this.bloomPass.radius = 0.55;
        this.bloomPass.threshold = 1.6;
      } else {
        this.bloomPass.strength = 0.26;
        this.bloomPass.radius = 0.5;
        this.bloomPass.threshold = 1.7;
      }
    }
    if (this.sunLight.shadow.mapSize.width !== shadowMapSize) {
      this.sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }

    this.forceShadowRefresh = true;
    this.renderer.shadowMap.needsUpdate = true;
    this.onResize();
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
    const horizonBoost = isSun ? (Math.abs(activeDir.y) < 0.45 ? 0.45 : 0.26) : 0.18;
    const opacity = clamp(align * horizonBoost * weatherFade, 0, 0.42);

    this.sunGlowSprite.visible = this.quality !== 'low' && opacity > 0.01;
    if (this.sunGlowSprite.visible) {
      this.sunGlowSprite.position.set(
        this.camera.position.x + activeDir.x * 9200,
        this.camera.position.y + activeDir.y * 9200,
        this.camera.position.z + activeDir.z * 9200,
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

    // Exposure follows the day/night cycle with a wide mood range: bright by
    // day, deep and dark at night (moonlit ≠ dim day), plus a gloomy dim
    // under heavy overcast. Lightning flashes spike it back up briefly.
    const nightDim = 1.15 - theme.nightFactor * 0.35;
    const overcastDim = 1 - overcast * 0.15;
    this.renderer.toneMappingExposure = nightDim * overcastDim + lightningFlash * 0.25;
  }

  public updateShadowCenter(targetPos: THREE.Vector3, dt = 1 / 60): void {
    this.tempSunDir.copy(this.sunLight.position).sub(this.sunLight.target.position).normalize();
    // Texel-snap the shadow center to a 4 m grid so the frustum does not swim
    // every frame (edge shimmer / apparent pop-in while flying).
    this.sunLight.target.position.set(Math.round(targetPos.x / 4) * 4, 0, Math.round(targetPos.z / 4) * 4);
    this.sunLight.position.copy(this.sunLight.target.position).addScaledVector(this.tempSunDir, 2100);
    this.sunLight.target.updateMatrixWorld();

    if (this.sunLight.castShadow) {
      const interval = this.quality === 'high' ? 1 / 60 : 1 / 30;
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
    if (this.composer) {
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.composer.setSize(w, h);
      // Bloom runs at half resolution — visually identical glow, ~4x cheaper.
      this.bloomPass?.setSize(Math.max(1, Math.floor(w / 2)), Math.max(1, Math.floor(h / 2)));
    }
  }

  public render(water?: StylizedWater): void {
    void water;
    // Near plane is owned by CameraRig (0.08 in hood/cockpit view, pushed
    // out in chase views for depth precision). Do NOT touch it here: the
    // old origin-distance heuristic forced near=2.0 almost everywhere
    // (world origin is far from the action), clipping the cockpit
    // interior that lives <1 m from the camera.
    if (this.bloomEnabled && this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    this.lastDrawCalls = this.renderer.info.render.calls;
    this.lastTriangles = this.renderer.info.render.triangles;
  }
}

function lerpVal(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
