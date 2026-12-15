import { InputManager } from '../input/inputManager';
import { clamp } from '../physics/math';

export const THROTTLE_STOP_LOW = 0.76;
export const THROTTLE_STOP_HIGH = 0.88;

/**
 * Slider ratio [0..1] -> throttle [0..1.0] with a 100% detent band
 * [0.76..0.88] at the top. WEP is NOT on the slider anymore: it lives on
 * the separate flame button above the throttle (see MobileControls).
 */
export function mapTouchRatioToThrottle(ratio: number): number {
  const r = clamp(ratio, 0, 1);
  if (r <= THROTTLE_STOP_LOW) {
    return (r / THROTTLE_STOP_LOW) * 1.0;
  }
  return 1.0;
}

export function mapThrottleToTouchRatio(throttle: number): number {
  const thr = clamp(throttle, 0, 1.1);
  if (thr <= 1.0) {
    return thr * THROTTLE_STOP_LOW;
  }
  return THROTTLE_STOP_HIGH + clamp((thr - 1.0) / 0.1, 0, 1) * (1 - THROTTLE_STOP_HIGH);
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
  private readonly rollLBtn: HTMLElement;
  private readonly rollRBtn: HTMLElement;
  private readonly gearBtn: HTMLElement;
  private readonly flapsBtn: HTMLElement;
  private readonly flapsBadge: HTMLElement;
  private readonly camBtn: HTMLElement;
  private readonly lookBtn: HTMLElement;
  private readonly bailBtn: HTMLElement;
  private readonly wepBtn: HTMLElement;
  private readonly stickPad: HTMLElement;
  private readonly stickKnob: HTMLElement;

  private aimPointerId: number | null = null;
  private aimLastX = 0;
  private aimLastY = 0;

  private firePointerId: number | null = null;
  private fireLastX = 0;
  private fireLastY = 0;

  private thrPointerId: number | null = null;
  /** Afterburner toggle: only engageable at 100% throttle (flame button). */
  private wepOn = false;
  private stickPointerId: number | null = null;
  private stickLastX = 0;
  private stickLastY = 0;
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

      <!-- Left vertical throttle slider (0-100% only; WEP is the flame button above) -->
      <div class="touch-throttle" id="touch-throttle" aria-label="Throttle">
        <div class="touch-throttle-stop" title="100% Max Military Power Stop"><span>100</span></div>
        <div class="touch-throttle-fill" id="touch-thr-fill"></div>
        <div class="touch-throttle-knob" id="touch-thr-knob"></div>
      </div>

      <!-- WEP flame button: lights up only at 100% throttle, tap to engage afterburner -->
      <div class="touch-wep-btn" id="m-wep" role="button" aria-label="Afterburner (WEP)">
        <svg viewBox="0 0 32 32" aria-hidden="true">
          <path d="M16 3c1.2 5.2-3.4 7.6-3.4 11.4a5.4 5.4 0 0 0 10.8 0c0-2.2-1-3.8-2.2-5.4-.9 1.3-1.9 2-3 2.2C18.6 8.4 17.6 5.4 16 3z" fill="#ff8a2b" stroke="#7a3c08" stroke-width="1.4" stroke-linejoin="round"/>
          <path d="M16 15.5c.7 2.4-1.6 3.5-1.6 5.3a3 3 0 0 0 6 0c0-1.2-.6-2-1.2-2.9-.5.7-1 1-1.6 1.1.3-1.3-.3-2.7-1.6-3.5z" fill="#ffd24c" stroke="#8a5a08" stroke-width="1" stroke-linejoin="round"/>
          <circle cx="11.5" cy="26.5" r="1.3" fill="#ff8a2b" stroke="#7a3c08" stroke-width="0.8"/>
          <circle cx="20.5" cy="27.5" r="1.1" fill="#ffd24c" stroke="#8a5a08" stroke-width="0.8"/>
          <circle cx="16" cy="28.5" r="0.9" fill="#ff8a2b" stroke="#7a3c08" stroke-width="0.8"/>
        </svg>
      </div>

      <!-- Compact aim joystick (same height as the throttle track) -->
      <div class="touch-stick" id="touch-stick" aria-label="Aim stick">
        <div class="touch-stick-knob" id="touch-stick-knob"></div>
      </div>

      <!-- Compact left-bottom roll icons -->
      <div class="touch-roll-cluster">
        <div class="toy-icon-btn" id="m-roll-l" role="button" aria-label="Roll Left">
          <svg viewBox="0 0 24 24"><path d="M9 14l-4-4 4-4"/><path d="M5 10h9a5 5 0 0 1 0 10h-2"/></svg>
        </div>
        <div class="toy-icon-btn" id="m-roll-r" role="button" aria-label="Roll Right">
          <svg viewBox="0 0 24 24"><path d="M15 14l4-4-4-4"/><path d="M19 10h-9a5 5 0 0 0 0 10h2"/></svg>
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
        <div class="toy-icon-btn toy-icon-sm" id="m-look" role="button" aria-label="Free Look (hold)">
          <svg viewBox="0 0 24 24"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="3"/></svg>
        </div>
        <div class="toy-icon-btn toy-icon-sm" id="m-bail" role="button" aria-label="Bailout (hold)">
          <svg viewBox="0 0 24 24"><path d="M12 3a7 7 0 0 1 7 7c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 7-7z"/><circle cx="12" cy="10" r="2.6"/></svg>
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
    this.rollLBtn = this.root.querySelector('#m-roll-l')!;
    this.rollRBtn = this.root.querySelector('#m-roll-r')!;
    this.gearBtn = this.root.querySelector('#m-gear')!;
    this.flapsBtn = this.root.querySelector('#m-flaps')!;
    this.flapsBadge = this.root.querySelector('#m-flaps-badge')!;
    this.camBtn = this.root.querySelector('#m-cam')!;
    this.lookBtn = this.root.querySelector('#m-look')!;
    this.bailBtn = this.root.querySelector('#m-bail')!;
    this.wepBtn = this.root.querySelector('#m-wep')!;
    this.stickPad = this.root.querySelector('#touch-stick')!;
    this.stickKnob = this.root.querySelector('#touch-stick-knob')!;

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
      this.rollLBtn,
      this.rollRBtn,
      this.gearBtn,
      this.flapsBtn,
      this.camBtn,
      this.lookBtn,
      this.bailBtn,
      this.wepBtn,
      this.stickPad,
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
      const dx = (e.clientX - this.aimLastX) * 1.95;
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

    // 1b. Compact aim joystick (thumb stick, same height as throttle track):
    // drag inside the pad -> aim deltas; knob follows the thumb, springs home.
    const stickCenter = () => {
      const r = this.stickPad.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 };
    };
    const setStickKnob = (dx: number, dy: number) => {
      this.stickKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    };
    this.stickPad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onFirstGesture();
      if (this.stickPointerId !== null) return;
      this.stickPointerId = e.pointerId;
      this.stickLastX = e.clientX;
      this.stickLastY = e.clientY;
      this.safeCapture(this.stickPad, e.pointerId);
    });
    this.stickPad.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stickPointerId) return;
      const dx = (e.clientX - this.stickLastX) * 1.95;
      const dy = (e.clientY - this.stickLastY) * 1.35;
      this.stickLastX = e.clientX;
      this.stickLastY = e.clientY;
      this.input.addTouchAimDelta(dx, dy);
      const c = stickCenter();
      const kx = clamp(e.clientX - c.x, -c.r, c.r);
      const ky = clamp(e.clientY - c.y, -c.r, c.r);
      setStickKnob(kx, ky);
    });
    const endStick = (e: PointerEvent) => {
      if (e.pointerId === this.stickPointerId) {
        this.stickPointerId = null;
        setStickKnob(0, 0);
      }
    };
    this.stickPad.addEventListener('pointerup', endStick);
    this.stickPad.addEventListener('pointercancel', endStick);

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
      const dx = (e.clientX - this.fireLastX) * 2.0;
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

    // 3. Left vertical throttle bar with 100% Stop Gate before WEP
    const updateThrottleFromY = (clientY: number) => {
      const rect = this.throttleTrack.getBoundingClientRect();
      const ratio = clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
      const thr = mapTouchRatioToThrottle(ratio);
      // Dragging below 100% kills the afterburner; the flame button owns WEP.
      if (thr < 1.0) this.wepOn = false;
      this.input.throttle = this.wepOn ? 1.1 : thr;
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
      if (e.pointerId === this.thrPointerId) this.thrPointerId = null;
    };
    this.throttleTrack.addEventListener('pointerup', endThr);
    this.throttleTrack.addEventListener('pointercancel', endThr);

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
    // Hold free-look (same as holding C on keyboard): drag on aim pad looks around
    const setLook = (down: boolean) => {
      this.input.touchFreeLook = down;
      this.lookBtn.classList.toggle('active', down);
    };
    this.lookBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onFirstGesture();
      setLook(true);
    });
    this.lookBtn.addEventListener('pointerup', () => setLook(false));
    this.lookBtn.addEventListener('pointercancel', () => setLook(false));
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
