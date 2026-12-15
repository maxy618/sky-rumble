import { WeaponSpec } from '../data/weapons';
import { clamp } from '../physics/math';

type AudioSlotId =
  | 'engine_radial'
  | 'mg_762'
  | 'cannon_20'
  | 'wind'
  | 'hit_metal'
  | 'wing_rip'
  | 'gear_click'
  | 'flyby'
  | 'bgm';

const ALL_SLOTS: readonly AudioSlotId[] = [
  'engine_radial',
  'mg_762',
  'cannon_20',
  'hit_metal',
  'wing_rip',
  'gear_click',
  'flyby',
  'bgm',
];

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;

  private buffers = new Map<AudioSlotId, AudioBuffer>();
  private loadingStarted = false;
  private unlocked = false;

  private engineSource: AudioBufferSourceNode | null = null;
  private engineGain: GainNode | null = null;
  private engineLowShelf: BiquadFilterNode | null = null;
  private engineNotch: BiquadFilterNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;

  private windSource: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  private bgmSource: AudioBufferSourceNode | null = null;

  private sfxVol = 0.78;
  private musicVol = 0.35;
  private muted = false;
  private lastShotSoundMs = 0;
  private lastFlybyMs = 0;

  private preferredExt(): 'ogg' | 'mp3' {
    if (typeof Audio === 'undefined') return 'mp3';
    const a = new Audio();
    return a.canPlayType('audio/ogg; codecs="vorbis"') !== '' ? 'ogg' : 'mp3';
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.masterGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();

      this.sfxGain.connect(this.masterGain);
      this.musicGain.connect(this.masterGain);
      // Gentle bus compressor so the louder engine/wind never clip harshly.
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 18;
      comp.ratio.value = 8;
      comp.attack.value = 0.004;
      comp.release.value = 0.18;
      this.masterGain.disconnect();
      this.masterGain.connect(comp);
      comp.connect(this.ctx.destination);
      this.applyVolumes();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().then(() => this.startContinuousLoops());
    } else if (this.buffers.size > 0) {
      this.startContinuousLoops();
    }
    this.unlocked = true;
    if (!this.loadingStarted) {
      this.loadingStarted = true;
      void this.loadAll();
    }
  }

  public getLoadedCount(): number {
    return this.buffers.size;
  }

  public getContextState(): string {
    return this.ctx?.state ?? 'none';
  }

  private async decodeSlot(id: AudioSlotId, ext: 'ogg' | 'mp3'): Promise<AudioBuffer | null> {
    if (!this.ctx) return null;
    try {
      const resp = await fetch(`./assets/audio/${id}.${ext}`);
      if (!resp.ok) return null;
      const arr = await resp.arrayBuffer();
      return await this.ctx.decodeAudioData(arr);
    } catch {
      return null;
    }
  }

  private async loadAll(): Promise<void> {
    if (!this.ctx) return;
    const primaryExt = this.preferredExt();
    const fallbackExt: 'ogg' | 'mp3' = primaryExt === 'ogg' ? 'mp3' : 'ogg';
    await Promise.all(
      ALL_SLOTS.map(async (id) => {
        const buf = (await this.decodeSlot(id, primaryExt)) ?? (await this.decodeSlot(id, fallbackExt));
        if (buf) {
          this.buffers.set(id, buf);
        }
      }),
    );
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().then(() => this.startContinuousLoops());
    } else {
      this.startContinuousLoops();
    }
  }

  private startContinuousLoops(): void {
    if (!this.ctx || !this.sfxGain || !this.musicGain) return;

    const engBuf = this.buffers.get('engine_radial');
    if (engBuf && !this.engineSource) {
      const src = this.ctx.createBufferSource();
      src.buffer = engBuf;
      src.loop = true;

      // Warm radial chain: deep lowshelf body, gentle presence dip (no harsh
      // notch honk), lowpass that opens with RPM so the engine breathes.
      const lowShelf = this.ctx.createBiquadFilter();
      lowShelf.type = 'lowshelf';
      lowShelf.frequency.value = 115;
      lowShelf.gain.value = 5.0;

      const notch = this.ctx.createBiquadFilter();
      notch.type = 'peaking';
      notch.frequency.value = 1200;
      notch.Q.value = 0.5;
      notch.gain.value = -4.0;

      const warmth = this.ctx.createBiquadFilter();
      warmth.type = 'peaking';
      warmth.frequency.value = 240;
      warmth.Q.value = 0.7;
      warmth.gain.value = 3.0;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.4;
      filter.frequency.value = 520;

      const gain = this.ctx.createGain();
      gain.gain.value = 0.0;

      src.connect(lowShelf);
      lowShelf.connect(warmth);
      warmth.connect(notch);
      notch.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxGain);
      src.start();
      this.engineSource = src;
      this.engineLowShelf = lowShelf;
      this.engineNotch = notch;
      this.engineFilter = filter;
      this.engineGain = gain;
    }

    // Wind: synthesized pink-ish noise (the recorded wind file whistled
    // horribly through the lowpass). One-pole pink approximation + slow
    // gust LFO = a deep, pleasant rush with no whistle.
    if (!this.windSource) {
      const sr = this.ctx.sampleRate;
      const len = sr * 4;
      const buf = this.ctx.createBuffer(1, len, sr);
      const data = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029591;
        b1 = 0.985 * b1 + white * 0.032534;
        b2 = 0.95 * b2 + white * 0.048056;
        data[i] = (b0 + b1 + b2 + white * 0.05) * 3.2;
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      const wFilter = this.ctx.createBiquadFilter();
      wFilter.type = 'lowpass';
      wFilter.Q.value = 0.4;
      wFilter.frequency.value = 380;

      const gain = this.ctx.createGain();
      gain.gain.value = 0.0;

      const lfo = this.ctx.createOscillator();
      lfo.frequency.value = 0.13;
      const lfoGain = this.ctx.createGain();
      lfoGain.gain.value = 0.04;
      lfo.connect(lfoGain);
      lfoGain.connect(gain.gain);
      lfo.start();

      src.connect(wFilter);
      wFilter.connect(gain);
      gain.connect(this.sfxGain);
      src.start();
      this.windSource = src;
      this.windFilter = wFilter;
      this.windGain = gain;
    }

    const bgmBuf = this.buffers.get('bgm');
    if (bgmBuf && !this.bgmSource) {
      const src = this.ctx.createBufferSource();
      src.buffer = bgmBuf;
      src.loop = true;
      src.connect(this.musicGain);
      src.start();
      this.bgmSource = src;
    }
  }

  public setVolumes(sfx: number, music: number, muted: boolean): void {
    this.sfxVol = clamp(sfx, 0, 1);
    this.musicVol = clamp(music, 0, 1);
    this.muted = muted;
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.ctx || !this.masterGain || !this.sfxGain || !this.musicGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 1, now, 0.03);
    this.sfxGain.gain.setTargetAtTime(this.sfxVol, now, 0.03);
    this.musicGain.gain.setTargetAtTime(this.musicVol, now, 0.04);
  }

  public updateFlightAudio(rpm: number, iasKmh: number, engineAlive: boolean, inFlight: boolean): void {
    if (!this.ctx || !this.unlocked) return;
    const now = this.ctx.currentTime;

    if (this.engineSource && this.engineGain && this.engineFilter) {
      if (!engineAlive) {
        this.engineGain.gain.setTargetAtTime(0, now, 0.12);
      } else {
        const rate = clamp(0.62 + rpm * 0.78 + Math.sin(now * 3.1) * 0.015, 0.6, 1.48);
        this.engineSource.playbackRate.setTargetAtTime(rate, now, 0.08);
        this.engineFilter.frequency.setTargetAtTime(340 + rpm * 850, now, 0.08);
        if (this.engineNotch && this.engineLowShelf) {
          this.engineNotch.frequency.setTargetAtTime(1180 * clamp(rate, 0.75, 1.15), now, 0.1);
        }
        const targetGain = inFlight ? 0.34 + rpm * 0.42 : 0.22;
        this.engineGain.gain.setTargetAtTime(targetGain, now, 0.08);
      }
    }

    if (this.windGain) {
      const windLevel = inFlight ? clamp(Math.pow(iasKmh / 440, 1.6) * 0.30, 0.015, 0.30) : 0.015;
      this.windGain.gain.setTargetAtTime(windLevel, now, 0.12);
      if (this.windFilter) {
        this.windFilter.frequency.setTargetAtTime(300 + clamp(iasKmh / 450, 0, 1) * 420, now, 0.15);
      }
    }
  }

  public playWeaponShot(weapon: WeaponSpec, pan: number, isPlayer: boolean, distanceM = 0): void {
    if (!this.ctx || !this.sfxGain || !this.unlocked || this.muted) return;
    if (!isPlayer && distanceM > 480) return;
    const nowMs = performance.now();
    // Rate-limit overlapping acoustic voices slightly so 10v10 battles stay crisp & punchy
    const minIntervalMs = isPlayer ? 42 : 60;
    if (nowMs - this.lastShotSoundMs < minIntervalMs) return;
    this.lastShotSoundMs = nowMs;

    const slot: AudioSlotId = weapon.audioCategory === 'cannon_20' ? 'cannon_20' : 'mg_762';
    const buf = this.buffers.get(slot);
    if (!buf) return;

    const distGain = isPlayer ? 0.42 : clamp(1 - distanceM / 480, 0, 1) * 0.22;
    if (distGain < 0.02) return;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const jitter = 0.96 + Math.random() * 0.08;
    src.playbackRate.value = weapon.audioPitch * jitter;

    const gain = this.ctx.createGain();
    gain.gain.value = distGain;

    if (this.ctx.createStereoPanner) {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = clamp(pan, -0.85, 0.85);
      src.connect(gain);
      gain.connect(panner);
      panner.connect(this.sfxGain);
    } else {
      src.connect(gain);
      gain.connect(this.sfxGain);
    }
    src.start();
  }

  public playHitConfirm(): void {
    this.playOneShot('hit_metal', 0.35, 0.95 + Math.random() * 0.15);
  }

  public playCriticalHit(): void {
    this.playOneShot('hit_metal', 0.48, 1.32);
  }

  public playKillConfirm(): void {
    this.playOneShot('wing_rip', 0.56, 1.15);
    this.playOneShot('hit_metal', 0.45, 1.48);
  }

  public playReloadClick(): void {
    this.playOneShot('gear_click', 0.42, 1.25);
  }

  public playWingRip(): void {
    this.playOneShot('wing_rip', 0.62, 0.92 + Math.random() * 0.12);
  }

  public playGearOrFlaps(): void {
    this.playOneShot('gear_click', 0.38, 1.0);
  }

  public playFlyby(distanceM: number): void {
    const now = performance.now();
    if (now - this.lastFlybyMs < 3800) return;
    this.lastFlybyMs = now;
    const vol = clamp((1 - distanceM / 220) * 0.45, 0, 0.45);
    if (vol > 0.05) {
      this.playOneShot('flyby', vol, 0.95 + Math.random() * 0.12);
    }
  }

  private playOneShot(slot: AudioSlotId, volume: number, pitch = 1.0): void {
    if (!this.ctx || !this.sfxGain || !this.unlocked || this.muted) return;
    const buf = this.buffers.get(slot);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = pitch;
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    src.connect(gain);
    gain.connect(this.sfxGain);
    src.start();
  }
}
