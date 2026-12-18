import { GameSettings } from './settings';
import { clamp } from '../physics/math';

export interface InputActions {
  roll: number;
  pitch: number;
  yaw: number;
  throttle: number;
  firing: boolean;
  zooming: boolean;
  freeLook: boolean;
  freeLookYawDelta: number;
  freeLookPitchDelta: number;
  /** Positive = RIGHT, Negative = LEFT */
  aimYawDelta: number;
  /** Positive = UP, Negative = DOWN */
  aimPitchDelta: number;
  usingCursorScreenAim: boolean;
  cursorNdcX: number;
  cursorNdcY: number;
  hasCursorPos: boolean;
  altCursorMode: boolean;
  brake: number;
  toggleGearPressed: boolean;
  cycleFlapsPressed: boolean;
  cycleCameraPressed: boolean;
  reloadPressed: boolean;
  respawnPressed: boolean;
  respawnHeld: boolean;
  pausePressed: boolean;
  weaponTogglePressed: boolean;
}

/** Wheel brake mixing: key, below-zero wheel drag, touch brake pad and
 *  automatic idle-throttle braking. Never brakes while airborne. */
export function resolveGroundBrake(args: {
  keyBrake: boolean;
  onGround: boolean;
  holdBrake: number;
  wheelBrake: number;
  touchBrake: number;
  throttle: number;
}): number {
  if (!args.onGround) return 0;
  const autoBrake = args.throttle <= 0.001 ? 1 : 0;
  return clamp(
    Math.max(args.keyBrake ? 1 : 0, args.holdBrake, args.wheelBrake, args.touchBrake, autoBrake),
    0,
    1,
  );
}

export class InputManager {
  private keys = new Set<string>();
  private settings: GameSettings;
  private canvas: HTMLCanvasElement;

  public throttle = 0.0;
  public mouseFiring = false;
  public touchFiring = false;
  /** Mobile hold-to-bailout (feeds respawnHeld, same 2 s hold-J logic). */
  public touchBailout = false;
  /** Mobile free-look MODE (toggle): while on, touch drags look around instead of steering. */
  public touchLookMode = false;
  public touchRoll = 0;
  /** Mobile wheel brake (throttle dragged below 0 or brake pad held). */
  public touchBrake = 0;
  public zooming = false;
  public pointerLocked = false;
  public isFlightActive = false;
  public altCursorMode = false;
  private wheelBrake = 0;
  private lastOnGround = true;

  private aimDeltaX = 0;
  private aimDeltaY = 0;
  private freeLookDeltaX = 0;
  private freeLookDeltaY = 0;

  private lastClientX: number | null = null;
  private lastClientY: number | null = null;
  private cursorNdcX = 0;
  private cursorNdcY = 0;
  private hasCursorPos = false;

  private toggleGearQueued = false;
  private cycleFlapsQueued = false;
  private cycleCameraQueued = false;
  private reloadQueued = false;
  private respawnQueued = false;
  private pauseQueued = false;
  private weaponToggleQueued = false;

  private onFirstGesture?: () => void;

  constructor(canvas: HTMLCanvasElement, settings: GameSettings, onFirstGesture?: () => void) {
    this.canvas = canvas;
    this.settings = settings;
    this.onFirstGesture = onFirstGesture;
    this.bindEvents();
  }

  public updateSettings(settings: GameSettings): void {
    this.settings = settings;
    this.syncCursorStyle();
  }

  public setFlightActive(active: boolean): void {
    this.isFlightActive = active;
    if (!active) {
      this.altCursorMode = false;
      this.mouseFiring = false;
      this.zooming = false;
      this.lastClientX = null;
      this.lastClientY = null;
      this.releasePointerLock();
    }
    this.syncCursorStyle();
  }

  public syncCursorStyle(): void {
    const touch = this.isTouchDevice();
    const hideCursor = this.isFlightActive && !touch && !this.altCursorMode;
    this.canvas.style.cursor = hideCursor ? 'none' : 'auto';
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.toggle('flight-cursor-hidden', hideCursor);
      document.body.classList.toggle('alt-cursor-active', this.isFlightActive && this.altCursorMode);
    }
  }

  public isTouchDevice(): boolean {
    if (this.settings.touchMode === 'on') return true;
    if (this.settings.touchMode === 'off') return false;
    return typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
  }

  public requestPointerLockSafe(): void {
    if (this.isTouchDevice() || this.altCursorMode || !this.isFlightActive) return;
    try {
      const maybePromise = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {
          // Embedded/sandboxed documents disallow pointer lock; circle-first cursor aim handles this cleanly
        });
      }
    } catch {
      // Fallback cursor aim handles this seamlessly
    }
  }

  public releasePointerLock(): void {
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
  }

  public addTouchAimDelta(dx: number, dy: number): void {
    if (this.touchLookMode) {
      this.freeLookDeltaX += dx;
      this.freeLookDeltaY += dy;
    } else {
      this.aimDeltaX += dx;
      this.aimDeltaY += dy;
    }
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

  public resetBrakes(): void {
    this.wheelBrake = 0;
    this.touchBrake = 0;
  }

  public queueRespawn(): void {
    this.respawnQueued = true;
  }

  private bindEvents(): void {
    const notifyGesture = () => {
      this.onFirstGesture?.();
    };

    window.addEventListener(
      'keydown',
      (e) => {
        notifyGesture();

        // Hold Alt to temporarily free OS cursor in flight (circle stays completely frozen!)
        if ((e.code === 'AltLeft' || e.code === 'AltRight') && this.isFlightActive && !this.isTouchDevice()) {
          e.preventDefault();
          if (!this.altCursorMode) {
            this.altCursorMode = true;
            this.mouseFiring = false;
            this.zooming = false;
            this.lastClientX = null;
            this.lastClientY = null;
            this.releasePointerLock();
            this.syncCursorStyle();
          }
          return;
        }

        if (e.repeat) return;
        this.keys.add(e.code);

        const kb = this.settings.keybinds;
        if (e.code === kb.gear) this.toggleGearQueued = true;
        if (e.code === kb.flaps) this.cycleFlapsQueued = true;
        if (e.code === kb.camera) this.cycleCameraQueued = true;
        if (e.code === kb.reload) this.reloadQueued = true;
        if (e.code === kb.weaponToggle) this.weaponToggleQueued = true;
        if (e.code === 'Escape') this.pauseQueued = true;
      },
      { capture: true },
    );

    window.addEventListener(
      'keyup',
      (e) => {
        if ((e.code === 'AltLeft' || e.code === 'AltRight') && this.altCursorMode) {
          e.preventDefault();
          this.altCursorMode = false;
          this.lastClientX = null;
          this.lastClientY = null;
          this.syncCursorStyle();
          if (this.isFlightActive && !this.isTouchDevice()) {
            this.requestPointerLockSafe();
          }
        }
        this.keys.delete(e.code);
      },
      { capture: true },
    );

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouseFiring = false;
      this.zooming = false;
      this.altCursorMode = false;
      this.lastClientX = null;
      this.lastClientY = null;
      this.syncCursorStyle();
    });

    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      this.lastClientX = null;
      this.lastClientY = null;
      this.syncCursorStyle();
    });

    this.canvas.addEventListener('mousedown', (e) => {
      notifyGesture();
      if (!this.isFlightActive || this.isTouchDevice() || this.altCursorMode || e.altKey) return;
      if (e.button === 0) {
        this.mouseFiring = true;
        if (!this.pointerLocked) {
          this.requestPointerLockSafe();
        }
      } else if (e.button === 2) {
        this.zooming = true;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseFiring = false;
      if (e.button === 2) this.zooming = false;
    });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('mousemove', (e) => {
      if (!this.isFlightActive || this.isTouchDevice()) return;

      // While Alt is held, NEVER move the aim circle or free-look camera!
      if (this.altCursorMode || e.altKey) {
        this.lastClientX = e.clientX;
        this.lastClientY = e.clientY;
        return;
      }

      const rect = this.canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        this.cursorNdcX = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -0.96, 0.96);
        this.cursorNdcY = clamp(-(((e.clientY - rect.top) / rect.height) * 2 - 1), -0.92, 0.92);
        this.hasCursorPos = true;
      }

      let dx = 0;
      let dy = 0;
      if (this.pointerLocked) {
        dx = clamp(e.movementX || 0, -120, 120);
        dy = clamp(e.movementY || 0, -120, 120);
      } else {
        if (this.lastClientX !== null && this.lastClientY !== null) {
          dx = clamp(e.clientX - this.lastClientX, -120, 120);
          dy = clamp(e.clientY - this.lastClientY, -120, 120);
        }
        this.lastClientX = e.clientX;
        this.lastClientY = e.clientY;
      }

      if (this.keys.has(this.settings.keybinds.freeLook)) {
        this.freeLookDeltaX += dx;
        this.freeLookDeltaY += dy;
      } else {
        this.aimDeltaX += dx;
        this.aimDeltaY += dy;
      }
    });

    // Crisp ~10% mouse wheel throttle control (0% -> 100% -> WEP), plus wheel brake past 0% on ground
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        notifyGesture();
        if (!this.isFlightActive) return;
        e.preventDefault();
        const dir = e.deltaY < 0 ? 1 : -1;
        if (dir < 0) {
          if (this.throttle > 0.001) {
            const nextPct = Math.round(this.throttle * 10) * 10 - 10;
            this.throttle = clamp(nextPct / 100, 0, 1.1);
          } else if (this.lastOnGround) {
            this.wheelBrake = 1;
          }
        } else {
          if (this.wheelBrake > 0) {
            this.wheelBrake = 0;
          } else {
            const nextPct = Math.round(this.throttle * 10) * 10 + 10;
            this.throttle = clamp(nextPct / 100, 0, 1.1);
          }
        }
      },
      { passive: false },
    );
  }

  public sample(dt: number, isOnGround = false): InputActions {
    const kb = this.settings.keybinds;
    this.lastOnGround = isOnGround;
    if (!isOnGround) {
      this.wheelBrake = 0;
    }

    if (this.keys.has(kb.throttleUp)) {
      this.wheelBrake = 0;
      this.throttle = clamp(this.throttle + 0.55 * dt, 0, 1.1);
    }
    let holdBrake = 0;
    if (this.keys.has(kb.throttleDown)) {
      this.throttle = clamp(this.throttle - 0.55 * dt, 0, 1.1);
      if (isOnGround && this.throttle <= 0.001) {
        holdBrake = 1;
      }
    }

    const rollKey = (this.keys.has(kb.rollRight) ? 1 : 0) - (this.keys.has(kb.rollLeft) ? 1 : 0);
    const pitchKey = (this.keys.has(kb.pitchUp) ? 1 : 0) - (this.keys.has(kb.pitchDown) ? 1 : 0);
    const yawKey = (this.keys.has(kb.yawRight) ? 1 : 0) - (this.keys.has(kb.yawLeft) ? 1 : 0);

    const zoomMul = this.zooming ? 0.55 : 1.0;
    const sens = 0.0024 * this.settings.mouseSensitivity * zoomMul;
    const freeSens = 0.0036 * this.settings.mouseSensitivity;
    const ySign = this.settings.invertMouseY ? 1 : -1;

    const actions: InputActions = {
      roll: clamp(rollKey + this.touchRoll, -1, 1),
      pitch: pitchKey,
      yaw: yawKey,
      throttle: this.throttle,
      firing: (this.mouseFiring || this.touchFiring || this.keys.has('Space')) && !this.altCursorMode,
      zooming: this.zooming && !this.altCursorMode,
      freeLook: this.keys.has(kb.freeLook) || this.touchLookMode,
      freeLookYawDelta: this.freeLookDeltaX * freeSens,
      freeLookPitchDelta: this.freeLookDeltaY * freeSens * (this.settings.invertMouseY ? -1 : 1),
      aimYawDelta: this.aimDeltaX * sens,
      aimPitchDelta: this.aimDeltaY * sens * ySign,
      usingCursorScreenAim: false,
      cursorNdcX: this.cursorNdcX,
      cursorNdcY: this.cursorNdcY,
      hasCursorPos: this.hasCursorPos,
      altCursorMode: this.altCursorMode,
      brake: resolveGroundBrake({
        keyBrake: this.keys.has(kb.brake),
        onGround: isOnGround,
        holdBrake,
        wheelBrake: this.wheelBrake,
        touchBrake: this.touchBrake,
        throttle: this.throttle,
      }),
      toggleGearPressed: this.toggleGearQueued,
      cycleFlapsPressed: this.cycleFlapsQueued,
      cycleCameraPressed: this.cycleCameraQueued,
      reloadPressed: this.reloadQueued,
      respawnPressed: this.respawnQueued,
      respawnHeld: this.keys.has(kb.respawn) || this.touchBailout,
      pausePressed: this.pauseQueued,
      weaponTogglePressed: this.weaponToggleQueued,
    };

    this.aimDeltaX = 0;
    this.aimDeltaY = 0;
    this.freeLookDeltaX = 0;
    this.freeLookDeltaY = 0;
    this.toggleGearQueued = false;
    this.cycleFlapsQueued = false;
    this.cycleCameraQueued = false;
    this.reloadQueued = false;
    this.respawnQueued = false;
    this.pauseQueued = false;
    this.weaponToggleQueued = false;

    return actions;
  }
}
