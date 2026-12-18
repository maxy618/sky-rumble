import * as THREE from 'three';
import { AircraftEntity } from '../entities/aircraftEntity';
import { FLAPS_LABELS_RU, FlightState } from '../physics/aerodynamics';
import { computeBallisticLeadPoint, getActiveMagAmmo, getReloadRemaining, getReserveAmmo } from '../physics/ballistics';
import { DamageSeverity } from '../physics/damage';
import { Vec3, clamp, lerp, qSlerp } from '../physics/math';
import { AIRFIELDS } from '../world/islandTerrain';
import { DamageDoll } from './damageDoll';

export type ToastStyle = 'info' | 'hit' | 'crit' | 'kill' | 'danger';

const TOAST_PRIORITY: Record<ToastStyle, number> = {
  hit: 0,
  info: 1,
  crit: 2,
  danger: 3,
  kill: 4,
};

export interface HudTeamStats {
  blueAlive: number;
  redAlive: number;
  blueKills: number;
  redKills: number;
  blueScore: number;
  redScore: number;
  scoreLimit: number;
  matchWinner: 'blue' | 'red' | null;
}

export interface HudCallbacks {
  onOpenSettings: () => void;
  onInstallPwa: () => void;
  onToggleWeapon: () => void;
}

export interface HudCombatTarget {
  id: string;
  kind: 'infantry' | 'aa' | 'base';
  team: 'blue' | 'red';
  label: string;
  pos: Vec3;
  hpFrac: number;
  dist: number;
}

export interface HudCombatState {
  weapon: 'guns' | 'bombs';
  /** One row per gun type with live ammunition, as in War Thunder's left panel. */
  gunGroups: ReadonlyArray<{ name: string; ammo: number }>;
  bombsRemaining: number;
  bombName: string;
  bombSolution: { point: Vec3; timeSec: number } | null;
  groundMarkers: readonly HudCombatTarget[];
}

interface PooledEnemyMarker {
  el: HTMLDivElement;
  labelEl: HTMLDivElement;
  distEl: HTMLDivElement;
}

interface KillFeedEntry {
  el: HTMLDivElement;
  ttl: number;
}

function formatFuelClock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

export class HudView {
  private readonly root: HTMLElement;
  private readonly telemetryEl: HTMLElement;
  private readonly tagsEl: HTMLElement;
  private readonly engineLinesEl: HTMLElement;
  private readonly centerWarnEl: HTMLElement;
  private readonly teamScoreEl: HTMLElement;
  private readonly fpsEl: HTMLElement;
  private readonly enemyMarkersEl: HTMLElement;
  private readonly groundMarkersEl: HTMLElement;
  private readonly weaponPanelEl: HTMLElement;
  private readonly bombsightEl: HTMLElement;
  private readonly bombsightMetaEl: HTMLElement;
  private readonly gVignetteEl: HTMLElement;
  private readonly cursorCircle: HTMLElement;
  private readonly noseCross: HTMLElement;
  /** Up to 3 lead circles + dotted lines (user request): nearest enemies in
   *  the look cone that pass the ballistic checks each get one. */
  private readonly leadPips: HTMLElement[] = [];
  private readonly leadDotGroups: SVGGElement[] = [];
  private readonly hitMarker: HTMLElement;
  private readonly hitConfirmEl: HTMLElement;
  private hitConfirmTimer = 0;
  private readonly radarCanvas: HTMLCanvasElement;
  private readonly radarCtx: CanvasRenderingContext2D;
  private readonly toastEl: HTMLElement;
  private readonly installBtn: HTMLButtonElement;
  private readonly killFeedEl: HTMLElement;
  private readonly bailRingEl: HTMLElement;
  private readonly bailArcEl: SVGCircleElement;
  private readonly bailSecEl: HTMLElement;

  public readonly damageDoll: DamageDoll;
  private toastTimer = 0;
  private toastPriority = 0;
  private hitTimer = 0;
  private stallLampOn = false;
  private killFeedEntries: KillFeedEntry[] = [];
  private projVec = new THREE.Vector3();
  private tmpPos = new THREE.Vector3();
  private tmpAim = new THREE.Vector3();
  private tmpNose = new THREE.Vector3();
  private tmpLead = new THREE.Vector3();
  private tmpQ = new THREE.Quaternion();

  private markerPool: PooledEnemyMarker[] = [];
  private groundMarkerPool: PooledEnemyMarker[] = [];
  private prevWeaponHtml = '';
  private prevBombsightMeta = '';
  private prevTelemHtml = '';
  private prevTagsHtml = '';
  private prevEngineHtml = '';
  private prevCenterHtml = '';
  private prevTeamHtml = '';
  private prevFpsText = '';
  private radarAccum = 1;

  constructor(container: HTMLElement, callbacks: HudCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'hud-layer hidden';
    this.root.innerHTML = `
      <div class="g-vignette" id="g-vignette"></div>
      <div class="enemy-markers" id="enemy-markers"></div>
      <div class="ground-markers" id="ground-markers"></div>

      <div class="weapon-panel" id="weapon-panel" role="button" aria-label="Cycle weapon (X)">
        <div class="weapon-slot is-active" id="weapon-slot-guns">
          <span class="weapon-name">GUNS</span>
          <span class="weapon-ammo" id="weapon-guns-ammo">0</span>
        </div>
        <span class="weapon-sep" aria-hidden="true"></span>
        <div class="weapon-slot" id="weapon-slot-bombs">
          <span class="weapon-name">BOMBS</span>
          <span class="weapon-ammo" id="weapon-bombs-ammo">0</span>
        </div>
        <span class="weapon-cycle-key" aria-hidden="true">X</span>
      </div>

      <div class="bombsight hidden" id="bombsight">
        <svg viewBox="0 0 72 72" width="72" height="72">
          <circle cx="36" cy="36" r="24" fill="none" stroke="rgba(255,214,90,0.9)" stroke-width="2"/>
          <circle cx="36" cy="36" r="3" fill="rgba(255,214,90,0.95)"/>
          <path d="M36 4v10M36 58v10M4 36h10M58 36h10" stroke="rgba(255,214,90,0.85)" stroke-width="2" stroke-linecap="round"/>
        </svg>
        <div class="bombsight-meta" id="bombsight-meta"></div>
      </div>

      <div class="wt-telemetry">
        <div class="wt-telem-lines" id="wt-telem-lines"></div>
        <div class="wt-tags" id="wt-tags"></div>
        <div class="wt-engine-lines" id="wt-engine-lines"></div>
      </div>

      <div class="team-score-bar" id="team-score-bar">
        <span class="team-side team-blue">BLUE 0/20</span>
        <div class="ticket-track ticket-track-blue"><div class="ticket-fill ticket-fill-blue" style="width:0%"></div></div>
        <span class="team-sep">20</span>
        <div class="ticket-track ticket-track-red"><div class="ticket-fill ticket-fill-red" style="width:0%"></div></div>
        <span class="team-side team-red">0/20 RED</span>
      </div>
      <div class="wt-top-center-stack">
        <div class="wt-center-warnings" id="wt-center-warnings"></div>
        <div class="hud-toast hidden" id="hud-toast"></div>
      </div>

      <div class="hud-top-right">
        <canvas class="mini-radar" width="112" height="112"></canvas>
        <div class="quick-icons">
          <button class="icon-pill" id="btn-settings" title="Settings (Esc)">
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.6 1.6 0 0 0-1.5 1z"/></svg>
          </button>
          <button class="icon-pill hidden" id="btn-install-hud" title="Install App">
            <svg viewBox="0 0 24 24"><path d="M12 3v12m0 0l-4-4m4 4l4-4"/><path d="M5 17v2a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2"/></svg>
          </button>
        </div>
        <div class="kill-feed" id="kill-feed"></div>
      </div>

      <div class="bail-ring hidden" id="bail-ring">
        <svg viewBox="0 0 96 96" width="92" height="92">
          <circle class="bail-track" cx="48" cy="48" r="38" />
          <circle class="bail-arc" id="bail-arc" cx="48" cy="48" r="38" />
        </svg>
        <div class="bail-copy">
          <span class="bail-title">BAIL OUT</span>
          <span class="bail-sec" id="bail-sec">2.0s</span>
        </div>
      </div>

      <div class="hud-fps hidden" id="hud-fps">60 FPS</div>

      <div class="reticle-cursor" id="reticle-cursor"></div>
      <div class="reticle-nose" id="reticle-nose">
        <svg viewBox="0 0 36 36" width="32" height="32">
          <path d="M18 4v8M18 24v8M4 18h8M24 18h8" stroke="rgba(255,255,255,0.88)" stroke-width="1.7" stroke-linecap="round"/>
          <circle cx="18" cy="18" r="2.1" fill="#ffdf5d"/>
        </svg>
      </div>
      <div class="reticle-lead hidden" id="reticle-lead"></div>
      <div class="reticle-lead hidden" id="reticle-lead-2"></div>
      <div class="reticle-lead hidden" id="reticle-lead-3"></div>
      <svg id="lead-dots" width="100%" height="100%" style="position:fixed;inset:0;pointer-events:none;overflow:visible;">
        <g id="lead-dots-1"></g>
        <g id="lead-dots-2"></g>
        <g id="lead-dots-3"></g>
      </svg>
      <div class="reticle-hit hidden" id="reticle-hit">
        <svg viewBox="0 0 28 28" width="28" height="28">
          <path d="M5 5l6 6M23 5l-6 6M5 23l6-6M23 23l-6-6" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/>
        </svg>
      </div>
      <div class="hit-confirm hidden" id="hit-confirm"></div>
    `;
    container.appendChild(this.root);

    this.gVignetteEl = this.root.querySelector('#g-vignette')!;
    this.enemyMarkersEl = this.root.querySelector('#enemy-markers')!;
    this.groundMarkersEl = this.root.querySelector('#ground-markers')!;
    this.weaponPanelEl = this.root.querySelector('#weapon-panel')!;
    this.bombsightEl = this.root.querySelector('#bombsight')!;
    this.bombsightMetaEl = this.root.querySelector('#bombsight-meta')!;
    this.telemetryEl = this.root.querySelector('#wt-telem-lines')!;
    this.tagsEl = this.root.querySelector('#wt-tags')!;
    this.engineLinesEl = this.root.querySelector('#wt-engine-lines')!;
    this.teamScoreEl = this.root.querySelector('#team-score-bar')!;
    this.centerWarnEl = this.root.querySelector('#wt-center-warnings')!;
    this.fpsEl = this.root.querySelector('#hud-fps')!;
    this.cursorCircle = this.root.querySelector('#reticle-cursor')!;
    this.noseCross = this.root.querySelector('#reticle-nose')!;
    // (single #reticle-lead pip retired: leadPips[] pool below covers it)
    this.leadPips.push(
      this.root.querySelector('#reticle-lead')!,
      this.root.querySelector('#reticle-lead-2')!,
      this.root.querySelector('#reticle-lead-3')!,
    );
    this.leadDotGroups.push(
      this.root.querySelector('#lead-dots-1')!,
      this.root.querySelector('#lead-dots-2')!,
      this.root.querySelector('#lead-dots-3')!,
    );
    this.hitMarker = this.root.querySelector('#reticle-hit')!;
    this.hitConfirmEl = this.root.querySelector('#hit-confirm')!;
    this.toastEl = this.root.querySelector('#hud-toast')!;
    this.radarCanvas = this.root.querySelector('.mini-radar')!;
    this.radarCtx = this.radarCanvas.getContext('2d')!;
    this.installBtn = this.root.querySelector('#btn-install-hud')!;
    this.killFeedEl = this.root.querySelector('#kill-feed')!;
    this.bailRingEl = this.root.querySelector('#bail-ring')!;
    this.bailArcEl = this.root.querySelector('#bail-arc')!;
    this.bailSecEl = this.root.querySelector('#bail-sec')!;

    this.damageDoll = new DamageDoll(this.root);

    this.root.querySelector('#btn-settings')!.addEventListener('click', callbacks.onOpenSettings);
    this.installBtn.addEventListener('click', callbacks.onInstallPwa);
    // Tap/click the GUNS | BOMBS strip to switch stations (the only way on touch,
    // where there is no X key).
    this.weaponPanelEl.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onToggleWeapon();
    });
  }

  public setVisible(visible: boolean): void {
    this.root.classList.toggle('hidden', !visible);
  }

  public setInstallAvailable(avail: boolean): void {
    this.installBtn.classList.toggle('hidden', !avail);
  }

  public setBailProgress(progress: number, active: boolean, totalHoldSec = 2.0): void {
    if (!active || progress <= 0.001) {
      this.bailRingEl.classList.add('hidden');
      return;
    }
    const p = clamp(progress, 0, 1);
    const circ = 2 * Math.PI * 38;
    this.bailRingEl.classList.remove('hidden');
    this.bailArcEl.style.strokeDasharray = `${circ.toFixed(1)}`;
    this.bailArcEl.style.strokeDashoffset = `${(circ * (1 - p)).toFixed(1)}`;
    this.bailSecEl.textContent = `${Math.max(0, (1 - p) * totalHoldSec).toFixed(1)}s`;
  }

  public pushKillFeed(
    attackerName: string,
    attackerTeam: 'blue' | 'red' | 'neutral',
    victimName: string,
    victimTeam: 'blue' | 'red',
  ): void {
    const row = document.createElement('div');
    row.className = 'kill-feed-row';
    const attCls = attackerTeam === 'blue' ? 'kf-blue' : attackerTeam === 'red' ? 'kf-red' : 'kf-neut';
    const vicCls = victimTeam === 'blue' ? 'kf-blue' : 'kf-red';
    const attSpan = document.createElement('span');
    attSpan.className = attCls;
    attSpan.textContent = attackerName;
    const iconSpan = document.createElement('span');
    iconSpan.className = 'kf-icon';
    iconSpan.textContent = attackerTeam === 'neutral' ? '✕' : '✈';
    const vicSpan = document.createElement('span');
    vicSpan.className = vicCls;
    vicSpan.textContent = victimName;
    if (attackerTeam === 'neutral') {
      row.append(vicSpan, iconSpan, attSpan);
    } else {
      row.append(attSpan, iconSpan, vicSpan);
    }
    this.killFeedEl.prepend(row);
    this.killFeedEntries.unshift({ el: row, ttl: 4.8 });
    while (this.killFeedEntries.length > 5) {
      const removed = this.killFeedEntries.pop();
      removed?.el.remove();
    }
  }

  public showToast(msg: string, duration = 2.6, style: ToastStyle = 'info'): void {
    const prio = TOAST_PRIORITY[style];
    if (this.toastTimer > 0 && prio < this.toastPriority) {
      return;
    }
    this.toastPriority = prio;
    this.toastTimer = duration;
    this.toastEl.textContent = msg;
    this.toastEl.className = `hud-toast toast-${style}`;
  }

  /**
   * White, screen-centred enemy-damage confirmation ("CRITICAL HIT",
   * "AIRCRAFT DESTROYED"). Replaces the old coloured top toasts.
   */
  public showHitConfirm(text: string, duration = 1.3): void {
    this.hitConfirmEl.textContent = text;
    this.hitConfirmEl.classList.remove('hidden', 'show');
    // Restart the pop animation even on rapid double triggers.
    void this.hitConfirmEl.offsetWidth;
    this.hitConfirmEl.classList.add('show');
    this.hitConfirmTimer = duration;
  }

  public triggerHitMarker(severity: DamageSeverity = 'hit'): void {
    this.hitMarker.classList.remove('hit-normal', 'hit-crit', 'hit-fatal');
    if (severity === 'fatal') {
      this.hitMarker.classList.add('hit-fatal');
      this.hitTimer = 0.38;
    } else if (severity === 'critical') {
      this.hitMarker.classList.add('hit-crit');
      this.hitTimer = 0.28;
    } else {
      this.hitMarker.classList.add('hit-normal');
      this.hitTimer = 0.18;
    }
    this.hitMarker.classList.remove('hidden');
  }

  private getPooledMarker(index: number): PooledEnemyMarker {
    while (this.markerPool.length <= index) {
      const el = document.createElement('div');
      el.className = 'enemy-marker';
      el.style.display = 'none';
      const labelEl = document.createElement('div');
      labelEl.className = 'enemy-label';
      const distEl = document.createElement('div');
      distEl.className = 'enemy-dist';
      el.append(labelEl, distEl);
      this.enemyMarkersEl.appendChild(el);
      this.markerPool.push({ el, labelEl, distEl });
    }
    return this.markerPool[index];
  }

  private getGroundMarker(index: number): PooledEnemyMarker {
    while (this.groundMarkerPool.length <= index) {
      const el = document.createElement('div');
      el.className = 'ground-marker';
      el.style.display = 'none';
      const labelEl = document.createElement('div');
      labelEl.className = 'ground-label';
      const distEl = document.createElement('div');
      distEl.className = 'ground-dist';
      el.append(labelEl, distEl);
      this.groundMarkersEl.appendChild(el);
      this.groundMarkerPool.push({ el, labelEl, distEl });
    }
    return this.groundMarkerPool[index];
  }

  public update(
    dt: number,
    player: AircraftEntity,
    aimDir: Vec3,
    camera: THREE.PerspectiveCamera,
    targets: readonly AircraftEntity[],
    freeLook: boolean,
    zooming = false,
    fps = 0,
    showFps = false,
    interpAlpha = 1,
    teamStats?: HudTeamStats,
    isCockpitView = false,
    ejected = false,
    combat?: HudCombatState,
  ): void {
    const f = player.flight;
    const alpha = clamp(interpAlpha, 0, 1);

    for (let i = this.killFeedEntries.length - 1; i >= 0; i--) {
      this.killFeedEntries[i].ttl -= dt;
      if (this.killFeedEntries[i].ttl <= 0.6) {
        this.killFeedEntries[i].el.classList.add('is-fading');
      }
      if (this.killFeedEntries[i].ttl <= 0) {
        this.killFeedEntries[i].el.remove();
        this.killFeedEntries.splice(i, 1);
      }
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toastEl.classList.add('hidden');
        this.toastPriority = 0;
      }
    }

    if (this.hitTimer > 0) {
      this.hitTimer -= dt;
      if (this.hitTimer <= 0) {
        this.hitMarker.classList.add('hidden');
      }
    }
    if (this.hitConfirmTimer > 0) {
      this.hitConfirmTimer -= dt;
      if (this.hitConfirmTimer <= 0) {
        this.hitConfirmEl.classList.add('hidden');
        this.hitConfirmEl.classList.remove('show');
      }
    }

    // 1. War Thunder G-LOC Tunnel Vision & Redout -> Pitch-Black Unconsciousness
    // Progressive tunnel: grey veil from ~0.25, edges close in steadily, center
    // goes fully black well before full blackout. Redout = blood-red veil.
    const absG = Math.abs(f.gBlackout);
    if (absG > 0.03) {
      const rgb = f.gBlackout >= 0 ? '0, 0, 0' : '135, 8, 8';
      const innerPct = Math.max(0, (1 - absG * 1.35) * 62);
      const midPct = Math.min(100, innerPct + 20);
      const edgeAlpha = clamp(absG * 1.45, 0, 1);
      const centerAlpha = f.gBlackout >= 0 ? clamp((absG - 0.38) / 0.42, 0, 0.98) : clamp((absG - 0.45) / 0.4, 0, 0.6);
      this.gVignetteEl.style.background = `radial-gradient(circle at center, rgba(${rgb}, ${centerAlpha.toFixed(2)}) ${innerPct.toFixed(1)}%, rgba(${rgb}, ${(edgeAlpha * 0.92).toFixed(2)}) ${midPct.toFixed(1)}%, rgba(${rgb}, ${edgeAlpha.toFixed(2)}) 100%)`;
      this.gVignetteEl.style.opacity = '1';
    } else {
      this.gVignetteEl.style.opacity = '0';
    }

    // 2. Borderless War Thunder Top-Left Telemetry
    const gearBothRipped = player.damage.parts.gear_l.detached && player.damage.parts.gear_r.detached;
    const brakingActive = f.isOnGround && f.brake > 0.05 && !gearBothRipped && f.gearPos > 0.65;
    const thrPct = Math.round(f.throttle * 100);
    const isWep = f.throttle > 1.01;
    const thrText = brakingActive && f.throttle <= 0.001 ? 'BRK' : isWep ? 'WEP' : `${thrPct}%`;
    const thrCls = brakingActive && f.throttle <= 0.001 ? 'telem-wep' : isWep ? (f.wepTemp > 0.78 ? 'telem-danger' : 'telem-wep') : '';
    const ias = Math.round(f.iasKmh);
    const alt = Math.max(0, Math.round(f.pos.y));
    const magAmmo = getActiveMagAmmo(player.guns, player.damage);
    const reserveAmmo = getReserveAmmo(player.guns, player.damage);
    const reloadSec = getReloadRemaining(player.guns);
    const gTxt = f.gLoad.toFixed(1);

    let ammoCls = '';
    let ammoVal = `${magAmmo} / ${reserveAmmo}`;
    if (reloadSec > 0) {
      ammoCls = 'telem-wep';
      ammoVal = `RELOAD ${reloadSec.toFixed(1)}s`;
    } else if (magAmmo === 0 && reserveAmmo === 0) {
      ammoCls = 'telem-danger';
      ammoVal = '0 / 0';
    }

    const telemHtml = `
      <div class="telem-row ${thrCls}"><span class="telem-k">THR</span><span class="telem-v">${thrText}</span></div>
      <div class="telem-row"><span class="telem-k">IAS</span><span class="telem-v">${ias} km/h</span></div>
      <div class="telem-row"><span class="telem-k">ALT</span><span class="telem-v">${alt} m</span></div>
      <div class="telem-row"><span class="telem-k">G</span><span class="telem-v">${gTxt}</span></div>
      <div class="telem-row ${ammoCls}"><span class="telem-k">ShKAS</span><span class="telem-v">${ammoVal}</span></div>
    `;
    if (telemHtml !== this.prevTelemHtml) {
      this.prevTelemHtml = telemHtml;
      this.telemetryEl.innerHTML = telemHtml;
    }

    // Each status item sits cleanly on its own line. Damage states (ripped
    // gear/flaps, fuel/oil leaks) are deliberately NOT spelled out in text:
    // the pilot reads them off the paper-doll and the oil/fuel gauges.
    const tags: string[] = [];
    if (!gearBothRipped && (f.gearDown || f.gearPos > 0.05)) {
      tags.push(`<div class="wt-tag">GEAR: ${f.gearPos > 0.95 ? 'DOWN' : 'MOVING'}</div>`);
    }
    if (brakingActive) {
      tags.push(`<div class="wt-tag wt-tag-warn">WHEEL BRAKE</div>`);
    }
    if (f.flapsStage > 0 && !f.flapsDamaged) {
      tags.push(`<div class="wt-tag">FLAPS: ${FLAPS_LABELS_RU[f.flapsStage]}</div>`);
    }
    if (magAmmo === 0 && reserveAmmo === 0 && reloadSec <= 0) {
      tags.push(`<div class="wt-tag wt-tag-danger">NO AMMO · RTB</div>`);
    }
    const tagsHtml = tags.join('');
    if (tagsHtml !== this.prevTagsHtml) {
      this.prevTagsHtml = tagsHtml;
      this.tagsEl.innerHTML = tagsHtml;
    }

    // Engine, Oil & Fuel telemetry placed directly BELOW Flaps/Gear stack
    const fuelCls = f.fuelSec <= 0 ? 'telem-danger' : f.fuelSec < 180 ? 'telem-wep' : '';
    const engC = Math.round(f.engineTempC);
    const engCls = engC > 124 ? 'telem-danger' : engC > 110 ? 'telem-wep' : '';
    const oilC = Math.round(f.oilTempC);
    const oilCls = oilC > 108 ? 'telem-danger' : oilC > 96 ? 'telem-wep' : '';

    const engineHtml = `
      <div class="telem-row telem-sub ${fuelCls}"><span class="telem-k">FUEL</span><span class="telem-v">${formatFuelClock(f.fuelSec)}</span></div>
      <div class="telem-row telem-sub ${engCls}"><span class="telem-k">ENG</span><span class="telem-v">${engC}°C</span></div>
      <div class="telem-row telem-sub ${oilCls}"><span class="telem-k">OIL</span><span class="telem-v">${oilC}°C</span></div>
    `;
    if (engineHtml !== this.prevEngineHtml) {
      this.prevEngineHtml = engineHtml;
      this.engineLinesEl.innerHTML = engineHtml;
    }

    // 3. Top-Center Critical Flight & System Warnings (borderless War Thunder typography)
    const centerWarns: string[] = [];
    if (f.gLocActive) {
      centerWarns.push(`<div class="center-warn warn-red">LOST CONTROL (G-LOC)</div>`);
    } else if (f.gBlackout > 0.55) {
      centerWarns.push(`<div class="center-warn warn-red">BLACKOUT ${gTxt}G</div>`);
    } else if (f.gBlackout < -0.55) {
      centerWarns.push(`<div class="center-warn warn-red">REDOUT ${gTxt}G</div>`);
    } else if (Math.abs(f.gLoad) > 5.4) {
      centerWarns.push(
        `<div class="center-warn ${Math.abs(f.gLoad) > 7.2 ? 'warn-red' : 'warn-amber'}">OVERLOAD ${gTxt}G</div>`,
      );
    }
    // STALL lamp with hysteresis: lights below 175 km/h in a genuine stall,
    // clears above 205. The old flat <230 gate flickered during takeoff
    // rotation (~140 km/h, high AoA by design) - playtest nit.
    if (f.isStalling && f.iasKmh < 175) this.stallLampOn = true;
    else if (f.iasKmh > 205 || !f.isStalling) this.stallLampOn = false;
    if (this.stallLampOn) {
      centerWarns.push(`<div class="center-warn warn-amber">STALL</div>`);
    }
    if (f.gearOverspeedWarn) {
      centerWarns.push(`<div class="center-warn warn-red">RETRACT GEAR! (G)</div>`);
    }
    if (f.flapsOverspeedWarn) {
      centerWarns.push(`<div class="center-warn warn-red">RETRACT FLAPS! (F)</div>`);
    }
    if (f.isOverspeed) {
      centerWarns.push(`<div class="center-warn warn-red">OVERSPEED! REDUCE SPEED</div>`);
    }
    // Overheat + engine-dead warnings intentionally not shown here: ENG/OIL
    // telemetry colors, the blinking yellow / solid red engine lamp and the
    // damage doll carry this state.
    if (player.damage.engineDead && !player.damage.destroyed) {
      // (no top-center banner by design)
    } else if (f.fuelSec <= 0 && !player.damage.destroyed) {
      centerWarns.push(`<div class="center-warn warn-red">OUT OF FUEL</div>`);
    } else if (f.fuelSec < 90 && !player.damage.destroyed) {
      centerWarns.push(`<div class="center-warn warn-amber">LOW FUEL</div>`);
    }
    if (f.bellyScraping && f.iasKmh > 25 && !player.damage.destroyed) {
      centerWarns.push(`<div class="center-warn warn-amber">BELLY LANDING · FUSELAGE SCRAPING</div>`);
    }
    const centerHtml = centerWarns.join('');
    if (centerHtml !== this.prevCenterHtml) {
      this.prevCenterHtml = centerHtml;
      this.centerWarnEl.innerHTML = centerHtml;
    }

    if (teamStats) {
      const bPct = Math.round((teamStats.blueScore / Math.max(1, teamStats.scoreLimit)) * 100);
      const rPct = Math.round((teamStats.redScore / Math.max(1, teamStats.scoreLimit)) * 100);
      const teamHtml = `
        <span class="team-side team-blue">BLUE ${teamStats.blueScore}/${teamStats.scoreLimit}</span>
        <div class="ticket-track ticket-track-blue"><div class="ticket-fill ticket-fill-blue" style="width:${bPct}%"></div></div>
        <span class="team-sep">VS</span>
        <div class="ticket-track ticket-track-red"><div class="ticket-fill ticket-fill-red" style="width:${rPct}%"></div></div>
        <span class="team-side team-red">${teamStats.redScore}/${teamStats.scoreLimit} RED</span>
      `;
      if (teamHtml !== this.prevTeamHtml) {
        this.prevTeamHtml = teamHtml;
        this.teamScoreEl.innerHTML = teamHtml;
      }
    }

    // 4. Bottom-Right Live FPS Counter
    this.fpsEl.classList.toggle('hidden', !showFps);
    if (showFps) {
      const fpsInt = Math.round(fps);
      const fpsText = `${fpsInt} FPS`;
      if (fpsText !== this.prevFpsText) {
        this.prevFpsText = fpsText;
        this.fpsEl.textContent = fpsText;
      }
      this.fpsEl.classList.toggle('fps-good', fpsInt >= 60);
      this.fpsEl.classList.toggle('fps-warn', fpsInt >= 30 && fpsInt < 60);
      this.fpsEl.classList.toggle('fps-bad', fpsInt < 30);
    }

    // 5. Dual War Thunder Aim Reticle + Nose Cross (144+ Hz interpolated)
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.noseCross.classList.toggle('is-zoom', zooming);

    this.tmpPos.set(
      lerp(f.prevPos.x, f.pos.x, alpha),
      lerp(f.prevPos.y, f.pos.y, alpha),
      lerp(f.prevPos.z, f.pos.z, alpha),
    );
    const qInterp = qSlerp(f.prevQuat, f.quat, alpha);
    this.tmpQ.set(qInterp.x, qInterp.y, qInterp.z, qInterp.w);

    this.tmpAim.set(
      this.tmpPos.x + aimDir.x * 800,
      this.tmpPos.y + aimDir.y * 800,
      this.tmpPos.z + aimDir.z * 800,
    );
    const aimScreen = this.projectToScreen(this.tmpAim, camera, w, h);
    if (aimScreen && !freeLook && !ejected) {
      // Never let the aim circle leave the viewport on any aspect ratio.
      const pad = 24;
      const cx = clamp(aimScreen.x, pad, Math.max(pad, w - pad));
      const cy = clamp(aimScreen.y, pad, Math.max(pad, h - pad));
      this.cursorCircle.classList.remove('hidden');
      this.cursorCircle.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0) translate(-50%, -50%)`;
    } else {
      this.cursorCircle.classList.add('hidden');
    }

    this.tmpNose.set(0, 0, -400).applyQuaternion(this.tmpQ).add(this.tmpPos);
    const noseScreen = this.projectToScreen(this.tmpNose, camera, w, h);
    if (noseScreen) {
      if (isCockpitView || ejected) {
        this.noseCross.classList.add('hidden');
      } else {
        this.noseCross.classList.remove('hidden');
        this.noseCross.style.transform = `translate3d(${noseScreen.x.toFixed(1)}px, ${noseScreen.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
      }
      // The hit marker itself is fixed at the exact screen centre (CSS).
    } else {
      this.noseCross.classList.add('hidden');
    }

    // 6. Pooled Slim Team & Enemy Aircraft Labels (NO diamond, strict <= 1000 m, velocity/weapon-aware lead pip)
    let activeCount = 0;
    const leadCandidates: Array<{ t: AircraftEntity; score: number }> = [];

    const noseDirWorld = {
      x: this.tmpNose.x - this.tmpPos.x,
      y: this.tmpNose.y - this.tmpPos.y,
      z: this.tmpNose.z - this.tmpPos.z,
    };
    const noseLen = Math.hypot(noseDirWorld.x, noseDirWorld.y, noseDirWorld.z) || 1;
    noseDirWorld.x /= noseLen;
    noseDirWorld.y /= noseLen;
    noseDirWorld.z /= noseLen;

    for (const t of targets) {
      if (t.damage.destroyed || t.id === player.id) continue;
      const tf = t.flight;
      const dx = tf.pos.x - f.pos.x;
      const dy = tf.pos.y - f.pos.y;
      const dz = tf.pos.z - f.pos.z;
      const d = Math.hypot(dx, dy, dz);

      if (t.team !== player.team && !t.isParked && d <= 850 && d > 5) {
        const alignDot = (dx * noseDirWorld.x + dy * noseDirWorld.y + dz * noseDirWorld.z) / d;
        // Require target inside wide forward cone so enemies behind/beside never hijack lead reticle
        if (alignDot > 0.45) {
          const score = (1 - alignDot) * 900 + d * 0.35;
          leadCandidates.push({ t, score });
        }
      }

      // Cockpit view stays clean: no floating aircraft-name labels over the
      // instruments or the gunsight (player request; WT keeps the sight clear).
      if (d <= 1000 && !isCockpitView) {
        this.tmpLead.set(
          lerp(tf.prevPos.x, tf.pos.x, alpha),
          lerp(tf.prevPos.y, tf.pos.y, alpha),
          lerp(tf.prevPos.z, tf.pos.z, alpha),
        );
        const scr = this.projectToScreen(this.tmpLead, camera, w, h);
        if (scr && scr.x >= 20 && scr.x <= w - 20 && scr.y >= 20 && scr.y <= h - 20) {
          const m = this.getPooledMarker(activeCount++);
          const isAlly = t.team === player.team;
          m.el.classList.toggle('is-ally', isAlly);
          m.labelEl.textContent = t.isParked ? 'Target' : isAlly ? `ALLY · ${t.spec.nameRu}` : t.spec.nameRu;
          m.distEl.textContent = `${Math.round(d)} m`;
          m.el.style.transform = `translate3d(${scr.x.toFixed(1)}px, ${(scr.y - 10).toFixed(1)}px, 0) translate(-50%, -100%)`;
          if (m.el.style.display !== 'flex') m.el.style.display = 'flex';
        }
      }
    }
    for (let i = activeCount; i < this.markerPool.length; i++) {
      if (this.markerPool[i].el.style.display !== 'none') {
        this.markerPool[i].el.style.display = 'none';
      }
    }

    // Lead circles: up to 3 nearest enemies inside the look cone that pass
    // the ballistic checks (user request). Each gets a circle at the lead
    // point plus a sparse dotted grey line from the aircraft to the circle,
    // stopping short of both ends.
    let leadShown = 0;
    if (!freeLook && !ejected && leadCandidates.length > 0) {
      leadCandidates.sort((a, b) => a.score - b.score);
      const activeGun =
        player.guns.find((g) => !player.damage.parts[g.attachedTo].detached) ?? player.guns[0];
      for (const cand of leadCandidates) {
        if (leadShown >= 3) break;
        const tgt = cand.t;
        const interpTargetPos = {
          x: lerp(tgt.flight.prevPos.x, tgt.flight.pos.x, alpha),
          y: lerp(tgt.flight.prevPos.y, tgt.flight.pos.y, alpha),
          z: lerp(tgt.flight.prevPos.z, tgt.flight.pos.z, alpha),
        };
        const leadRes = computeBallisticLeadPoint(
          this.tmpPos,
          f.vel,
          interpTargetPos,
          tgt.flight.vel,
          activeGun.weapon,
        );
        // Project lead point on the EXACT 800 m sphere as nose crosshair -> zero chase camera parallax!
        this.tmpLead.set(
          this.tmpPos.x + leadRes.aimDir.x * 800,
          this.tmpPos.y + leadRes.aimDir.y * 800,
          this.tmpPos.z + leadRes.aimDir.z * 800,
        );
        const leadScreen = this.projectToScreen(this.tmpLead, camera, w, h);
        if (!leadScreen) continue;
        const pip = this.leadPips[leadShown];
        pip.classList.remove('hidden');
        pip.style.transform = `translate3d(${leadScreen.x.toFixed(1)}px, ${leadScreen.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
        // Dotted line: enemy screen pos -> lead circle, sparse thick grey dots,
        // inset from both ends (proportional so short segments still show dots).
        const tgtScreen = this.projectToScreen(this.tmpLead.set(interpTargetPos.x, interpTargetPos.y, interpTargetPos.z), camera, w, h);
        const dots = this.leadDotGroups[leadShown];
        while (dots.firstChild) dots.removeChild(dots.firstChild);
        if (tgtScreen) {
          const dx = leadScreen.x - tgtScreen.x;
          const dy = leadScreen.y - tgtScreen.y;
          const len = Math.hypot(dx, dy);
          if (len > 30) {
            const ux = dx / len;
            const uy = dy / len;
            const start = Math.min(30, len * 0.28);
            const end = len - Math.min(22, len * 0.28);
            const spacing = clamp(len * 0.22, 16, 26);
            for (let s = start; s <= end; s += spacing) {
              const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
              c.setAttribute('cx', (tgtScreen.x + ux * s).toFixed(1));
              c.setAttribute('cy', (tgtScreen.y + uy * s).toFixed(1));
              c.setAttribute('r', '3.2');
              c.setAttribute('fill', 'rgba(200,205,215,0.55)');
              dots.appendChild(c);
            }
          }
        }
        leadShown++;
      }
    }
    for (let i = leadShown; i < this.leadPips.length; i++) {
      this.leadPips[i].classList.add('hidden');
      const dots = this.leadDotGroups[i];
      while (dots.firstChild) dots.removeChild(dots.firstChild);
    }

    // 6b. Weapon selector, ground targets and the bombsight impact ring.
    if (combat) {
      const gunRows = combat.gunGroups.length
        ? combat.gunGroups
            .map(
              (g) =>
                `<div class="wt-weapon-row"><span>${g.name}</span><span class="wt-weapon-qty">${g.ammo}</span></div>`,
            )
            .join('')
        : `<div class="wt-weapon-row"><span>GUNS</span><span class="wt-weapon-qty">${magAmmo}/${reserveAmmo}</span></div>`;
      const weaponHtml = `
        <div class="wt-weapon-group ${combat.weapon === 'guns' ? 'is-active' : ''}" id="weapon-slot-guns">
          <div class="wt-weapon-head"><span>GUNS</span><span class="wt-weapon-arrow">▶</span></div>
          ${gunRows}
        </div>
        <div class="wt-weapon-group ${combat.weapon === 'bombs' ? 'is-active' : ''} ${combat.bombsRemaining === 0 ? 'is-empty' : ''}" id="weapon-slot-bombs">
          <div class="wt-weapon-head"><span>BOMBS</span><span class="wt-weapon-arrow">▶</span></div>
          <div class="wt-weapon-row"><span>${combat.bombName || '—'}</span><span class="wt-weapon-qty">${combat.bombsRemaining}</span></div>
        </div>
        <div class="wt-weapon-hint">X / TAP · SWITCH</div>`;
      if (weaponHtml !== this.prevWeaponHtml) {
        this.prevWeaponHtml = weaponHtml;
        this.weaponPanelEl.innerHTML = weaponHtml;
      }

      let groundShown = 0;
      for (const g of combat.groundMarkers) {
        this.tmpLead.set(g.pos.x, g.pos.y + (g.kind === 'base' ? 30 : 2.2), g.pos.z);
        const scr = this.projectToScreen(this.tmpLead, camera, w, h);
        if (!scr || scr.x < 20 || scr.x > w - 20 || scr.y < 20 || scr.y > h - 20) continue;
        const m = this.getGroundMarker(groundShown++);
        m.el.className = `ground-marker is-${g.kind}${g.team === player.team ? ' is-ally' : ''}`;
        m.labelEl.textContent = g.label;
        m.distEl.textContent = `${Math.round(g.dist)} m`;
        m.el.style.transform = `translate3d(${scr.x.toFixed(1)}px, ${(scr.y - 10).toFixed(1)}px, 0) translate(-50%, -100%)`;
        if (m.el.style.display !== 'flex') m.el.style.display = 'flex';
      }
      for (let i = groundShown; i < this.groundMarkerPool.length; i++) {
        if (this.groundMarkerPool[i].el.style.display !== 'none') {
          this.groundMarkerPool[i].el.style.display = 'none';
        }
      }

      const sol = combat.weapon === 'bombs' ? combat.bombSolution : null;
      if (sol) {
        this.tmpLead.set(sol.point.x, sol.point.y + 0.4, sol.point.z);
        const scr = this.projectToScreen(this.tmpLead, camera, w, h);
        if (scr && scr.x > 0 && scr.x < w && scr.y > 0 && scr.y < h) {
          this.bombsightEl.classList.remove('hidden');
          this.bombsightEl.style.transform = `translate3d(${scr.x.toFixed(1)}px, ${scr.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
          const horiz = Math.hypot(sol.point.x - f.pos.x, sol.point.z - f.pos.z);
          const meta = `${Math.round(horiz)} m · ${sol.timeSec.toFixed(1)} s`;
          if (meta !== this.prevBombsightMeta) {
            this.prevBombsightMeta = meta;
            this.bombsightMetaEl.textContent = meta;
          }
        } else {
          this.bombsightEl.classList.add('hidden');
        }
      } else {
        this.bombsightEl.classList.add('hidden');
      }
    }

    // 7. Damage Paper-Doll & Throttled ~24 Hz Radar
    this.damageDoll.update(player.damage);    this.radarAccum += dt;
    if (this.radarAccum >= 0.042) {
      this.radarAccum = 0;
      this.drawRadar(f, player.team, targets);
    }
  }

  private projectToScreen(
    worldPos: THREE.Vector3,
    camera: THREE.PerspectiveCamera,
    w: number,
    h: number,
  ): { x: number; y: number } | null {
    this.projVec.copy(worldPos).project(camera);
    if (this.projVec.z > 1) return null;
    return {
      x: (this.projVec.x * 0.5 + 0.5) * w,
      y: (-this.projVec.y * 0.5 + 0.5) * h,
    };
  }

  private drawRadar(f: FlightState, playerTeam: 'blue' | 'red', targets: readonly AircraftEntity[]): void {
    const ctx = this.radarCtx;
    const size = this.radarCanvas.width;
    const cx = size * 0.5;
    const cy = size * 0.5;
    const r = cx - 4;
    const rangeM = 4600;

    ctx.clearRect(0, 0, size, size);

    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(12, 22, 36, 0.24)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    const q = this.tmpQ.set(f.quat.x, f.quat.y, f.quat.z, f.quat.w);
    const fwd = this.tmpNose.set(0, 0, -1).applyQuaternion(q);
    const heading = Math.atan2(fwd.x, -fwd.z);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-heading);

    // Clip to circular radar dish so far runways stay inside
    ctx.beginPath();
    ctx.arc(0, 0, r - 2, 0, Math.PI * 2);
    ctx.clip();

    const toRadar = (wx: number, wz: number) => {
      const dx = ((wx - f.pos.x) / rangeM) * r;
      const dz = ((wz - f.pos.z) / rangeM) * r;
      return [dx, dz] as const;
    };

    // All four runways (2 Allied blue, 2 Enemy red)
    for (const af of AIRFIELDS) {
      const [x1, z1] = toRadar(af.cx, af.minZ);
      const [x2, z2] = toRadar(af.cx, af.maxZ);
      ctx.beginPath();
      ctx.moveTo(x1, z1);
      ctx.lineTo(x2, z2);
      ctx.strokeStyle = af.team === 'blue' ? 'rgba(116, 194, 255, 0.72)' : 'rgba(255, 114, 102, 0.65)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    for (const t of targets) {
      if (t.damage.destroyed || t.id === f.id) continue;
      let [tx, tz] = toRadar(t.flight.pos.x, t.flight.pos.z);
      const d = Math.hypot(tx, tz);
      if (d > r - 4) {
        tx = (tx / d) * (r - 4);
        tz = (tz / d) * (r - 4);
      }
      ctx.beginPath();
      ctx.arc(tx, tz, t.isParked ? 2.0 : 3.0, 0, Math.PI * 2);
      ctx.fillStyle = t.isParked
        ? 'rgba(255, 212, 112, 0.80)'
        : t.team === playerTeam
          ? '#6ab9ff'
          : '#ff584d';
      ctx.fill();
    }
    ctx.restore();

    ctx.beginPath();
    ctx.moveTo(cx, cy - 5);
    ctx.lineTo(cx + 3.5, cy + 4);
    ctx.lineTo(cx - 3.5, cy + 4);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  }
}
