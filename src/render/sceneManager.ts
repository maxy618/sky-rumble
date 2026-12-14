import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { QualityPreset } from '../input/settings';

export class SceneManager {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;

  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private quality: QualityPreset = 'high';

  constructor(canvas: HTMLCanvasElement, initialQuality: QualityPreset) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x9bd2f7, 0.00022);

    this.camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.4, 9500);

    this.hemiLight = new THREE.HemisphereLight(0xbbe6ff, 0x5c7f48, 0.92);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff4dd, 2.35);
    this.sunLight.position.set(1100, 1400, 900);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.camera.near = 50;
    this.sunLight.shadow.camera.far = 3600;
    const shadowHalf = 420;
    this.sunLight.shadow.camera.left = -shadowHalf;
    this.sunLight.shadow.camera.right = shadowHalf;
    this.sunLight.shadow.camera.top = shadowHalf;
    this.sunLight.shadow.camera.bottom = -shadowHalf;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.setupComposer();
    this.setQuality(initialQuality);
    this.onResize();
    window.addEventListener('resize', () => this.onResize());
  }

  private setupComposer(): void {
    const size = new THREE.Vector2(window.innerWidth, window.innerHeight);
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(size, 0.36, 0.55, 0.86);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
  }

  public setQuality(quality: QualityPreset): void {
    this.quality = quality;
    const maxDpr = quality === 'high' ? 2.0 : quality === 'medium' ? 1.5 : 1.0;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    this.renderer.setPixelRatio(dpr);

    const shadowMapSize = quality === 'high' ? 2048 : quality === 'medium' ? 1024 : 512;
    this.sunLight.castShadow = quality !== 'low';
    if (this.sunLight.shadow.mapSize.width !== shadowMapSize) {
      this.sunLight.shadow.mapSize.set(shadowMapSize, shadowMapSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }

    if (this.bloomPass) {
      this.bloomPass.enabled = quality !== 'low';
      this.bloomPass.strength = quality === 'high' ? 0.36 : 0.24;
    }

    this.onResize();
  }

  public getQuality(): QualityPreset {
    return this.quality;
  }

  public updateShadowCenter(targetPos: THREE.Vector3): void {
    // Keep shadow frustum anchored smoothly around player so airfield & aircraft stay razor-sharp
    const sunDir = this.sunLight.position.clone().sub(this.sunLight.target.position).normalize();
    this.sunLight.target.position.set(targetPos.x, 0, targetPos.z);
    this.sunLight.position.copy(this.sunLight.target.position).addScaledVector(sunDir, 1800);
    this.sunLight.target.updateMatrixWorld();
  }

  public onResize(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer?.setSize(w, h);
    this.bloomPass?.setSize(w, h);
  }

  public render(): void {
    if (this.quality !== 'low' && this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
