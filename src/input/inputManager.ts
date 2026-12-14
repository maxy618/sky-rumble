import { GameSettings } from './settings';
import { clamp } from '../physics/math';

export interface InputActions {
  roll: number;
  pitch: number;
  yaw: number;
  throttle: number;
  firing: boolean;
  freeLook: boolean;
  freeLookYawDelta: number;
  freeLookPitchDelta: number;
  aimYawDelta: number;
  aimPitchDelta: number;
  brake: number;
  toggleGearPressed: boolean;
  cycleFlapsPressed: boolean;
  cycleCameraPressed: boolean;
  respawnPressed: boolean;
  pausePressed: boolean;
}

export class InputManager {
  private keys = new Set<string>();
  private settings: GameSettings;
  private canvas: HTMLCanvasElement;

  public throttle = 0.0;
  public mouseFiring = false;
  public touchFiring = false;
  public touchRoll = 0;
  public pointerLocked = false;
  public isFlightActive = false;

  private aimDeltaX = 0;
  private aimDeltaY = 0;
  private freeLookDeltaX = 0;
  private freeLookDeltaY = 0;
  private draggingFallback = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  private toggleGearQueued = false;
  private cycleFlapsQueued = false;
  private cycleCameraQueued = false;
  private respawnQueued = false;
  private pauseQueued = false;

  private onFirstGesture?: () => void;

  constructor(canvas: HTMLCanvasElement, settings: GameSettings, onFirstGesture?: () => void) {
    this.canvas = canvas;
    this.settings = settings;
    this.onFirstGesture = onFirstGesture;
    this.bindEvents();
  }

  public updateSettings(settings: GameSettings): void {
    this.settings = settings;
  }

  public isTouchDevice(): boolean {
    if (this.settings.touchMode === 'on') return true;
    if (this.settings.touchMode === 'off') return false;
    return typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
  }

  public requestPointerLockSafe(): void {
    if (this.isTouchDevice()) return;
    try {
      const maybePromise = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {
          // Embedded/sandboxed documents disallow pointer lock; drag-aim fallback handles this cleanly
        });
      }
    } catch {
      // Fallback drag aim still works seamlessly
    }
  }

  public releasePointerLock(): void {
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
  }

  public addTouchAimDelta(dx: number, dy: number): void {
    this.aimDeltaX += dx;
    this.aimDeltaY += dy;
  }

  public queueGearToggle(): void {
    this.toggleGearQueued = true;
  }

  public queueFlapsCycle(): void {
    this.cycleFlapsQueued = true;
  }

  public queueCameraCycle(): void {
    this.cycleCameraQueued = true;
  }

  public queueRespawn(): void {
    this.respawnQueued = true;
  }

  private bindEvents(): void {
    const notifyGesture = () => {
      this.onFirstGesture?.();
    };

    window.addEventListener('keydown', (e) => {
      notifyGesture();
      if (e.repeat) return;
      this.keys.add(e.code);

      const kb = this.settings.keybinds;
      if (e.code === kb.gear) this.toggleGearQueued = true;
      if (e.code === kb.flaps) this.cycleFlapsQueued = true;
      if (e.code === kb.camera) this.cycleCameraQueued = true;
      if (e.code === kb.respawn) this.respawnQueued = true;
      if (e.code === 'Escape') this.pauseQueued = true;
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouseFiring = false;
    });

    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
    });

    this.canvas.addEventListener('mousedown', (e) => {
      notifyGesture();
      if (!this.isFlightActive || this.isTouchDevice()) return;
      if (e.button === 0) {
        this.mouseFiring = true;
        if (!this.pointerLocked) {
          this.requestPointerLockSafe();
        }
      } else if (e.button === 2) {
        this.draggingFallback = true;
      }
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseFiring = false;
      if (e.button === 2) this.draggingFallback = false;
    });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('mousemove', (e) => {
      if (!this.isFlightActive || this.isTouchDevice()) return;
      let dx = 0;
      let dy = 0;
      if (this.pointerLocked) {
        dx = e.movementX;
        dy = e.movementY;
      } else if (this.draggingFallback || e.buttons === 0) {
        // Gentle fallback tracking when pointer lock isn't active
        dx = e.clientX - this.lastPointerX;
        dy = e.clientY - this.lastPointerY;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
        if (Math.abs(dx) > 120 || Math.abs(dy) > 120) {
          dx = 0;
          dy = 0;
        }
      }

      if (this.keys.has(this.settings.keybinds.freeLook)) {
        this.freeLookDeltaX += dx;
        this.freeLookDeltaY += dy;
      } else {
        this.aimDeltaX += dx;
        this.aimDeltaY += dy;
      }
    });

    // Crisp ~10% mouse wheel throttle control (easy to hit 40%, 100%, WEP, or 0%)
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        notifyGesture();
        if (!this.isFlightActive) return;
        e.preventDefault();
        const dir = e.deltaY < 0 ? 1 : -1;
        // Snap smoothly in 10% increments (110% = WEP)
        const nextPct = Math.round(this.throttle * 10) * 10 + dir * 10;
        this.throttle = clamp(nextPct / 100, 0, 1.1);
      },
      { passive: false },
    );
  }

  public sample(dt: number): InputActions {
    const kb = this.settings.keybinds;

    // Continuous keyboard throttle (Shift / Ctrl)
    if (this.keys.has(kb.throttleUp)) {
      this.throttle = clamp(this.throttle + 0.55 * dt, 0, 1.1);
    }
    if (this.keys.has(kb.throttleDown)) {
      this.throttle = clamp(this.throttle - 0.55 * dt, 0, 1.1);
    }

    const rollKey = (this.keys.has(kb.rollRight) ? 1 : 0) - (this.keys.has(kb.rollLeft) ? 1 : 0);
    const pitchKey = (this.keys.has(kb.pitchUp) ? 1 : 0) - (this.keys.has(kb.pitchDown) ? 1 : 0);
    const yawKey = (this.keys.has(kb.yawRight) ? 1 : 0) - (this.keys.has(kb.yawLeft) ? 1 : 0);

    const sens = 0.0024 * this.settings.mouseSensitivity;
    const ySign = this.settings.invertMouseY ? 1 : -1;

    const actions: InputActions = {
      roll: clamp(rollKey + this.touchRoll, -1, 1),
      pitch: pitchKey,
      yaw: yawKey,
      throttle: this.throttle,
      firing: this.mouseFiring || this.touchFiring,
      freeLook: this.keys.has(kb.freeLook),
      freeLookYawDelta: this.freeLookDeltaX * 0.004,
      freeLookPitchDelta: this.freeLookDeltaY * 0.004,
      aimYawDelta: this.aimDeltaX * sens,
      aimPitchDelta: this.aimDeltaY * sens * ySign,
      brake: this.keys.has(kb.brake) ? 1 : 0,
      toggleGearPressed: this.toggleGearQueued,
      cycleFlapsPressed: this.cycleFlapsQueued,
      cycleCameraPressed: this.cycleCameraQueued,
      respawnPressed: this.respawnQueued,
      pausePressed: this.pauseQueued,
    };

    this.aimDeltaX = 0;
    this.aimDeltaY = 0;
    this.freeLookDeltaX = 0;
    this.freeLookDeltaY = 0;
    this.toggleGearQueued = false;
    this.cycleFlapsQueued = false;
    this.cycleCameraQueued = false;
    this.respawnQueued = false;
    this.pauseQueued = false;

    return actions;
  }
}
