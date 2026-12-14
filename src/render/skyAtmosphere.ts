import * as THREE from 'three';
import { TimeOfDay } from '../input/settings';

export interface AtmosphereTheme {
  topColor: THREE.Color;
  horizonColor: THREE.Color;
  fogColor: THREE.Color;
  fogDensity: number;
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  godRayAlpha: number;
  cloudTint: THREE.Color;
  nightFactor: number; // 0 in day, 0.35 sunset, 1.0 dusk
}

const THEMES: Record<TimeOfDay, AtmosphereTheme> = {
  day: {
    topColor: new THREE.Color(0x2878d8),
    horizonColor: new THREE.Color(0xa6ddff),
    fogColor: new THREE.Color(0x9ed8fc),
    fogDensity: 0.00017,
    sunDir: new THREE.Vector3(0.45, 0.68, 0.58).normalize(),
    sunColor: new THREE.Color(0xfff5df),
    sunIntensity: 2.35,
    hemiSky: new THREE.Color(0xc2ebff),
    hemiGround: new THREE.Color(0x5d844c),
    hemiIntensity: 0.95,
    godRayAlpha: 0.14,
    cloudTint: new THREE.Color(0xffffff),
    nightFactor: 0.0,
  },
  sunset: {
    topColor: new THREE.Color(0x3a407a),
    horizonColor: new THREE.Color(0xff9b54),
    fogColor: new THREE.Color(0xf6a472),
    fogDensity: 0.00023,
    sunDir: new THREE.Vector3(-0.35, 0.18, -0.92).normalize(),
    sunColor: new THREE.Color(0xffb163),
    sunIntensity: 2.65,
    hemiSky: new THREE.Color(0xffb58a),
    hemiGround: new THREE.Color(0x4b3b4e),
    hemiIntensity: 0.85,
    godRayAlpha: 0.42,
    cloudTint: new THREE.Color(0xffd2b3),
    nightFactor: 0.38,
  },
  dusk: {
    topColor: new THREE.Color(0x09132b),
    horizonColor: new THREE.Color(0x274073),
    fogColor: new THREE.Color(0x1b2d54),
    fogDensity: 0.00026,
    sunDir: new THREE.Vector3(-0.65, 0.09, -0.75).normalize(),
    sunColor: new THREE.Color(0x88b4ff),
    sunIntensity: 0.95,
    hemiSky: new THREE.Color(0x47649e),
    hemiGround: new THREE.Color(0x1a2138),
    hemiIntensity: 0.68,
    godRayAlpha: 0.12,
    cloudTint: new THREE.Color(0x6b82ad),
    nightFactor: 1.0,
  },
};

interface CloudCluster {
  x: number;
  y: number;
  z: number;
  speed: number;
  scale: number;
}

export class SkyAtmosphere {
  public currentTheme: AtmosphereTheme = THEMES.day;
  public currentMode: TimeOfDay = 'day';

  private skyUniforms: {
    uTopColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uNightFactor: { value: number };
  };

  private sunDisc: THREE.Mesh;
  private godRaysGroup: THREE.Group;
  private godRayMat: THREE.MeshBasicMaterial;
  private cloudMesh: THREE.InstancedMesh;
  private cloudMat: THREE.MeshStandardMaterial;
  private clouds: CloudCluster[] = [];
  private readonly cloudPuffCount = 240;

  constructor(scene: THREE.Scene) {
    this.skyUniforms = {
      uTopColor: { value: THEMES.day.topColor.clone() },
      uHorizonColor: { value: THEMES.day.horizonColor.clone() },
      uSunDir: { value: THEMES.day.sunDir.clone() },
      uSunColor: { value: THEMES.day.sunColor.clone() },
      uNightFactor: { value: 0 },
    };

    const skyGeo = new THREE.SphereGeometry(7600, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: this.skyUniforms,
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uTopColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uNightFactor;
        varying vec3 vWorldDir;
        void main() {
          float h = clamp(vWorldDir.y, 0.0, 1.0);
          vec3 col = mix(uHorizonColor, uTopColor, pow(h, 0.55));
          float sunDot = max(dot(normalize(vWorldDir), normalize(uSunDir)), 0.0);
          col += uSunColor * pow(sunDot, 14.0) * (0.45 - 0.25 * uNightFactor);
          col += uSunColor * pow(sunDot, 180.0) * 1.1;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const skyDome = new THREE.Mesh(skyGeo, skyMat);
    skyDome.frustumCulled = false;
    scene.add(skyDome);

    // Bright blooming sun orb
    const sunGeo = new THREE.SphereGeometry(180, 16, 12);
    const sunMat = new THREE.MeshBasicMaterial({ color: 0xfff8dc, fog: false });
    this.sunDisc = new THREE.Mesh(sunGeo, sunMat);
    this.sunDisc.frustumCulled = false;
    scene.add(this.sunDisc);

    // Volumetric-style stylized god-ray shafts radiating around the sun
    this.godRaysGroup = new THREE.Group();
    const rayGeo = new THREE.PlaneGeometry(540, 2600);
    this.godRayMat = new THREE.MeshBasicMaterial({
      color: 0xffd08a,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });

    // Radial soft falloff texture for god rays
    const texCanvas = document.createElement('canvas');
    texCanvas.width = 64;
    texCanvas.height = 128;
    const tctx = texCanvas.getContext('2d')!;
    const grad = tctx.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0.0, 'rgba(255,255,255,0.65)');
    grad.addColorStop(0.45, 'rgba(255,240,210,0.22)');
    grad.addColorStop(1.0, 'rgba(255,240,210,0.0)');
    tctx.fillStyle = grad;
    tctx.fillRect(0, 0, 64, 128);
    // Horizontal bell curve fade
    const mask = tctx.createLinearGradient(0, 0, 64, 0);
    mask.addColorStop(0, 'rgba(0,0,0,1)');
    mask.addColorStop(0.5, 'rgba(0,0,0,0)');
    mask.addColorStop(1, 'rgba(0,0,0,1)');
    tctx.globalCompositeOperation = 'destination-out';
    tctx.fillStyle = mask;
    tctx.fillRect(0, 0, 64, 128);
    const rayTex = new THREE.CanvasTexture(texCanvas);
    this.godRayMat.map = rayTex;

    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(rayGeo, this.godRayMat);
      const ang = (i / 6) * Math.PI * 2;
      m.position.set(Math.cos(ang) * 280, -900, Math.sin(ang) * 280);
      m.rotation.z = Math.cos(ang) * 0.24;
      m.rotation.y = ang;
      this.godRaysGroup.add(m);
    }
    this.godRaysGroup.frustumCulled = false;
    scene.add(this.godRaysGroup);

    // Fluffy stylized toy clouds (InstancedMesh of smooth spheres)
    const puffGeo = new THREE.IcosahedronGeometry(1, 2);
    this.cloudMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.0,
    });
    this.cloudMesh = new THREE.InstancedMesh(puffGeo, this.cloudMat, this.cloudPuffCount);
    this.cloudMesh.frustumCulled = false;

    const clusterCount = 40;
    for (let i = 0; i < clusterCount; i++) {
      this.clouds.push({
        x: (Math.random() - 0.5) * 5600,
        y: 260 + Math.random() * 520,
        z: (Math.random() - 0.5) * 5600,
        speed: 4 + Math.random() * 6,
        scale: 28 + Math.random() * 34,
      });
    }
    this.updateCloudMatrices();
    scene.add(this.cloudMesh);
  }

  public applyTimeOfDay(
    mode: TimeOfDay,
    sunLight: THREE.DirectionalLight,
    hemiLight: THREE.HemisphereLight,
    scene: THREE.Scene,
  ): void {
    this.currentMode = mode;
    const t = THEMES[mode];
    this.currentTheme = t;

    this.skyUniforms.uTopColor.value.copy(t.topColor);
    this.skyUniforms.uHorizonColor.value.copy(t.horizonColor);
    this.skyUniforms.uSunDir.value.copy(t.sunDir);
    this.skyUniforms.uSunColor.value.copy(t.sunColor);
    this.skyUniforms.uNightFactor.value = t.nightFactor;

    sunLight.color.copy(t.sunColor);
    sunLight.intensity = t.sunIntensity;
    sunLight.position.copy(t.sunDir).multiplyScalar(1800);

    hemiLight.color.copy(t.hemiSky);
    hemiLight.groundColor.copy(t.hemiGround);
    hemiLight.intensity = t.hemiIntensity;

    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.copy(t.fogColor);
      scene.fog.density = t.fogDensity;
    }

    (this.sunDisc.material as THREE.MeshBasicMaterial).color.copy(t.sunColor).multiplyScalar(mode === 'dusk' ? 0.85 : 1.5);
    this.godRayMat.color.copy(t.sunColor);
    this.godRayMat.opacity = t.godRayAlpha;
    this.cloudMat.color.copy(t.cloudTint);
    this.cloudMat.emissive.copy(t.cloudTint);
    this.cloudMat.emissiveIntensity = mode === 'dusk' ? 0.18 : mode === 'sunset' ? 0.22 : 0.12;
  }

  private updateCloudMatrices(): void {
    const dummy = new THREE.Object3D();
    let idx = 0;
    const offsets = [
      [0, 0, 0, 1.3],
      [1.2, -0.2, 0.3, 0.95],
      [-1.2, -0.25, -0.2, 0.9],
      [0.5, 0.35, -0.6, 0.85],
      [-0.6, 0.25, 0.65, 0.8],
      [0.1, -0.3, 0.1, 1.05],
    ];
    for (const c of this.clouds) {
      for (const [ox, oy, oz, r] of offsets) {
        if (idx >= this.cloudPuffCount) break;
        dummy.position.set(c.x + ox * c.scale, c.y + oy * c.scale, c.z + oz * c.scale);
        dummy.scale.set(c.scale * r * 1.25, c.scale * r * 0.72, c.scale * r * 1.15);
        dummy.updateMatrix();
        this.cloudMesh.setMatrixAt(idx++, dummy.matrix);
      }
    }
    this.cloudMesh.instanceMatrix.needsUpdate = true;
  }

  public update(dt: number, cameraPos: THREE.Vector3): void {
    // Anchor sky dome & sun far relative to camera
    const sunWorld = this.currentTheme.sunDir.clone().multiplyScalar(5400).add(cameraPos);
    this.sunDisc.position.copy(sunWorld);
    this.godRaysGroup.position.copy(sunWorld);
    this.godRaysGroup.lookAt(cameraPos.x, 0, cameraPos.z);

    for (const c of this.clouds) {
      c.x += c.speed * dt;
      if (c.x > 3300) c.x = -3300;
    }
    this.updateCloudMatrices();
  }
}
