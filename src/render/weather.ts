import * as THREE from 'three';
import { WeatherMode } from '../input/settings';
import { Vec3, clamp, lerp } from '../physics/math';

export type WeatherCondition = Exclude<WeatherMode, 'auto'>;

export interface WeatherState {
  mode: WeatherMode;
  effective: WeatherCondition;
  overcast: number;       // 0..1 cloud cover & sky dimming
  rainIntensity: number;  // 0..1 rain density
  waveChop: number;       // 1.0 calm .. 2.3 stormy waves
  fogMultiplier: number;  // 1.0 (clear, ~10km+) .. 16 (storm, ~400m visibility)
  turbulence: number;     // 0..0.75 wind gust intensity
  lightningFlash: number; // 0..1 momentary storm lightning brightness
}

export const WEATHER_LABELS_RU: Record<WeatherMode, string> = {
  auto: 'Auto',
  clear: 'Clear',
  cloudy: 'Cloudy',
  rain: 'Rain',
  storm: 'Storm',
};

export const WEATHER_PRESETS: Record<
  WeatherCondition,
  { overcast: number; rainIntensity: number; waveChop: number; fogMultiplier: number; turbulence: number }
> = {
  clear: { overcast: 0.0, rainIntensity: 0.0, waveChop: 1.0, fogMultiplier: 1.0, turbulence: 0.0 },
  cloudy: { overcast: 0.56, rainIntensity: 0.0, waveChop: 1.32, fogMultiplier: 3.0, turbulence: 0.12 },
  rain: { overcast: 0.84, rainIntensity: 0.65, waveChop: 1.72, fogMultiplier: 9.0, turbulence: 0.36 },
  storm: { overcast: 1.0, rainIntensity: 1.0, waveChop: 2.30, fogMultiplier: 16.0, turbulence: 0.72 },
};

const AUTO_SEQUENCE: readonly WeatherCondition[] = ['clear', 'cloudy', 'rain', 'storm', 'cloudy'];

export function computeTurbulenceVector(timeSec: number, turbulence: number): Vec3 {
  if (turbulence <= 0.01) return { x: 0, y: 0, z: 0 };
  return {
    x: (Math.sin(timeSec * 1.9) * 0.6 + Math.cos(timeSec * 4.3) * 0.4) * turbulence * 3.8,
    y: (Math.sin(timeSec * 2.7 + 1.1) * 0.65 + Math.cos(timeSec * 5.7) * 0.35) * turbulence * 2.8,
    z: Math.sin(timeSec * 1.3 + 2.4) * turbulence * 2.0,
  };
}

export class WeatherSystem {
  public readonly state: WeatherState = {
    mode: 'auto',
    effective: 'clear',
    overcast: 0,
    rainIntensity: 0,
    waveChop: 1,
    fogMultiplier: 1,
    turbulence: 0,
    lightningFlash: 0,
  };

  private rainLines: THREE.LineSegments;
  private rainMat: THREE.LineBasicMaterial;
  private rainPositions: Float32Array;
  private readonly dropCount = 420;
  private readonly boxW = 120;
  private readonly boxH = 74;
  private readonly boxD = 120;

  private autoTimer = 0;
  private autoIndex = 0;
  private lightningCooldown = 6.0;
  private doubleFlashPending = 0;

  constructor(scene: THREE.Scene) {
    this.rainPositions = new Float32Array(this.dropCount * 6);
    for (let i = 0; i < this.dropCount; i++) {
      const rx = (Math.random() - 0.5) * this.boxW;
      const ry = Math.random() * this.boxH;
      const rz = (Math.random() - 0.5) * this.boxD;
      this.setDrop(i, rx, ry, rz);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    this.rainMat = new THREE.LineBasicMaterial({
      color: 0xcfe8ff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(geo, this.rainMat);
    this.rainLines.frustumCulled = false;
    this.rainLines.visible = false;
    scene.add(this.rainLines);
  }

  private setDrop(i: number, x: number, y: number, z: number): void {
    const idx = i * 6;
    this.rainPositions[idx] = x;
    this.rainPositions[idx + 1] = y;
    this.rainPositions[idx + 2] = z;
    // Slight wind slant
    this.rainPositions[idx + 3] = x + 0.18;
    this.rainPositions[idx + 4] = y - 1.15;
    this.rainPositions[idx + 5] = z + 0.1;
  }

  public setMode(mode: WeatherMode): void {
    this.state.mode = mode;
    if (mode === 'auto') {
      this.autoTimer = 0;
      this.autoIndex = 0;
      this.state.effective = AUTO_SEQUENCE[0];
    } else {
      this.state.effective = mode;
    }
  }

  public update(dt: number, cameraPos: THREE.Vector3): void {
    if (this.state.mode === 'auto') {
      this.autoTimer += dt;
      if (this.autoTimer >= 75) {
        this.autoTimer = 0;
        this.autoIndex = (this.autoIndex + 1) % AUTO_SEQUENCE.length;
      }
      this.state.effective = AUTO_SEQUENCE[this.autoIndex];
    } else {
      this.state.effective = this.state.mode;
    }

    const target = WEATHER_PRESETS[this.state.effective];
    // ~1.6/s: weather reads within ~2s of switching instead of lingering
    // as the previous sky for several seconds (playtester blocker).
    const blend = 1 - Math.exp(-1.6 * dt);
    this.state.overcast = lerp(this.state.overcast, target.overcast, blend);
    this.state.rainIntensity = lerp(this.state.rainIntensity, target.rainIntensity, blend);
    this.state.waveChop = lerp(this.state.waveChop, target.waveChop, blend);
    this.state.fogMultiplier = lerp(this.state.fogMultiplier, target.fogMultiplier, blend);
    this.state.turbulence = lerp(this.state.turbulence, target.turbulence, blend);

    // Storm lightning flashes
    this.state.lightningFlash = Math.max(0, this.state.lightningFlash - dt * 5.2);
    if (this.state.rainIntensity > 0.78) {
      this.lightningCooldown -= dt;
      if (this.doubleFlashPending > 0) {
        this.doubleFlashPending -= dt;
        if (this.doubleFlashPending <= 0) {
          this.state.lightningFlash = 0.75;
        }
      } else if (this.lightningCooldown <= 0) {
        this.state.lightningFlash = 1.0;
        this.doubleFlashPending = 0.14;
        this.lightningCooldown = 6.5 + Math.random() * 8.0;
      }
    }

    // Update 3D wrapping rain streaks around camera
    if (this.state.rainIntensity < 0.02) {
      this.rainLines.visible = false;
      return;
    }

    this.rainLines.visible = true;
    this.rainMat.opacity = clamp(this.state.rainIntensity * 0.30, 0, 0.32);
    this.rainLines.position.set(0, 0, 0);

    const fallSpeed = 42 + this.state.rainIntensity * 22;
    const halfW = this.boxW * 0.5;
    const halfH = this.boxH * 0.5;
    const halfD = this.boxD * 0.5;

    for (let i = 0; i < this.dropCount; i++) {
      const idx = i * 6;
      let x = this.rainPositions[idx] - 3.5 * dt;
      let y = this.rainPositions[idx + 1] - fallSpeed * dt;
      let z = this.rainPositions[idx + 2] - 2.0 * dt;

      // Wrap seamlessly inside camera box
      while (x - cameraPos.x < -halfW) x += this.boxW;
      while (x - cameraPos.x > halfW) x -= this.boxW;
      while (y - cameraPos.y < -halfH) y += this.boxH;
      while (y - cameraPos.y > halfH) y -= this.boxH;
      while (z - cameraPos.z < -halfD) z += this.boxD;
      while (z - cameraPos.z > halfD) z -= this.boxD;

      this.setDrop(i, x, y, z);
    }

    (this.rainLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }
}
