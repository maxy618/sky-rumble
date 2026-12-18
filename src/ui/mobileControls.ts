import { InputManager } from '../input/inputManager';
import { clamp } from '../physics/math';

export const THROTTLE_STOP_LOW = 0.76;
export const THROTTLE_STOP_HIGH = 0.88;

/**
 * Slider ratio [0..1] -> throttle [0..1.0], plain linear progress bar.
 * WEP is NOT on the slider: it lives on the flame button above the throttle.
 */
export function mapTouchRatioToThrottle(ratio: number): number {
  return clamp(ratio, 0, 1);
}

export function mapThrottleToTouchRatio(throttle: number): number {
  return clamp(throttle, 0, 1);
}

/** Pull distance below the throttle track bottom that reaches full wheel brake. */
export const TOUCH_BRAKE_PULL_PX = 26;

export interface TouchThrottleDrag {
  ratio: number;
  brake: number;
}

/**
 * Map a pointer Y on/below the throttle slider.
 * - Above/inside the track: ratio 0..1 (snap near top to 100% for WEP arming).
 * - Below the track bottom: throttle is exactly 0 and the surplus pull drives
 *   the wheel brake 0..1 (the knob stays parked at 0 and visually springs back).
 */
export function mapTouchThrottleDrag(
  clientY: number,
  rectTop: number,
  rectHeight: number,
): TouchThrottleDrag {
  const h = Math.max(1, rectHeight);
  const raw = 1 - (clientY - rectTop) / h;
  if (raw <= 0) {
    return {
      ratio: 0,
      brake: clamp(-raw * h / TOUCH_BRAKE_PULL_PX, 0, 1),
    };
  }
  let ratio = clamp(raw, 0, 1);
  if (ratio > 0.95) ratio = 1;
  return { ratio, brake: 0 };
}

/**
 * Native-feeling touch controls designed for 20:9 landscape mobile screens:
 * - Zero browser vibration / context-menu / selection on hold (`touchstart` preventDefault + div role="button")
 * - Visible 100% Throttle Detent Notch before WEP
 * - Unmistakable Airfoil + Hinged Trailing Flap icon with stage pill (`—` / `C` / `L`)
 */
export class MobileControls {
  private readonly root: HTMLElement;
  private readonly aimPad: HTMLElement;
  private readonly fireBtn: HTMLElement;
  private readonly throttleTrack: HTMLElement;
  private readonly throttleFill: HTMLElement;
  private readonly throttleKnob: HTMLElement;
  private readonly brakePad: HTMLElement;
  private readonly rollLBtn: HTMLElement;
  private readonly rollRBtn: HTMLElement;
  private readonly gearBtn: HTMLElement;
  private readonly flapsBtn: HTMLElement;
  private readonly flapsBadge: HTMLElement;
  private readonly camBtn: HTMLElement;
  private readonly lookBtn: HTMLElement;
  private readonly bailBtn: HTMLElement;
  private readonly wepBtn: HTMLElement;
  private lookMode = false;

  private aimPointerId: number | null = null;
  private aimLastX = 0;
  private aimLastY = 0;

  private firePointerId: number | null = null;
  private fireLastX = 0;
  private fireLastY = 0;

  private thrPointerId: number | null = null;
  private dragBrake = 0;
  private brakePadHeld = false;
  /** Afterburner toggle: only engageable at 100% throttle (flame button). */
  private wepOn = false;
  private rollLActive = false;
  private rollRActive = false;

  private readonly input: InputManager;

  constructor(container: HTMLElement, input: InputManager, onFirstGesture: () => void) {
    this.input = input;
    this.root = document.createElement('div');
    this.root.className = 'mobile-layer hidden';
    this.root.innerHTML = `
      <!-- Right aim touch pad -->
      <div class="touch-aim-pad" id="touch-aim-pad"></div>

      <!-- Left vertical throttle: plain progress bar (0-100% only; WEP is the flame button above) -->
      <div class="touch-throttle" id="touch-throttle" aria-label="Throttle">
        <div class="touch-throttle-fill" id="touch-thr-fill"></div>
        <div class="touch-throttle-knob" id="touch-thr-knob"></div>
      </div>

      <!-- Wheel-brake pad directly below the throttle (pull past 0 or hold) -->
      <div class="touch-brake" id="touch-brake" role="button" aria-label="Wheel Brakes">
        <svg viewBox="0 0 30 22" aria-hidden="true">
          <circle cx="15" cy="10" r="7"/>
          <path d="M9 10h12M15 3v14M4 19h22"/>
        </svg>
      </div>

      <!-- WEP flame button directly above the throttle, stroke-style toy icon -->
      <div class="touch-wep-btn" id="m-wep" role="button" aria-label="Afterburner (WEP)">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 2.5c.8 3.2-2.6 4.9-2.6 7.6a4.9 4.9 0 0 0 9.8 0c0-1.9-1-3.2-2-4.4-.4 1-1.1 1.6-2 1.9.3-1.8-.8-3.7-3.2-5.1z"/>
          <path d="M12 12.5c.5 1.6-1.1 2.4-1.1 3.8a2.6 2.6 0 0 0 5.2 0c0-1.4-1.1-2.2-1.9-3.1-.3.8-.9 1.3-1.6 1.5.2-.8-.1-1.6-.6-2.2z"/>
          <path d="M8 21.5c1.8.9 6.2.9 8 0"/>
        </svg>
      </div>

      <!-- Compact left-bottom roll icons -->
      <div class="touch-roll-cluster">
        <div class="toy-icon-btn" id="m-roll-l" role="button" aria-label="Roll Left">
          <svg viewBox="0 0 24 24"><path d="M3 5v5h5"/><path d="M4.6 14.5a8 8 0 1 0 1.9-8.3L3 10"/></svg>
        </div>
        <div class="toy-icon-btn" id="m-roll-r" role="button" aria-label="Roll Right">
          <svg viewBox="0 0 24 24"><path d="M21 5v5h-5"/><path d="M19.4 14.5a8 8 0 1 1-1.9-8.3L21 10"/></svg>
        </div>
      </div>

      <!-- Compact bottom-center utility icons (use div role="button" so Chrome never long-press vibrates!) -->
      <div class="touch-util-cluster">
        <div class="toy-icon-btn toy-icon-sm" id="m-gear" role="button" aria-label="Landing Gear">
          <svg viewBox="0 0 24 24"><path d="M12 4v8"/><circle cx="12" cy="17" r="3.5"/><path d="M7 10l5 3 5-3"/></svg>
        </div>
        <div class="toy-icon-btn toy-icon-sm" id="m-flaps" role="button" aria-label="Flaps">
          <svg viewBox="0 0 24 24">
            <path d="M3 10c3.5-3 8.5-3 12-1.2l-1.2 2.4H3.4z"/>
            <path d="M14.5 10.6l5.8 4.4-1.4 2.1-5.6-4.2z"/>
            <path d="M18.2 7.2c1.2 1.1 1.8 2.4 1.9 3.8" stroke-dasharray="1.8 1.8"/>
          </svg>
          <span class="toy-badge" id="m-flaps-badge">—</span>
        </div>
        <div class="toy-icon-btn toy-icon-sm" id="m-cam" role="button" aria-label="Camera">
          <svg viewBox="0 0 24 24"><rect x="3" y="7" width="13" height="10" rx="2"/><path d="M16 10l5-3v10l-5-3z"/></svg>
        </div>
        <div class="toy-icon-btn toy-icon-sm" id="m-look" role="button" aria-label="Free Look">
          <svg viewBox="0 0 24 24"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="3"/></svg>
        </div>
        <div class="toy-icon-btn toy-icon-sm" id="m-bail" role="button" aria-label="Eject (hold)">
          <svg viewBox="0 0 24 24"><path d="M4 4a8 5.5 0 0 1 16 0z"/><path d="M5 4.5L10 14M19 4.5L14 14M12 4v10"/><circle cx="12" cy="17.5" r="2.2"/><path d="M12 19.7v2.3M9.8 22h4.4"/></svg>
        </div>
      </div>

      <!-- Right-thumb Fire icon button (drag-to-aim + fire!) -->
      <div class="toy-fire-btn" id="m-fire" role="button" aria-label="Fire">
        <svg viewBox="0 0 32 32">
          <circle cx="16" cy="16" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/>
          <path d="M16 3v6M16 23v6M3 16h6M23 16h6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
          <circle cx="16" cy="16" r="2.8" fill="currentColor"/>
        </svg>
      </div>
    `;
    container.appendChild(this.root);

    this.aimPad = this.root.querySelector('#touch-aim-pad')!;
    this.fireBtn = this.root.querySelector('#m-fire')!;
    this.throttleTrack = this.root.querySelector('#touch-throttle')!;
    this.throttleFill = this.root.querySelector('#touch-thr-fill')!;
    this.throttleKnob = this.root.querySelector('#touch-thr-knob')!;
    this.brakePad = this.root.querySelector('#touch-brake')!;
    this.rollLBtn = this.root.querySelector('#m-roll-l')!;
    this.rollRBtn = this.root.querySelector('#m-roll-r')!;
    this.gearBtn = this.root.querySelector('#m-gear')!;
    this.flapsBtn = this.root.querySelector('#m-flaps')!;
    this.flapsBadge = this.root.querySelector('#m-flaps-badge')!;
    this.camBtn = this.root.querySelector('#m-cam')!;
    this.lookBtn = this.root.querySelector('#m-look')!;
    this.bailBtn = this.root.querySelector('#m-bail')!;
    this.wepBtn = this.root.querySelector('#m-wep')!;

    this.bindTouchEvents(onFirstGesture);
  }

  private suppressBrowserLongPress(el: HTMLElement): void {
    el.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
      },
      { passive: false },
    );
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private safeCapture(el: HTMLElement, pointerId: number): void {
    try {
      el.setPointerCapture(pointerId);
    } catch {
      // Ignore synthetic or already-released pointer IDs
    }
  }

  private bindTouchEvents(onFirstGesture: () => void): void {
    for (const el of [
      this.aimPad,
      this.fireBtn,
      this.throttleTrack,
      this.brakePad,
      this.rollLBtn,
      this.rollRBtn,
      this.gearBtn,
      this.flapsBtn,
      this.camBtn,
      this.lookBtn,
      this.bailBtn,
      this.wepBtn,
    ]) {
      this.suppressBrowserLongPress(el);
    }

    // 1. Right-side drag aim pad
    this.aimPad.addEventListener('pointerdown', (e) => {
      onFirstGesture();
      if (this.aimPointerId !== null) return;
      this.aimPointerId = e.pointerId;
      this.aimLastX = e.clientX;
      this.aimLastY = e.clientY;
      this.safeCapture(this.aimPad, e.pointerId);
    });
    this.aimPad.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.aimPointerId) return;
      const dx = (e.clientX - this.aimLastX) * 2.6;
      const dy = (e.clientY - this.aimLastY) * 1.35;
      this.aimLastX = e.clientX;
      this.aimLastY = e.clientY;
      this.input.addTouchAimDelta(dx, dy);
    });
    const endAim = (e: PointerEvent) => {
      if (e.pointerId === this.aimPointerId) this.aimPointerId = null;
    };
    this.aimPad.addEventListener('pointerup', endAim);
    this.aimPad.addEventListener('pointercancel', endAim);

    // 2. Thumb Fire button with simultaneous drag-to-aim!
    this.fireBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onFirstGesture();
      this.firePointerId = e.pointerId;
      this.fireLastX = e.clientX;
      this.fireLastY = e.clientY;
      this.input.touchFiring = true;
      this.fireBtn.classList.add('active');
      this.safeCapture(this.fireBtn, e.pointerId);
    });
    this.fireBtn.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.firePointerId) return;
      const dx = (e.clientX - this.fireLastX) * 2.6;
      const dy = (e.clientY - this.fireLastY) * 1.4;
      this.fireLastX = e.clientX;
      this.fireLastY = e.clientY;
      this.input.addTouchAimDelta(dx, dy);
    });
    const endFire = (e: PointerEvent) => {
      if (e.pointerId !== this.firePointerId) return;
      this.firePointerId = null;
      this.input.touchFiring = false;
      this.fireBtn.classList.remove('active');
    };
    this.fireBtn.addEventListener('pointerup', endFire);
    this.fireBtn.addEventListener('pointercancel', endFire);

    // 3. Left vertical throttle bar + pull-below-zero wheel brake
    const applyTouchBrake = () => {
      this.input.touchBrake = this.brakePadHeld ? 1 : this.dragBrake;
      const braking = this.input.touchBrake > 0.01;
      this.brakePad.classList.toggle('active', braking || this.brakePadHeld);
      this.throttleTrack.classList.toggle('is-braking', braking);
    };
    const updateThrottleFromY = (clientY: number) => {
      const rect = this.throttleTrack.getBoundingClientRect();
      const { ratio, brake } = mapTouchThrottleDrag(clientY, rect.top, rect.height);
      const thr = mapTouchRatioToThrottle(ratio);
      // Dragging below 100% kills the afterburner; the flame button owns WEP.
      if (thr < 1.0) this.wepOn = false;
      this.dragBrake = brake;
      // While braking below zero the throttle knob parks at 0 (spring-back).
      this.input.throttle = this.wepOn && brake <= 0 ? 1.1 : thr;
      applyTouchBrake();
    };
    this.throttleTrack.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onFirstGesture();
      this.thrPointerId = e.pointerId;
      this.safeCapture(this.throttleTrack, e.pointerId);
      updateThrottleFromY(e.clientY);
    });
    this.throttleTrack.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.thrPointerId) return;
      updateThrottleFromY(e.clientY);
    });
    const endThr = (e: PointerEvent) => {
      if (e.pointerId !== this.thrPointerId) return;
      this.thrPointerId = null;
      this.dragBrake = 0;
      applyTouchBrake();
    };
    this.throttleTrack.addEventListener('pointerup', endThr);
    this.throttleTrack.addEventListener('pointercancel', endThr);

    // 3a. Dedicated wheel-brake pad right under the throttle track.
    this.brakePad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onFirstGesture();
      this.brakePadHeld = true;
      this.safeCapture(this.brakePad, e.pointerId);
      applyTouchBrake();
    });
    const endBrake = () => {
      this.brakePadHeld = false;
      applyTouchBrake();
    };
    this.brakePad.addEventListener('pointerup', endBrake);
    this.brakePad.addEventListener('pointercancel', endBrake);

    // 3b. WEP flame button: tap toggles afterburner, only at 100% throttle.
    this.wepBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onFirstGesture();
      if (this.input.throttle < 1.0) return;
      this.wepOn = !this.wepOn;
      this.input.throttle = this.wepOn ? 1.1 : 1.0;
    });

    // 4. Roll Left & Roll Right hold controls
    const updateRoll = () => {
      this.input.touchRoll = (this.rollRActive ? 1 : 0) - (this.rollLActive ? 1 : 0);
    };
    this.rollLBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onFirstGesture();
      this.rollLActive = true;
      this.rollLBtn.classList.add('active');
      updateRoll();
    });
    const endRollL = () => {
      this.rollLActive = false;
      this.rollLBtn.classList.remove('active');
      updateRoll();
    };
    this.rollLBtn.addEventListener('pointerup', endRollL);
    this.rollLBtn.addEventListener('pointercancel', endRollL);

    this.rollRBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onFirstGesture();
      this.rollRActive = true;
      this.rollRBtn.classList.add('active');
      updateRoll();
    });
    const endRollR = () => {
      this.rollRActive = false;
      this.rollRBtn.classList.remove('active');
      updateRoll();
    };
    this.rollRBtn.addEventListener('pointerup', endRollR);
    this.rollRBtn.addEventListener('pointercancel', endRollR);

    // 5. Instant-response Utility Icon Controls (triggered cleanly on pointerdown)
    this.gearBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onFirstGesture();
      this.input.queueGearToggle();
    });
    this.flapsBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onFirstGesture();
      this.input.queueFlapsCycle();
    });
    this.camBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onFirstGesture();
      this.input.queueCameraCycle();
    });
    // Free-look MODE toggle: tap to look around (plane keeps flying), tap again to return.
    this.lookBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onFirstGesture();
      this.lookMode = !this.lookMode;
      this.input.touchLookMode = this.lookMode;
      this.lookBtn.classList.toggle('is-look-on', this.lookMode);
    });
    // Hold-to-bailout (same 2 s hold-J logic on desktop)
    const setBail = (down: boolean) => {
      this.input.touchBailout = down;
      this.bailBtn.classList.toggle('active', down);
    };
    this.bailBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onFirstGesture();
      setBail(true);
    });
    this.bailBtn.addEventListener('pointerup', () => setBail(false));
    this.bailBtn.addEventListener('pointercancel', () => setBail(false));
  }

  public sync(visible: boolean, throttle: number, gearDown = true, flapsStage = 0): void {
    this.root.classList.toggle('hidden', !visible);
    if (!visible) return;
    const pct = mapThrottleToTouchRatio(throttle) * 100;
    this.throttleFill.style.height = `${pct}%`;
    this.throttleKnob.style.bottom = `calc(${pct}% - 8px)`;
    this.throttleFill.classList.toggle('is-wep', throttle > 1.01);
    // Flame button: armed (bright) only at 100% throttle, lit while WEP burns.
    this.wepBtn.classList.toggle('is-armed', throttle >= 1.0);
    this.wepBtn.classList.toggle('is-on', throttle > 1.01);

    this.gearBtn.classList.toggle('active', gearDown);
    this.flapsBtn.classList.toggle('active', flapsStage > 0);
    this.flapsBtn.classList.toggle('is-landing', flapsStage === 2);
    this.flapsBadge.textContent = flapsStage === 2 ? 'L' : flapsStage === 1 ? 'C' : '—';
  }
}
