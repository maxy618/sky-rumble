import {
  DEFAULT_KEYBINDS,
  GameSettings,
  KEYBIND_LABELS_RU,
  Keybinds,
  QualityPreset,
  TimeOfDay,
  TouchMode,
  WeatherMode,
  formatKeyCode,
} from '../input/settings';
import { TIME_PRESET_HOURS } from '../render/skyAtmosphere';

function formatHourLabel(hour: number): string {
  const hNorm = ((hour % 24) + 24) % 24;
  const hh = Math.floor(hNorm);
  const mm = Math.floor((hNorm - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export interface MenuCallbacks {
  onStartFlight: () => void;
  onResumeFlight: () => void;
  onRespawn: () => void;
  onSettingsChanged: (settings: GameSettings) => void;
  onHourScrub: (hour: number) => void;
  onInstallPwa: () => void;
  onApplyPwaUpdate: () => void;
}

export class MenusView {
  private readonly root: HTMLElement;
  private readonly titleOverlay: HTMLElement;
  private readonly settingsModal: HTMLElement;
  private readonly updateBanner: HTMLElement;
  private readonly installTitleBtn: HTMLButtonElement;

  private settings: GameSettings;
  private callbacks: MenuCallbacks;
  private isPausedMode = false;
  private listeningKey: keyof Keybinds | null = null;

  constructor(container: HTMLElement, initialSettings: GameSettings, callbacks: MenuCallbacks) {
    this.settings = initialSettings;
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.className = 'menu-layer';
    this.root.innerHTML = `
      <!-- Live 3D Airfield Title Overlay -->
      <div class="title-overlay" id="title-overlay">
        <div class="title-header">
          <div class="title-badge">USSR · RANK I · BR 1.7</div>
          <h1 class="game-logo">SKY RUMBLE</h1>
          <div class="plane-subtitle">I-16 type 10 · 4 × 7.62 mm ShKAS</div>
        </div>

        <div class="title-actions">
          <button class="fly-btn" id="btn-fly">FLY</button>
          <div class="title-sub-icons">
            <button class="icon-pill icon-pill-lg" id="btn-title-tod" title="Time of Day">
              <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
            </button>
            <button class="icon-pill icon-pill-lg" id="btn-title-weather" title="Weather">
              <svg viewBox="0 0 24 24"><path d="M18 16H8a3.5 3.5 0 0 1-.5-6.9A5 5 0 0 1 17 10a3 3 0 0 1 1 6z"/><circle cx="17" cy="6" r="2"/></svg>
            </button>
            <button class="icon-pill icon-pill-lg" id="btn-title-settings" title="Settings &amp; Controls">
              <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.6 1.6 0 0 0-1.5 1z"/></svg>
            </button>
            <button class="icon-pill icon-pill-lg hidden" id="btn-title-install" title="Install App">
              <svg viewBox="0 0 24 24"><path d="M12 3v12m0 0l-4-4m4 4l4-4"/><path d="M5 17v2a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2"/></svg>
            </button>
          </div>
        </div>
      </div>

      <!-- Settings / Pause Overlay -->
      <div class="settings-modal hidden" id="settings-modal">
        <div class="settings-card">
          <div class="settings-head">
            <h2 id="settings-title">Settings</h2>
            <button class="close-x" id="btn-close-settings" aria-label="Close">✕</button>
          </div>

          <div class="settings-body">
            <div class="set-row">
              <span>Time of Day</span>
              <div class="seg-group" id="seg-tod">
                <button data-val="cycle">Cycle</button>
                <button data-val="dawn">Dawn</button>
                <button data-val="day">Day</button>
                <button data-val="sunset">Sunset</button>
                <button data-val="night">Night</button>
              </div>
            </div>

            <div class="set-row">
              <span>Clock (<span id="lbl-hour">10:30</span>)</span>
              <input type="range" id="rng-hour" min="0" max="239" />
            </div>

            <div class="set-row">
              <span>Weather</span>
              <div class="seg-group" id="seg-weather">
                <button data-val="auto">Auto</button>
                <button data-val="clear">Clear</button>
                <button data-val="cloudy">Cloudy</button>
                <button data-val="rain">Rain</button>
                <button data-val="storm">Storm</button>
              </div>
            </div>

            <div class="set-row">
              <span>Graphics</span>
              <div class="seg-group" id="seg-qual">
                <button data-val="low">Low</button>
                <button data-val="medium">Medium</button>
                <button data-val="high">High</button>
              </div>
            </div>

            <div class="set-row">
              <span>Touch HUD</span>
              <div class="seg-group" id="seg-touch">
                <button data-val="auto">Auto</button>
                <button data-val="on">On</button>
                <button data-val="off">Off</button>
              </div>
            </div>

            <div class="set-row">
              <span>SFX Volume</span>
              <input type="range" id="rng-sfx" min="0" max="100" />
            </div>

            <div class="set-row">
              <span>Music</span>
              <input type="range" id="rng-music" min="0" max="100" />
            </div>

            <div class="set-row">
              <span>Audio Output</span>
              <label class="toggle-chip">
                <input type="checkbox" id="chk-mute" />
                <span>Mute Audio</span>
              </label>
            </div>

            <div class="set-row">
              <span>Aim Sensitivity</span>
              <input type="range" id="rng-sens" min="30" max="220" />
            </div>

            <div class="set-row">
              <span>Invert Mouse (Y)</span>
              <label class="toggle-chip">
                <input type="checkbox" id="chk-inv-y" />
                <span>Invert</span>
              </label>
            </div>

            <div class="set-row">
              <span>FPS Counter</span>
              <label class="toggle-chip">
                <input type="checkbox" id="chk-show-fps" />
                <span>Show</span>
              </label>
            </div>

            <div class="keybinds-section">
              <div class="keybinds-head">
                <span>PC Controls (click to rebind)</span>
                <button class="text-link" id="btn-reset-keys">Reset</button>
              </div>
              <div class="keybinds-grid" id="keybinds-grid"></div>
              <div class="keybinds-hint">Throttle: Mouse Wheel (~10% to WEP) · Fire: LMB · Zoom: RMB · Cursor: Hold Alt</div>
            </div>
          </div>

          <div class="settings-foot">
            <button class="sec-btn hidden" id="btn-modal-respawn">Respawn</button>
            <button class="fly-btn fly-btn-sm" id="btn-resume">Resume</button>
          </div>
        </div>
      </div>

      <!-- PWA Update Toast -->
      <div class="pwa-update hidden" id="pwa-update">
        <span>New version of Sky Rumble available</span>
        <button id="btn-pwa-reload">Update</button>
      </div>
    `;
    container.appendChild(this.root);

    this.titleOverlay = this.root.querySelector('#title-overlay')!;
    this.settingsModal = this.root.querySelector('#settings-modal')!;
    this.updateBanner = this.root.querySelector('#pwa-update')!;
    this.installTitleBtn = this.root.querySelector('#btn-title-install')!;

    this.bindEvents();
    this.syncInputs();
  }

  private bindEvents(): void {
    this.root.querySelector('#btn-fly')!.addEventListener('click', () => {
      this.callbacks.onStartFlight();
    });

    this.root.querySelector('#btn-title-settings')!.addEventListener('click', () => {
      this.openSettings(false);
    });

    this.root.querySelector('#btn-title-tod')!.addEventListener('click', () => {
      const order: TimeOfDay[] = ['cycle', 'dawn', 'day', 'sunset', 'night'];
      const next = order[(order.indexOf(this.settings.timeOfDay) + 1) % order.length];
      this.settings.timeOfDay = next;
      this.syncInputs();
      this.callbacks.onSettingsChanged(this.settings);
    });

    this.root.querySelector('#btn-title-weather')!.addEventListener('click', () => {
      const order: WeatherMode[] = ['auto', 'clear', 'cloudy', 'rain', 'storm'];
      const next = order[(order.indexOf(this.settings.weather) + 1) % order.length];
      this.settings.weather = next;
      this.syncInputs();
      this.callbacks.onSettingsChanged(this.settings);
    });

    this.installTitleBtn.addEventListener('click', () => this.callbacks.onInstallPwa());
    this.root.querySelector('#btn-pwa-reload')!.addEventListener('click', () => this.callbacks.onApplyPwaUpdate());

    this.root.querySelector('#btn-close-settings')!.addEventListener('click', () => this.closeSettings());
    this.root.querySelector('#btn-resume')!.addEventListener('click', () => this.closeSettings());
    this.root.querySelector('#btn-modal-respawn')!.addEventListener('click', () => {
      this.closeSettings();
      this.callbacks.onRespawn();
    });

    const bindSeg = <T extends string>(selector: string, apply: (val: T) => void) => {
      const el = this.root.querySelector(selector)!;
      el.querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', () => {
          apply(btn.dataset.val as T);
          this.syncInputs();
          this.callbacks.onSettingsChanged(this.settings);
        });
      });
    };

    bindSeg<TimeOfDay>('#seg-tod', (v) => (this.settings.timeOfDay = v));
    bindSeg<WeatherMode>('#seg-weather', (v) => (this.settings.weather = v));
    bindSeg<QualityPreset>('#seg-qual', (v) => (this.settings.quality = v));
    bindSeg<TouchMode>('#seg-touch', (v) => (this.settings.touchMode = v));

    this.root.querySelector('#rng-hour')!.addEventListener('input', (e) => {
      const h = Number((e.target as HTMLInputElement).value) / 10;
      this.settings.customHour = h;
      this.settings.timeOfDay = 'cycle';
      this.syncInputs();
      this.callbacks.onHourScrub(h);
    });

    this.root.querySelector('#rng-sfx')!.addEventListener('input', (e) => {
      this.settings.sfxVolume = Number((e.target as HTMLInputElement).value) / 100;
      this.callbacks.onSettingsChanged(this.settings);
    });
    this.root.querySelector('#rng-music')!.addEventListener('input', (e) => {
      this.settings.musicVolume = Number((e.target as HTMLInputElement).value) / 100;
      this.callbacks.onSettingsChanged(this.settings);
    });
    this.root.querySelector('#rng-sens')!.addEventListener('input', (e) => {
      this.settings.mouseSensitivity = Number((e.target as HTMLInputElement).value) / 100;
      this.callbacks.onSettingsChanged(this.settings);
    });
    this.root.querySelector('#chk-mute')!.addEventListener('change', (e) => {
      this.settings.muted = (e.target as HTMLInputElement).checked;
      this.callbacks.onSettingsChanged(this.settings);
    });
    this.root.querySelector('#chk-inv-y')!.addEventListener('change', (e) => {
      this.settings.invertMouseY = (e.target as HTMLInputElement).checked;
      this.callbacks.onSettingsChanged(this.settings);
    });
    this.root.querySelector('#chk-show-fps')!.addEventListener('change', (e) => {
      this.settings.showFps = (e.target as HTMLInputElement).checked;
      this.callbacks.onSettingsChanged(this.settings);
    });

    this.root.querySelector('#btn-reset-keys')!.addEventListener('click', () => {
      this.settings.keybinds = { ...DEFAULT_KEYBINDS };
      this.renderKeybinds();
      this.callbacks.onSettingsChanged(this.settings);
    });

    window.addEventListener('keydown', (e) => {
      if (!this.listeningKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.code !== 'Escape') {
        this.settings.keybinds[this.listeningKey] = e.code;
        this.callbacks.onSettingsChanged(this.settings);
      }
      this.listeningKey = null;
      this.renderKeybinds();
    }, true);
  }

  public setTitleVisible(visible: boolean): void {
    this.titleOverlay.classList.toggle('hidden', !visible);
  }

  public openSettings(inFlightPause: boolean): void {
    this.isPausedMode = inFlightPause;
    this.root.querySelector('#settings-title')!.textContent = inFlightPause ? 'Pause & Settings' : 'Settings';
    this.root.querySelector('#btn-modal-respawn')!.classList.toggle('hidden', !inFlightPause);
    this.syncInputs();
    this.renderKeybinds();
    this.settingsModal.classList.remove('hidden');
  }

  public closeSettings(): void {
    this.listeningKey = null;
    this.settingsModal.classList.add('hidden');
    if (this.isPausedMode) {
      this.callbacks.onResumeFlight();
    }
  }

  public isSettingsOpen(): boolean {
    return !this.settingsModal.classList.contains('hidden');
  }

  public setInstallAvailable(avail: boolean): void {
    this.installTitleBtn.classList.toggle('hidden', !avail);
  }

  public showUpdateBanner(): void {
    this.updateBanner.classList.remove('hidden');
  }

  public syncSettings(settings: GameSettings): void {
    this.settings = settings;
    this.syncInputs();
  }

  public setClockHour(hour: number): void {
    const hNorm = ((hour % 24) + 24) % 24;
    const rng = this.root.querySelector('#rng-hour') as HTMLInputElement | null;
    const lbl = this.root.querySelector('#lbl-hour');
    if (rng) rng.value = String(Math.round(hNorm * 10));
    if (lbl) lbl.textContent = formatHourLabel(hNorm);
  }

  private syncInputs(): void {
    const syncSeg = (selector: string, val: string) => {
      this.root.querySelectorAll(`${selector} button`).forEach((b) => {
        b.classList.toggle('active', (b as HTMLButtonElement).dataset.val === val);
      });
    };
    syncSeg('#seg-tod', this.settings.timeOfDay);
    syncSeg('#seg-weather', this.settings.weather);
    syncSeg('#seg-qual', this.settings.quality);
    syncSeg('#seg-touch', this.settings.touchMode);

    const displayHour =
      this.settings.timeOfDay === 'cycle'
        ? this.settings.customHour
        : TIME_PRESET_HOURS[this.settings.timeOfDay];
    this.setClockHour(displayHour);

    (this.root.querySelector('#rng-sfx') as HTMLInputElement).value = String(Math.round(this.settings.sfxVolume * 100));
    (this.root.querySelector('#rng-music') as HTMLInputElement).value = String(Math.round(this.settings.musicVolume * 100));
    (this.root.querySelector('#rng-sens') as HTMLInputElement).value = String(Math.round(this.settings.mouseSensitivity * 100));
    (this.root.querySelector('#chk-mute') as HTMLInputElement).checked = this.settings.muted;
    (this.root.querySelector('#chk-inv-y') as HTMLInputElement).checked = this.settings.invertMouseY;
    (this.root.querySelector('#chk-show-fps') as HTMLInputElement).checked = this.settings.showFps;
  }

  private renderKeybinds(): void {
    const grid = this.root.querySelector('#keybinds-grid')!;
    grid.innerHTML = '';
    for (const key of Object.keys(KEYBIND_LABELS_RU) as Array<keyof Keybinds>) {
      const row = document.createElement('div');
      row.className = 'kb-item';
      const lbl = document.createElement('span');
      lbl.textContent = KEYBIND_LABELS_RU[key];
      const btn = document.createElement('button');
      btn.className = 'kb-btn' + (this.listeningKey === key ? ' listening' : '');
      btn.textContent = this.listeningKey === key ? 'Press key…' : formatKeyCode(this.settings.keybinds[key]);
      btn.addEventListener('click', () => {
        this.listeningKey = key;
        this.renderKeybinds();
      });
      row.append(lbl, btn);
      grid.appendChild(row);
    }
  }
}
