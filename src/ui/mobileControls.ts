import { InputManager } from '../input/inputManager';
import { clamp } from '../physics/math';

/**
 * Ultra-minimalist, icon-only mobile touch controls in Sky Rumble's toy style.
 * - Right side: drag anywhere to steer the War Thunder aim circle.
 * - Fire button (pure icon, zero "Fire" text): positioned for the right thumb and
 *   supports simultaneous drag-to-aim while firing!
 * - Left edge: slim vertical throttle bar (0% -> 100% -> WEP).
 * - Compact icon-only toy pills for Roll L/R, Gear, Flaps, Camera.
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

  private aimPointerId: number | null = null;
  private aimLastX = 0;
  private aimLastY = 0;

  private firePointerId: number | null = null;
  private fireLastX = 0;
  private fireLastY = 0;

  private thrPointerId: number | null = null;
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

      <!-- Left vertical throttle slider -->
      <div class="touch-throttle" id="touch-throttle" aria-label="Throttle">
        <div class="touch-throttle-wep"></div>
        <div class="touch-throttle-fill" id="touch-thr-fill"></div>
        <div class="touch-throttle-knob" id="touch-thr-knob"></div>
      </div>

      <!-- Compact left-bottom roll icons -->
      <div class="touch-roll-cluster">
        <button class="toy-icon-btn" id="m-roll-l" aria-label="Roll Left">
          <svg viewBox="0 0 24 24"><path d="M9 14l-4-4 4-4"/><path d="M5 10h9a5 5 0 0 1 0 10h-2"/></svg>
        </button>
        <button class="toy-icon-btn" id="m-roll-r" aria-label="Roll Right">
          <svg viewBox="0 0 24 24"><path d="M15 14l4-4-4-4"/><path d="M19 10h-9a5 5 0 0 0 0 10h2"/></svg>
        </button>
      </div>

      <!-- Compact bottom-center utility icons -->
      <div class="touch-util-cluster">
        <button class="toy-icon-btn toy-icon-sm" id="m-gear" aria-label="Landing Gear">
          <svg viewBox="0 0 24 24"><path d="M12 4v8"/><circle cx="12" cy="17" r="3.5"/><path d="M7 10l5 3 5-3"/></svg>
        </button>
        <button class="toy-icon-btn toy-icon-sm" id="m-flaps" aria-label="Flaps">
          <svg viewBox="0 0 24 24"><path d="M4 11h11l5 6H9z"/><path d="M4 11l3-4h8"/></svg>
        </button>
        <button class="toy-icon-btn toy-icon-sm" id="m-cam" aria-label="Camera">
          <svg viewBox="0 0 24 24"><rect x="3" y="7" width="13" height="10" rx="2"/><path d="M16 10l5-3v10l-5-3z"/></svg>
        </button>
      </div>

      <!-- Right-thumb Fire icon button (drag-to-aim + fire!) -->
      <button class="toy-fire-btn" id="m-fire" aria-label="Fire">
        <svg viewBox="0 0 32 32">
          <circle cx="16" cy="16" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/>
          <path d="M16 3v6M16 23v6M3 16h6M23 16h6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
          <circle cx="16" cy="16" r="2.8" fill="currentColor"/>
        </svg>
      </button>
    `;
    container.appendChild(this.root);

    this.aimPad = this.root.querySelector('#touch-aim-pad')!;
    this.fireBtn = this.root.querySelector('#m-fire')!;
    this.throttleTrack = this.root.querySelector('#touch-throttle')!;
    this.throttleFill = this.root.querySelector('#touch-thr-fill')!;
    this.throttleKnob = this.root.querySelector('#touch-thr-knob')!;
    this.rollLBtn = this.root.querySelector('#m-roll-l')!;
    this.rollRBtn = this.root.querySelector('#m-roll-r')!;

    this.bindTouchEvents(onFirstGesture);
  }

  private bindTouchEvents(onFirstGesture: () => void): void {
    // 1. Right-side drag aim pad
    this.aimPad.addEventListener('pointerdown', (e) => {
      onFirstGesture();
      if (this.aimPointerId !== null) return;
      this.aimPointerId = e.pointerId;
      this.aimLastX = e.clientX;
      this.aimLastY = e.clientY;
      this.aimPad.setPointerCapture(e.pointerId);
    });
    this.aimPad.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.aimPointerId) return;
      const dx = (e.clientX - this.aimLastX) * 1.35;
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
      this.fireBtn.setPointerCapture(e.pointerId);
    });
    this.fireBtn.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.firePointerId) return;
      const dx = (e.clientX - this.fireLastX) * 1.4;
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

    // 3. Left vertical throttle bar (0% -> 100% -> WEP)
    const updateThrottleFromY = (clientY: number) => {
      const rect = this.throttleTrack.getBoundingClientRect();
      const ratio = clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
      this.input.throttle = ratio * 1.1;
    };
    this.throttleTrack.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      onFirstGesture();
      this.thrPointerId = e.pointerId;
      this.throttleTrack.setPointerCapture(e.pointerId);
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

    // 4. Roll Left & Roll Right hold buttons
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

    // 5. Utility icon buttons
    this.root.querySelector('#m-gear')!.addEventListener('click', () => {
      onFirstGesture();
      this.input.queueGearToggle();
    });
    this.root.querySelector('#m-flaps')!.addEventListener('click', () => {
      onFirstGesture();
      this.input.queueFlapsCycle();
    });
    this.root.querySelector('#m-cam')!.addEventListener('click', () => {
      onFirstGesture();
      this.input.queueCameraCycle();
    });
  }

  public sync(visible: boolean, throttle: number): void {
    this.root.classList.toggle('hidden', !visible);
    if (!visible) return;
    const pct = clamp(throttle / 1.1, 0, 1) * 100;
    this.throttleFill.style.height = `${pct}%`;
    this.throttleKnob.style.bottom = `calc(${pct}% - 9px)`;
    this.throttleFill.classList.toggle('is-wep', throttle > 1.01);
  }
}
