export type TimeOfDay = 'cycle' | 'dawn' | 'day' | 'sunset' | 'night';
export type WeatherMode = 'auto' | 'clear' | 'cloudy' | 'rain' | 'storm';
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
  reload: string;
  respawn: string;
  weaponToggle: string;
}

export interface GameSettings {
  timeOfDay: TimeOfDay;
  customHour: number;
  weather: WeatherMode;
  quality: QualityPreset;
  showFps: boolean;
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
  reload: 'KeyR',
  respawn: 'KeyJ',
  weaponToggle: 'KeyX',
};

export const KEYBIND_LABELS_RU: Record<keyof Keybinds, string> = {
  pitchUp: 'Pitch Up (Pull)',
  pitchDown: 'Pitch Down (Push)',
  rollLeft: 'Roll Left',
  rollRight: 'Roll Right',
  yawLeft: 'Yaw Left',
  yawRight: 'Yaw Right',
  throttleUp: 'Throttle + / WEP',
  throttleDown: 'Throttle −',
  gear: 'Landing Gear',
  flaps: 'Flaps',
  brake: 'Wheel Brakes',
  freeLook: 'Free Look',
  camera: 'Camera View',
  reload: 'Reload Guns',
  respawn: 'Bailout (Hold) / Respawn',
  weaponToggle: 'Weapons: Guns / Bombs',
};

const STORAGE_KEY = 'sky_rumble_settings_v4';

function detectDefaultQuality(): QualityPreset {
  if (typeof window === 'undefined') return 'medium';
  const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  return isTouch ? 'medium' : 'high';
}

export function loadSettings(): GameSettings {
  const defaults: GameSettings = {
    timeOfDay: 'cycle',
    customHour: 10.5,
    weather: 'auto',
    quality: detectDefaultQuality(),
    showFps: true,
    sfxVolume: 0.78,
    musicVolume: 0.34,
    muted: false,
    mouseSensitivity: 1.0,
    invertMouseY: false,
    touchMode: 'auto',
    keybinds: { ...DEFAULT_KEYBINDS },
  };
  try {
    const raw =
      localStorage.getItem(STORAGE_KEY) ??
      localStorage.getItem('sky_rumble_settings_v3') ??
      localStorage.getItem('sky_rumble_settings_v2') ??
      localStorage.getItem('sky_rumble_settings_v1');
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Omit<Partial<GameSettings>, 'timeOfDay'> & { timeOfDay?: string };
    let tod: TimeOfDay = defaults.timeOfDay;
    if (parsed.timeOfDay === 'dusk') tod = 'night';
    else if (
      parsed.timeOfDay === 'cycle' ||
      parsed.timeOfDay === 'dawn' ||
      parsed.timeOfDay === 'day' ||
      parsed.timeOfDay === 'sunset' ||
      parsed.timeOfDay === 'night'
    ) {
      tod = parsed.timeOfDay;
    }

    const mergedKeybinds: Keybinds = {
      ...DEFAULT_KEYBINDS,
      ...(parsed.keybinds ?? {}),
    };
    if (mergedKeybinds.respawn === mergedKeybinds.reload && mergedKeybinds.respawn === 'KeyR') {
      mergedKeybinds.respawn = 'KeyJ';
    }

    const validQuality: QualityPreset =
      parsed.quality === 'low' || parsed.quality === 'medium' || parsed.quality === 'high'
        ? parsed.quality
        : defaults.quality;

    return {
      ...defaults,
      ...parsed,
      quality: validQuality,
      timeOfDay: tod,
      keybinds: mergedKeybinds,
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
