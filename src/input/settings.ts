export type TimeOfDay = 'day' | 'sunset' | 'dusk';
export type QualityPreset = 'low' | 'medium' | 'high';
export type TouchMode = 'auto' | 'on' | 'off';

export interface Keybinds {
  pitchUp: string;
  pitchDown: string;
  rollLeft: string;
  rollRight: string;
  yawLeft: string;
  yawRight: string;
  throttleUp: string;
  throttleDown: string;
  gear: string;
  flaps: string;
  brake: string;
  freeLook: string;
  camera: string;
  respawn: string;
}

export interface GameSettings {
  timeOfDay: TimeOfDay;
  quality: QualityPreset;
  sfxVolume: number;
  musicVolume: number;
  muted: boolean;
  mouseSensitivity: number;
  invertMouseY: boolean;
  touchMode: TouchMode;
  keybinds: Keybinds;
}

export const DEFAULT_KEYBINDS: Keybinds = {
  pitchUp: 'KeyS',
  pitchDown: 'KeyW',
  rollLeft: 'KeyA',
  rollRight: 'KeyD',
  yawLeft: 'KeyQ',
  yawRight: 'KeyE',
  throttleUp: 'ShiftLeft',
  throttleDown: 'ControlLeft',
  gear: 'KeyG',
  flaps: 'KeyF',
  brake: 'KeyB',
  freeLook: 'KeyC',
  camera: 'KeyV',
  respawn: 'KeyR',
};

export const KEYBIND_LABELS_RU: Record<keyof Keybinds, string> = {
  pitchUp: 'Тангаж вверх (на себя)',
  pitchDown: 'Тангаж вниз (от себя)',
  rollLeft: 'Крен влево',
  rollRight: 'Крен вправо',
  yawLeft: 'Рысканье влево',
  yawRight: 'Рысканье вправо',
  throttleUp: 'Газ + / WEP',
  throttleDown: 'Газ −',
  gear: 'Шасси',
  flaps: 'Закрылки',
  brake: 'Тормоз',
  freeLook: 'Свободный обзор',
  camera: 'Смена камеры',
  respawn: 'Возрождение на ВПП',
};

const STORAGE_KEY = 'sky_rumble_settings_v1';

function detectDefaultQuality(): QualityPreset {
  if (typeof window === 'undefined') return 'medium';
  const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  return isTouch ? 'medium' : 'high';
}

export function loadSettings(): GameSettings {
  const defaults: GameSettings = {
    timeOfDay: 'day',
    quality: detectDefaultQuality(),
    sfxVolume: 0.78,
    musicVolume: 0.34,
    muted: false,
    mouseSensitivity: 1.0,
    invertMouseY: false,
    touchMode: 'auto',
    keybinds: { ...DEFAULT_KEYBINDS },
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return {
      ...defaults,
      ...parsed,
      keybinds: {
        ...DEFAULT_KEYBINDS,
        ...(parsed.keybinds ?? {}),
      },
    };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota issues
  }
}

export function formatKeyCode(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'SHIFT';
  if (code === 'ControlLeft' || code === 'ControlRight') return 'CTRL';
  if (code === 'Space') return 'SPACE';
  return code.toUpperCase();
}
