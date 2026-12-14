import * as THREE from 'three';
import { AircraftEntity } from '../entities/aircraftEntity';
import { TimeOfDay, WeatherMode } from '../input/settings';
import { FLAPS_LABELS_RU, FlightState } from '../physics/aerodynamics';
import { getTotalAmmo } from '../physics/ballistics';
import { Vec3 } from '../physics/math';
import { DamageDoll } from './damageDoll';

export interface HudCallbacks {
  onToggleTimeOfDay: () => void;
  onToggleWeather: () => void;
  onCycleQuality: () => void;
  onToggleMute: () => void;
  onOpenSettings: () => void;
  onRespawn: () => void;
  onInstallPwa: () => void;
}

export class HudView {
  private readonly root: HTMLElement;
  private readonly telemetryEl: HTMLElement;
  private readonly tagsEl: HTMLElement;
  private readonly cursorCircle: HTMLElement;
  private readonly noseCross: HTMLElement;
  private readonly leadPip: HTMLElement;
  private readonly hitMarker: HTMLElement;
  private readonly radarCanvas: HTMLCanvasElement;
  private readonly radarCtx: CanvasRenderingContext2D;
  private readonly toastEl: HTMLElement;
  private readonly todBtn: HTMLButtonElement;
  private readonly weatherBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly installBtn: HTMLButtonElement;

  public readonly damageDoll: DamageDoll;
  private toastTimer = 0;
  private hitTimer = 0;
  private projVec = new THREE.Vector3();

  constructor(container: HTMLElement, callbacks: HudCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'hud-layer hidden';
    this.root.innerHTML = `
      <div class="wt-telemetry">
        <div class="wt-telem-lines" id="wt-telem-lines"></div>
        <div class="wt-tags" id="wt-tags"></div>
      </div>

      <div class="hud-top-right">
        <div class="quick-icons">
          <button class="icon-pill" id="btn-tod" title="Время суток">
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v3m0 14v3M4.9 4.9l2.1 2.1m10 10l2.1 2.1M2 12h3m14 0h3M4.9 19.1l2.1-2.1m10-10l2.1-2.1"/></svg>
          </button>
          <button class="icon-pill" id="btn-weather" title="Погода">
            <svg viewBox="0 0 24 24"><path d="M18 17H7a4 4 0 0 1-.8-7.9A5.5 5.5 0 0 1 17 10a3.5 3.5 0 0 1 1 7z"/></svg>
          </button>
          <button class="icon-pill" id="btn-quality" title="Качество графики">
            <svg viewBox="0 0 24 24"><path d="M4 17l6-6 4 4 6-8"/><path d="M16 7h4v4"/></svg>
          </button>
          <button class="icon-pill" id="btn-mute" title="Звук">
            <svg viewBox="0 0 24 24"><path d="M11 5L6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7m2.8-9.8a9 9 0 0 1 0 12.6"/></svg>
          </button>
          <button class="icon-pill" id="btn-respawn" title="На ВПП (R)">
            <svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>
          </button>
          <button class="icon-pill" id="btn-settings" title="Настройки (Esc)">
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.6 1.6 0 0 0-1.5 1z"/></svg>
          </button>
          <button class="icon-pill hidden" id="btn-install-hud" title="Установить приложение">
            <svg viewBox="0 0 24 24"><path d="M12 3v12m0 0l-4-4m4 4l4-4"/><path d="M5 17v2a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2"/></svg>
          </button>
        </div>
        <canvas class="mini-radar" width="112" height="112"></canvas>
      </div>

      <div class="reticle-cursor" id="reticle-cursor"></div>
      <div class="reticle-nose" id="reticle-nose">
        <svg viewBox="0 0 36 36" width="32" height="32">
          <path d="M18 4v8M18 24v8M4 18h8M24 18h8" stroke="rgba(255,255,255,0.88)" stroke-width="1.7" stroke-linecap="round"/>
          <circle cx="18" cy="18" r="2.1" fill="#ffdf5d"/>
        </svg>
      </div>
      <div class="reticle-lead hidden" id="reticle-lead"></div>
      <div class="reticle-hit hidden" id="reticle-hit">
        <svg viewBox="0 0 28 28" width="28" height="28">
          <path d="M5 5l6 6M23 5l-6 6M5 23l6-6M23 23l-6-6" stroke="#ff5e42" stroke-width="2.4" stroke-linecap="round"/>
        </svg>
      </div>

      <div class="hud-toast hidden" id="hud-toast"></div>
    `;
    container.appendChild(this.root);

    this.telemetryEl = this.root.querySelector('#wt-telem-lines')!;
    this.tagsEl = this.root.querySelector('#wt-tags')!;
    this.cursorCircle = this.root.querySelector('#reticle-cursor')!;
    this.noseCross = this.root.querySelector('#reticle-nose')!;
    this.leadPip = this.root.querySelector('#reticle-lead')!;
    this.hitMarker = this.root.querySelector('#reticle-hit')!;
    this.toastEl = this.root.querySelector('#hud-toast')!;
    this.radarCanvas = this.root.querySelector('.mini-radar')!;
    this.radarCtx = this.radarCanvas.getContext('2d')!;
    this.todBtn = this.root.querySelector('#btn-tod')!;
    this.weatherBtn = this.root.querySelector('#btn-weather')!;
    this.muteBtn = this.root.querySelector('#btn-mute')!;
    this.installBtn = this.root.querySelector('#btn-install-hud')!;

    this.damageDoll = new DamageDoll(this.root);

    this.todBtn.addEventListener('click', callbacks.onToggleTimeOfDay);
    this.weatherBtn.addEventListener('click', callbacks.onToggleWeather);
    this.root.querySelector('#btn-quality')!.addEventListener('click', callbacks.onCycleQuality);
    this.muteBtn.addEventListener('click', callbacks.onToggleMute);
    this.root.querySelector('#btn-respawn')!.addEventListener('click', callbacks.onRespawn);
    this.root.querySelector('#btn-settings')!.addEventListener('click', callbacks.onOpenSettings);
    this.installBtn.addEventListener('click', callbacks.onInstallPwa);
  }

  public setVisible(visible: boolean): void {
    this.root.classList.toggle('hidden', !visible);
  }

  public setInstallAvailable(avail: boolean): void {
    this.installBtn.classList.toggle('hidden', !avail);
  }

  public setMuteState(muted: boolean): void {
    this.muteBtn.classList.toggle('is-muted', muted);
  }

  public setTimeOfDayIcon(mode: TimeOfDay): void {
    if (mode === 'cycle') {
      this.todBtn.innerHTML = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`;
    } else if (mode === 'day') {
      this.todBtn.innerHTML = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v3m0 14v3M4.9 4.9l2.1 2.1m10 10l2.1 2.1M2 12h3m14 0h3M4.9 19.1l2.1-2.1m10-10l2.1-2.1"/></svg>`;
    } else if (mode === 'dawn' || mode === 'sunset') {
      this.todBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M17 18a5 5 0 0 0-10 0"/><line x1="12" y1="3" x2="12" y2="9"/><line x1="4.2" y1="10.2" x2="5.6" y2="11.6"/><line x1="19.8" y1="10.2" x2="18.4" y2="11.6"/><line x1="2" y1="18" x2="22" y2="18"/></svg>`;
    } else {
      this.todBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>`;
    }
  }

  public setWeatherIcon(mode: WeatherMode): void {
    if (mode === 'auto') {
      this.weatherBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M18 16H8a3.5 3.5 0 0 1-.5-6.9A5 5 0 0 1 17 10a3 3 0 0 1 1 6z"/><circle cx="17" cy="6" r="2"/></svg>`;
    } else if (mode === 'clear') {
      this.weatherBtn.innerHTML = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="5"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2"/></svg>`;
    } else if (mode === 'cloudy') {
      this.weatherBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M18 17H7a4 4 0 0 1-.8-7.9A5.5 5.5 0 0 1 17 10a3.5 3.5 0 0 1 1 7z"/></svg>`;
    } else if (mode === 'rain') {
      this.weatherBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M18 14H7a4 4 0 0 1-.8-7.9A5.5 5.5 0 0 1 17 7a3.5 3.5 0 0 1 1 7z"/><path d="M8 17l-1 3m5-3l-1 3m5-3l-1 3"/></svg>`;
    } else {
      this.weatherBtn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M18 14H7a4 4 0 0 1-.8-7.9A5.5 5.5 0 0 1 17 7a3.5 3.5 0 0 1 1 7z"/><path d="M13 14l-2 4h3l-2 4"/></svg>`;
    }
  }

  public showToast(msg: string, duration = 2.6): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    this.toastTimer = duration;
  }

  public triggerHitMarker(): void {
    this.hitTimer = 0.16;
  }

  public update(
    dt: number,
    player: AircraftEntity,
    aimDir: Vec3,
    camera: THREE.PerspectiveCamera,
    targets: readonly AircraftEntity[],
    freeLook: boolean,
  ): void {
    const f = player.flight;

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.add('hidden');
    }

    if (this.hitTimer > 0) {
      this.hitTimer -= dt;
      this.hitMarker.classList.toggle('hidden', this.hitTimer <= 0);
    }

    // 1. Borderless War Thunder Text Telemetry
    const thrPct = Math.round(f.throttle * 100);
    const isWep = f.throttle > 1.01;
    const thrText = isWep ? `WEP` : `${thrPct}%`;
    const thrCls = isWep ? (f.wepTemp > 0.78 ? 'telem-danger' : 'telem-wep') : '';
    const ias = Math.round(f.iasKmh);
    const alt = Math.max(0, Math.round(f.pos.y));
    const ammo = getTotalAmmo(player.guns);
    const gTxt = f.gLoad.toFixed(1);

    this.telemetryEl.innerHTML = `
      <div class="telem-row ${thrCls}"><span class="telem-k">THR</span><span class="telem-v">${thrText}</span></div>
      <div class="telem-row"><span class="telem-k">IAS</span><span class="telem-v">${ias} км/ч</span></div>
      <div class="telem-row"><span class="telem-k">ALT</span><span class="telem-v">${alt} м</span></div>
      <div class="telem-row"><span class="telem-k">G</span><span class="telem-v">${gTxt}</span></div>
      <div class="telem-row"><span class="telem-k">ШКАС</span><span class="telem-v">${ammo}</span></div>
    `;

    const tags: string[] = [];
    if (f.gearDown || f.gearPos > 0.05) {
      tags.push(`<span class="wt-tag">${f.gearPos > 0.95 ? 'ШАССИ' : 'ШАССИ…'}</span>`);
    }
    if (f.flapsStage > 0) {
      tags.push(`<span class="wt-tag">ЗАКРЫЛКИ: ${FLAPS_LABELS_RU[f.flapsStage]}</span>`);
    }
    if (f.isStalling) {
      tags.push(`<span class="wt-tag wt-tag-warn">СВАЛИВАНИЕ</span>`);
    }
    if (f.isOverspeed) {
      tags.push(`<span class="wt-tag wt-tag-danger">ФЛАТТЕР!</span>`);
    }
    if (Math.abs(f.gLoad) > 7.5) {
      tags.push(`<span class="wt-tag wt-tag-warn">ПЕРЕГРУЗКА ${gTxt}G</span>`);
    }
    if (player.damage.engineDead) {
      tags.push(`<span class="wt-tag wt-tag-danger">ДВИГАТЕЛЬ ОТКАЗАЛ</span>`);
    }
    this.tagsEl.innerHTML = tags.join('');

    // 2. Dual War Thunder Aim Reticle + Nose Cross + Lead Pip
    const w = window.innerWidth;
    const h = window.innerHeight;

    // Cursor circle from aimDir projected ahead of plane
    const aimWorld = new THREE.Vector3(
      f.pos.x + aimDir.x * 800,
      f.pos.y + aimDir.y * 800,
      f.pos.z + aimDir.z * 800,
    );
    const aimScreen = this.projectToScreen(aimWorld, camera, w, h);
    if (aimScreen && !freeLook) {
      this.cursorCircle.classList.remove('hidden');
      this.cursorCircle.style.transform = `translate(${aimScreen.x}px, ${aimScreen.y}px) translate(-50%, -50%)`;
    } else {
      this.cursorCircle.classList.add('hidden');
    }

    // Nose cross (where guns actually point)
    const q = new THREE.Quaternion(f.quat.x, f.quat.y, f.quat.z, f.quat.w);
    const noseWorld = new THREE.Vector3(0, 0, -800).applyQuaternion(q).add(new THREE.Vector3(f.pos.x, f.pos.y, f.pos.z));
    const noseScreen = this.projectToScreen(noseWorld, camera, w, h);
    if (noseScreen) {
      this.noseCross.classList.remove('hidden');
      this.noseCross.style.transform = `translate(${noseScreen.x}px, ${noseScreen.y}px) translate(-50%, -50%)`;
      this.hitMarker.style.transform = `translate(${noseScreen.x}px, ${noseScreen.y}px) translate(-50%, -50%)`;
    } else {
      this.noseCross.classList.add('hidden');
    }

    // Arcade lead indicator for nearest airborne AI within 950m in front
    let bestTarget: AircraftEntity | null = null;
    let bestDist = 950;
    for (const t of targets) {
      if (t.isParked || t.damage.destroyed) continue;
      const d = Math.hypot(t.flight.pos.x - f.pos.x, t.flight.pos.y - f.pos.y, t.flight.pos.z - f.pos.z);
      if (d < bestDist) {
        bestDist = d;
        bestTarget = t;
      }
    }

    if (bestTarget && !freeLook) {
      const tof = bestDist / 825; // ShKAS muzzle velocity
      const leadWorld = new THREE.Vector3(
        bestTarget.flight.pos.x + bestTarget.flight.vel.x * tof,
        bestTarget.flight.pos.y + bestTarget.flight.vel.y * tof + 0.5 * 9.81 * tof * tof,
        bestTarget.flight.pos.z + bestTarget.flight.vel.z * tof,
      );
      const leadScreen = this.projectToScreen(leadWorld, camera, w, h);
      if (leadScreen) {
        this.leadPip.classList.remove('hidden');
        this.leadPip.style.transform = `translate(${leadScreen.x}px, ${leadScreen.y}px) translate(-50%, -50%)`;
      } else {
        this.leadPip.classList.add('hidden');
      }
    } else {
      this.leadPip.classList.add('hidden');
    }

    // 3. Damage Paper-Doll
    this.damageDoll.update(player.damage);

    // 4. Ultra-clean Transparent Radar
    this.drawRadar(f, targets);
  }

  private projectToScreen(worldPos: THREE.Vector3, camera: THREE.PerspectiveCamera, w: number, h: number): { x: number; y: number } | null {
    this.projVec.copy(worldPos).project(camera);
    if (this.projVec.z > 1) return null;
    return {
      x: (this.projVec.x * 0.5 + 0.5) * w,
      y: (-this.projVec.y * 0.5 + 0.5) * h,
    };
  }

  private drawRadar(f: FlightState, targets: readonly AircraftEntity[]): void {
    const ctx = this.radarCtx;
    const size = this.radarCanvas.width;
    const cx = size * 0.5;
    const cy = size * 0.5;
    const r = cx - 4;
    const rangeM = 1900;

    ctx.clearRect(0, 0, size, size);

    // Subtle translucent ring
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(12, 22, 36, 0.24)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Rotate relative to player heading
    const q = new THREE.Quaternion(f.quat.x, f.quat.y, f.quat.z, f.quat.w);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    const heading = Math.atan2(fwd.x, -fwd.z);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-heading);

    // Draw Runway line on radar so pilot can always find home!
    const toRadar = (wx: number, wz: number) => {
      const dx = ((wx - f.pos.x) / rangeM) * r;
      const dz = ((wz - f.pos.z) / rangeM) * r;
      return [dx, dz] as const;
    };

    const [r1x, r1z] = toRadar(0, -430);
    const [r2x, r2z] = toRadar(0, 410);
    ctx.beginPath();
    ctx.moveTo(r1x, r1z);
    ctx.lineTo(r2x, r2z);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Target dots
    for (const t of targets) {
      if (t.damage.destroyed) continue;
      let [tx, tz] = toRadar(t.flight.pos.x, t.flight.pos.z);
      const d = Math.hypot(tx, tz);
      if (d > r - 4) {
        tx = (tx / d) * (r - 4);
        tz = (tz / d) * (r - 4);
      }
      ctx.beginPath();
      ctx.arc(tx, tz, t.isParked ? 2.1 : 3.2, 0, Math.PI * 2);
      ctx.fillStyle = t.isParked ? 'rgba(255, 220, 120, 0.7)' : t.livery.minimapColor;
      ctx.fill();
    }
    ctx.restore();

    // Player center chevron
    ctx.beginPath();
    ctx.moveTo(cx, cy - 5);
    ctx.lineTo(cx + 3.5, cy + 4);
    ctx.lineTo(cx - 3.5, cy + 4);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  }
}
