import { AircraftSpec, AIRCRAFT_SPECS } from '../data/aircraft';
import { BOMBS, getBombSpec } from '../data/bombs';
import {
  GROUND_VEHICLE_CATEGORIES,
  GROUND_VEHICLE_ROSTER,
  GROUND_VEHICLE_SPECS,
  GroundVehicleSpec,
  RESERVED_GROUND_CATEGORIES,
} from '../data/vehicleTypes';
import { WEAPONS } from '../data/weapons';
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

export const APP_VERSION = 'v0.7.0';

/** Hangar order: the starter I-16 first, then the two Rank I additions. */
export const SELECTABLE_AIRCRAFT: readonly AircraftSpec[] = [
  AIRCRAFT_SPECS.i16_type10,
  AIRCRAFT_SPECS.i153,
  AIRCRAFT_SPECS.lagg3_11,
];

/** Rank I USSR ground roster showcased in the hangar (one per Rank I class). */
export const SELECTABLE_GROUND: readonly GroundVehicleSpec[] = GROUND_VEHICLE_ROSTER.map(
  (id) => GROUND_VEHICLE_SPECS[id],
);

export type HangarTab = 'aircraft' | 'ground';

function groundStatBars(spec: GroundVehicleSpec): { armor: number; firepower: number; speed: number } {
  const norm = (v: number, lo: number, hi: number) => Math.max(0.06, Math.min(1, (v - lo) / (hi - lo)));
  return {
    armor: norm(spec.armorFrontMm, 0, 34),
    firepower: Math.max(0.06, Math.min(1, spec.firepowerIndex)),
    speed: norm(spec.maxSpeedKmh, 24, 64),
  };
}

/**
 * Card bars are derived from the actual flight and gun data, so the hangar
 * never advertises numbers the aircraft does not have. Each returns 0..1.
 */
function aircraftStatBars(spec: AircraftSpec): { speed: number; turn: number; firepower: number } {
  const powerToWeight = spec.enginePowerHp / spec.massKg;
  const wingLoading = spec.massKg / spec.wingAreaM2;
  let dps = 0;
  for (const gun of spec.guns) {
    const w = WEAPONS[gun.weaponId];
    if (!w) continue;
    dps += w.damage * (w.rpm / 60);
  }
  const norm = (v: number, lo: number, hi: number) => Math.max(0.06, Math.min(1, (v - lo) / (hi - lo)));
  return {
    speed: norm(powerToWeight, 0.34, 0.58),
    turn: 1 - norm(wingLoading, 72, 178),
    firepower: norm(dps, 560, 1080),
  };
}

function bombLoadLabel(spec: AircraftSpec): string {
  if (!spec.bombs || spec.bombs.length === 0) return 'No bombs';
  const counts = new Map<string, number>();
  for (const rack of spec.bombs) counts.set(rack.bombId, (counts.get(rack.bombId) ?? 0) + rack.count);
  return [...counts.entries()]
    .map(([id, n]) => `${n} × ${getBombSpec(id)?.name ?? BOMBS[id]?.name ?? id}`)
    .join(' · ');
}

function gunLoadLabel(spec: AircraftSpec): string {
  const counts = new Map<string, number>();
  for (const gun of spec.guns) counts.set(gun.weaponId, (counts.get(gun.weaponId) ?? 0) + 1);
  return [...counts.entries()]
    .map(([id, n]) => `${n} × ${WEAPONS[id]?.name ?? id}`)
    .join(' + ');
}

function statBarHtml(label: string, frac: number): string {
  const pct = Math.round(Math.max(0.06, Math.min(1, frac)) * 100);
  return `<div class="hangar-stat"><span>${label}</span><i><b style="width:${pct}%"></b></i></div>`;
}

function formatHourLabel(hour: number): string {
  const hNorm = ((hour % 24) + 24) % 24;
  const hh = Math.floor(hNorm);
  const mm = Math.floor((hNorm - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export interface MatchSummaryData {
  winner: 'blue' | 'red';
  blueScore: number;
  redScore: number;
  playerKills: number;
  playerDeaths: number;
  playerBalloons: number;
}

export interface MenuCallbacks {
  onStartFlight: () => void;
  onResumeFlight: () => void;
  onRespawn: () => void;
  onPlayAgain: () => void;
  onSelectAircraft: (spec: AircraftSpec) => void;
  /** Ground roster selection; `null` restores the aircraft apron preview. */
  onSelectGroundVehicle?: (spec: GroundVehicleSpec | null) => void;
  onSettingsChanged: (settings: GameSettings) => void;
  onHourScrub: (hour: number) => void;
  onInstallPwa: () => Promise<'prompted' | 'unavailable'>;
  onApplyPwaUpdate: () => void;
  onCheckForUpdate: () => Promise<'updated' | 'up-to-date'>;
}

function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const mql = window.matchMedia?.('(display-mode: standalone)').matches;
  const iosStandalone = (navigator as unknown as { standalone?: boolean }).standalone === true;
  return Boolean(mql || iosStandalone);
}

export class MenusView {
  private readonly root: HTMLElement;
  private readonly titleOverlay: HTMLElement;
  private readonly settingsModal: HTMLElement;
  private readonly matchModal: HTMLElement;
  private readonly updateBanner: HTMLElement;
  private readonly installCard: HTMLElement;
  private readonly installHint: HTMLElement;
  private readonly installTitleBtn: HTMLButtonElement;
  private readonly checkUpdateBtn: HTMLButtonElement;
  private readonly updateStatusText: HTMLElement;
  private readonly hangarCardsEl: HTMLElement;
  private readonly hangarCards = new Map<string, HTMLButtonElement>();
  private readonly hangarLabelEl: HTMLElement;
  private readonly hangarTabsEl: HTMLElement;
  private readonly reservedSlotsEl: HTMLElement;
  private selectedAircraftId = SELECTABLE_AIRCRAFT[0].id;
  private selectedGroundId: string | null = null;
  private activeTab: HangarTab = 'aircraft';

  private settings: GameSettings;
  private callbacks: MenuCallbacks;
  private isPausedMode = false;
  private listeningKey: keyof Keybinds | null = null;
  private installDismissed = (() => {
    try { return localStorage.getItem('sr-install-dismissed') === '1'; } catch { return false; }
  })();
  private hasNativeInstallPrompt = false;
  private hasPendingUpdate = false;

  constructor(container: HTMLElement, initialSettings: GameSettings, callbacks: MenuCallbacks) {
    this.settings = initialSettings;
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.className = 'menu-layer';
    this.root.innerHTML = `
      <!-- Live 3D Airfield Title Overlay -->
      <div class="title-overlay" id="title-overlay">
        <div class="title-header">
          <div class="title-badge">USSR · RANK I · BR 1.7 · ${APP_VERSION}</div>
          <h1 class="game-logo">SKY RUMBLE</h1>
          <div class="plane-subtitle" id="plane-subtitle">I-16 type 10 · 4 × 7.62 mm ShKAS</div>
        </div>

        <div class="hangar" id="hangar">
          <div class="hangar-head">
            <div class="hangar-label" id="hangar-label">SELECT AIRCRAFT · USSR · RANK I</div>
            <div class="hangar-tabs" id="hangar-tabs" role="tablist">
              <button type="button" class="hangar-tab is-active" data-tab="aircraft" role="tab" aria-selected="true">AIRCRAFT</button>
              <button type="button" class="hangar-tab" data-tab="ground" role="tab" aria-selected="false">GROUND</button>
            </div>
          </div>
          <div class="hangar-cards" id="hangar-cards"></div>
          <div class="reserved-slots hidden" id="reserved-slots"></div>
        </div>

        <div class="title-bottom-stack">
          <!-- Proactive Install App Prompt Card (auto-hidden when already installed) -->
          <div class="pwa-install-card hidden" id="pwa-install-card">
            <img class="pwa-install-icon" src="./icons/icon-192.png" alt="Sky Rumble" />
            <div class="pwa-install-copy">
              <div class="pwa-install-title">Install Sky Rumble</div>
              <div class="pwa-install-sub" id="pwa-install-hint">Play offline in full-screen landscape without browser bars</div>
            </div>
            <button class="fly-btn fly-btn-sm" id="btn-install-card">Install</button>
            <button class="close-x pwa-install-dismiss" id="btn-install-dismiss" aria-label="Dismiss">✕</button>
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
              <button class="icon-pill icon-pill-lg" id="btn-title-update" title="Check for Updates (${APP_VERSION})">
                <svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 0 0-15.4-6.4L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 15.4 6.4L21 16"/><path d="M21 21v-5h-5"/></svg>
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

            <div class="set-row set-row-update">
              <div>
                <span>App Version (${APP_VERSION})</span>
                <div class="update-sub" id="update-status-text">Ready</div>
              </div>
              <button class="sec-btn" id="btn-check-update">Update</button>
            </div>

            <div class="keybinds-section">
              <div class="keybinds-head">
                <span>PC Controls (click to rebind)</span>
                <button class="text-link" id="btn-reset-keys">Reset</button>
              </div>
              <div class="keybinds-grid" id="keybinds-grid"></div>
              <div class="keybinds-hint">Throttle: Mouse Wheel (~10% to WEP) · Fire: LMB / Space · Zoom: RMB · Free-Look: C · Cursor: Hold Alt</div>
            </div>
          </div>

          <div class="settings-foot">
            <button class="sec-btn hidden" id="btn-modal-respawn">Respawn</button>
            <button class="fly-btn fly-btn-sm" id="btn-resume">Resume</button>
          </div>
        </div>
      </div>

      <!-- End-of-Match Victory / Defeat Summary Modal (First to 20 Points) -->
      <div class="settings-modal hidden" id="match-modal">
        <div class="settings-card match-card">
          <div class="match-banner" id="match-banner">VICTORY</div>
          <div class="match-score-line" id="match-score-line">BLUE 20 — 14 RED</div>
          <div class="match-stats-grid">
            <div class="match-stat"><span class="ms-k">AIR KILLS</span><span class="ms-v" id="ms-kills">0</span></div>
            <div class="match-stat"><span class="ms-k">LOSSES</span><span class="ms-v" id="ms-deaths">0</span></div>
            <div class="match-stat"><span class="ms-k">BALLOONS</span><span class="ms-v" id="ms-balloons">0</span></div>
          </div>
          <div class="match-foot">
            <button class="fly-btn" id="btn-play-again">PLAY AGAIN</button>
          </div>
        </div>
      </div>

      <!-- Bottom PWA Update Toast (never overlaps top score bar!) -->
      <div class="pwa-update hidden" id="pwa-update">
        <span>Update ready (${APP_VERSION})</span>
        <button id="btn-pwa-reload">Reload</button>
      </div>
    `;
    container.appendChild(this.root);

    this.titleOverlay = this.root.querySelector('#title-overlay')!;
    this.settingsModal = this.root.querySelector('#settings-modal')!;
    this.matchModal = this.root.querySelector('#match-modal')!;
    this.updateBanner = this.root.querySelector('#pwa-update')!;
    this.installCard = this.root.querySelector('#pwa-install-card')!;
    this.installHint = this.root.querySelector('#pwa-install-hint')!;
    this.installTitleBtn = this.root.querySelector('#btn-title-install')!;
    this.checkUpdateBtn = this.root.querySelector('#btn-check-update')!;
    this.updateStatusText = this.root.querySelector('#update-status-text')!;
    this.hangarCardsEl = this.root.querySelector('#hangar-cards')!;
    this.hangarLabelEl = this.root.querySelector('#hangar-label')!;
    this.hangarTabsEl = this.root.querySelector('#hangar-tabs')!;
    this.reservedSlotsEl = this.root.querySelector('#reserved-slots')!;
    this.hangarTabsEl.querySelectorAll<HTMLButtonElement>('.hangar-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab === 'ground' ? 'ground' : 'aircraft';
        this.setHangarTab(tab);
      });
    });

    this.buildHangar();
    this.bindEvents();
    this.syncInputs();
    this.refreshInstallCardVisibility();
  }

  private refreshInstallCardVisibility(): void {
    const showCard = !isRunningStandalone() && !this.installDismissed;
    this.installCard.classList.toggle('hidden', !showCard);
  }

  /** Aircraft tab: three Rank I cards built from their real flight data. */
  private buildAircraftCards(): void {
    this.hangarCardsEl.innerHTML = '';
    this.hangarCards.clear();
    this.hangarCardsEl.className = 'hangar-cards';
    this.reservedSlotsEl.classList.add('hidden');
    for (const spec of SELECTABLE_AIRCRAFT) {
      const bars = aircraftStatBars(spec);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hangar-card';
      btn.dataset.aircraft = spec.id;
      btn.innerHTML = `
        <div class="hangar-card-head">
          <span class="hangar-name">${spec.nameRu}</span>
          <span class="hangar-br">BR ${spec.battleRating}</span>
        </div>
        <div class="hangar-tag">${spec.tagline ?? ''}</div>
        <div class="hangar-stats">
          ${statBarHtml('Speed', bars.speed)}
          ${statBarHtml('Turn', bars.turn)}
          ${statBarHtml('Firepower', bars.firepower)}
        </div>
        <div class="hangar-meta">
          <span>${spec.engineName}</span>
          <span>${gunLoadLabel(spec)}</span>
          <span>${bombLoadLabel(spec)}</span>
        </div>`;
      btn.addEventListener('click', () => this.selectAircraft(spec.id));
      this.hangarCardsEl.appendChild(btn);
      this.hangarCards.set(spec.id, btn);
    }
    this.syncAircraftSelection();
  }

  /** Ground tab: one Rank I vehicle per class + reserved future-class slots. */
  private buildGroundCards(): void {
    this.hangarCardsEl.innerHTML = '';
    this.hangarCards.clear();
    this.hangarCardsEl.className = 'hangar-cards is-ground';
    for (const spec of SELECTABLE_GROUND) {
      const bars = groundStatBars(spec);
      const cat = GROUND_VEHICLE_CATEGORIES[spec.category];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hangar-card hangar-card-ground';
      btn.dataset.ground = spec.id;
      btn.innerHTML = `
        <div class="hangar-card-head">
          <span class="hangar-name">${spec.nameRu}</span>
          <span class="hangar-br">${spec.battleRating}</span>
        </div>
        <div class="hangar-class">${cat.label.toUpperCase()} · ${spec.year}</div>
        <div class="hangar-tag">${spec.tagline}</div>
        <div class="hangar-stats">
          ${statBarHtml('Armor', bars.armor)}
          ${statBarHtml('Firepower', bars.firepower)}
          ${statBarHtml('Speed', bars.speed)}
        </div>
        <div class="hangar-meta">
          <span>${spec.armamentLabel}</span>
          <span>${spec.crew} crew · ${spec.massKg / 1000} t · ${spec.engineName}</span>
        </div>`;
      btn.addEventListener('click', () => this.selectGroundVehicle(spec.id));
      this.hangarCardsEl.appendChild(btn);
      this.hangarCards.set(spec.id, btn);
    }
    // Reserved class hooks: visible in the roster, never selectable
    this.reservedSlotsEl.innerHTML = '';
    this.reservedSlotsEl.classList.remove('hidden');
    for (const catId of RESERVED_GROUND_CATEGORIES) {
      const cat = GROUND_VEHICLE_CATEGORIES[catId];
      const slot = document.createElement('div');
      slot.className = 'reserved-slot';
      slot.dataset.reserved = catId;
      slot.innerHTML = `
        <span class="reserved-name">${cat.label}</span>
        <span class="reserved-badge">RESERVED</span>
        <span class="reserved-note">${cat.note ?? ''}</span>`;
      this.reservedSlotsEl.appendChild(slot);
    }
    this.syncGroundSelection();
  }

  private buildHangar(): void {
    if (this.activeTab === 'ground') {
      this.hangarLabelEl.textContent = 'GROUND ROSTER · USSR · RANK I';
      this.buildGroundCards();
    } else {
      this.hangarLabelEl.textContent = 'SELECT AIRCRAFT · USSR · RANK I';
      this.buildAircraftCards();
    }
    for (const btn of this.hangarTabsEl.querySelectorAll<HTMLButtonElement>('.hangar-tab')) {
      const active = btn.dataset.tab === this.activeTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    this.syncSubtitle();
  }

  public setHangarTab(tab: HangarTab): void {
    if (tab === this.activeTab) return;
    this.activeTab = tab;
    if (tab === 'aircraft') {
      this.selectedGroundId = null;
      this.callbacks.onSelectGroundVehicle?.(null);
    }
    this.buildHangar();
  }

  public get hangarTab(): HangarTab {
    return this.activeTab;
  }

  private selectAircraft(id: string): void {
    if (id === this.selectedAircraftId) return;
    this.selectedAircraftId = id;
    this.syncAircraftSelection();
    this.callbacks.onSelectAircraft(this.selectedAircraft);
  }

  /** Syncs the hangar without firing a callback (used by tests and respawns). */
  public setSelectedAircraft(id: string): void {
    if (!this.hangarCards.has(id)) return;
    this.selectedAircraftId = id;
    this.syncAircraftSelection();
  }

  public get selectedAircraft(): AircraftSpec {
    return this.hangarCards.has(this.selectedAircraftId)
      ? SELECTABLE_AIRCRAFT.find((s) => s.id === this.selectedAircraftId) ?? SELECTABLE_AIRCRAFT[0]
      : SELECTABLE_AIRCRAFT[0];
  }

  /** Selects a ground vehicle in the hangar (switches to the ground tab). */
  public selectGroundVehicle(id: string): void {
    const spec = SELECTABLE_GROUND.find((s) => s.id === id);
    if (!spec) return;
    if (this.activeTab !== 'ground') {
      this.activeTab = 'ground';
      this.buildHangar();
      this.selectedGroundId = id;
      this.syncGroundSelection();
      this.callbacks.onSelectGroundVehicle?.(spec);
      return;
    }
    if (id === this.selectedGroundId) return;
    this.selectedGroundId = id;
    this.syncGroundSelection();
    this.callbacks.onSelectGroundVehicle?.(spec);
  }

  public get selectedGroundVehicle(): GroundVehicleSpec | null {
    if (!this.selectedGroundId) return null;
    return SELECTABLE_GROUND.find((s) => s.id === this.selectedGroundId) ?? null;
  }

  private syncGroundSelection(): void {
    for (const [id, card] of this.hangarCards) {
      const active = id === this.selectedGroundId;
      card.classList.toggle('is-selected', active);
      card.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    this.syncSubtitle();
  }

  private syncSubtitle(): void {
    const subtitle = this.root.querySelector('#plane-subtitle');
    if (!subtitle) return;
    if (this.activeTab === 'ground') {
      const g = this.selectedGroundVehicle;
      subtitle.textContent = g
        ? `${g.nameRu} · ${g.armamentLabel}`
        : 'GROUND ROSTER · USSR RANK I · HANGAR SHOWCASE';
      return;
    }
    const spec = this.selectedAircraft;
    subtitle.textContent = `${spec.nameRu} · ${gunLoadLabel(spec)}`;
  }

  private syncAircraftSelection(): void {
    for (const [id, card] of this.hangarCards) {
      const active = id === this.selectedAircraftId;
      card.classList.toggle('is-selected', active);
      card.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    this.syncSubtitle();
  }

  private async handleInstallClick(): Promise<void> {
    const res = await this.callbacks.onInstallPwa();
    if (res === 'unavailable' && !this.hasNativeInstallPrompt) {
      const ua = navigator.userAgent || '';
      const isIos = /iPad|iPhone|iPod/i.test(ua);
      this.installHint.textContent = isIos
        ? 'Tap Share (↑) → "Add to Home Screen"'
        : 'Open browser menu (⋮) → "Install Sky Rumble"';
    }
  }

  private async handleUpdateCheckClick(): Promise<void> {
    this.checkUpdateBtn.disabled = true;
    this.updateStatusText.textContent = 'Checking…';
    const res = await this.callbacks.onCheckForUpdate();
    this.checkUpdateBtn.disabled = false;
    if (res === 'updated') {
      this.hasPendingUpdate = true;
      this.updateStatusText.textContent = 'Update ready · Reloading…';
      this.callbacks.onApplyPwaUpdate();
    } else {
      this.updateStatusText.textContent = `Up to date (${APP_VERSION}) · Tap again to force reload`;
      this.checkUpdateBtn.textContent = 'Reload App';
    }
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

    this.root.querySelector('#btn-title-update')!.addEventListener('click', () => {
      this.openSettings(false);
      void this.handleUpdateCheckClick();
    });

    this.installTitleBtn.addEventListener('click', () => {
      void this.handleInstallClick();
    });
    this.root.querySelector('#btn-install-card')!.addEventListener('click', () => {
      void this.handleInstallClick();
    });
    this.root.querySelector('#btn-install-dismiss')!.addEventListener('click', () => {
      this.installDismissed = true;
      try { localStorage.setItem('sr-install-dismissed', '1'); } catch { /* private mode */ }
      this.refreshInstallCardVisibility();
    });

    this.checkUpdateBtn.addEventListener('click', () => {
      if (this.checkUpdateBtn.textContent === 'Reload App' || this.hasPendingUpdate) {
        this.callbacks.onApplyPwaUpdate();
      } else {
        void this.handleUpdateCheckClick();
      }
    });

    this.root.querySelector('#btn-pwa-reload')!.addEventListener('click', () => this.callbacks.onApplyPwaUpdate());

    this.root.querySelector('#btn-close-settings')!.addEventListener('click', () => this.closeSettings());
    this.root.querySelector('#btn-resume')!.addEventListener('click', () => this.closeSettings());
    this.root.querySelector('#btn-modal-respawn')!.addEventListener('click', () => {
      this.closeSettings();
      this.callbacks.onRespawn();
    });
    this.root.querySelector('#btn-play-again')!.addEventListener('click', () => {
      this.hideMatchResult();
      this.callbacks.onPlayAgain();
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

    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.listeningKey) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.code !== 'Escape') {
          this.settings.keybinds[this.listeningKey] = e.code;
          this.callbacks.onSettingsChanged(this.settings);
        }
        this.listeningKey = null;
        this.renderKeybinds();
      },
      true,
    );
  }

  public setTitleVisible(visible: boolean): void {
    this.titleOverlay.classList.toggle('hidden', !visible);
    if (visible) this.refreshInstallCardVisibility();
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

  public showMatchResult(data: MatchSummaryData): void {
    const isWin = data.winner === 'blue';
    const banner = this.root.querySelector('#match-banner')!;
    banner.textContent = isWin ? 'VICTORY' : 'DEFEAT';
    banner.classList.toggle('is-win', isWin);
    banner.classList.toggle('is-loss', !isWin);
    this.root.querySelector('#match-score-line')!.textContent = `BLUE ${data.blueScore} — ${data.redScore} RED`;
    this.root.querySelector('#ms-kills')!.textContent = String(data.playerKills);
    this.root.querySelector('#ms-deaths')!.textContent = String(data.playerDeaths);
    this.root.querySelector('#ms-balloons')!.textContent = String(data.playerBalloons);
    this.matchModal.classList.remove('hidden');
  }

  public hideMatchResult(): void {
    this.matchModal.classList.add('hidden');
  }

  public setInstallAvailable(avail: boolean): void {
    this.hasNativeInstallPrompt = avail;
    this.installTitleBtn.classList.toggle('hidden', !avail);
    this.refreshInstallCardVisibility();
  }

  public markInstalled(): void {
    this.installDismissed = true;
    this.hasNativeInstallPrompt = false;
    this.installTitleBtn.classList.add('hidden');
    this.installCard.classList.add('hidden');
  }

  public showUpdateBanner(): void {
    this.hasPendingUpdate = true;
    this.updateStatusText.textContent = 'New version ready to load';
    this.checkUpdateBtn.textContent = 'Reload App';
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
