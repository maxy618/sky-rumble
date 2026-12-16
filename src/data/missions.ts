import { TimeOfDay, WeatherMode } from '../input/settings';

export type MissionMode = 'air_skirmish' | 'ground_strike' | 'free_flight';

export interface MissionSpec {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly mode: MissionMode;
  readonly winScore: number;
  readonly playerAirfieldId: string;
  readonly friendlyFlightCount: number;
  readonly enemyFlightCount: number;
  readonly defaultTimeOfDay: TimeOfDay;
  readonly defaultWeather: WeatherMode;
}

export const DEFAULT_MISSION_ID = 'air_skirmish_20';

export const MISSIONS: Record<string, MissionSpec> = {
  [DEFAULT_MISSION_ID]: {
    id: DEFAULT_MISSION_ID,
    name: 'Grand Theatre Air War',
    description:
      '10v10 air war across the 28.8 km theatre: aircraft kills score 100, enemy base kills 500. First to 2000 wins.',
    mode: 'air_skirmish',
    winScore: 20,
    playerAirfieldId: 'allied_main',
    friendlyFlightCount: 9,
    enemyFlightCount: 10,
    defaultTimeOfDay: 'day',
    defaultWeather: 'clear',
  },
  dusk_strike_20: {
    id: 'dusk_strike_20',
    name: 'Sunset Skyline Raid',
    description: 'Golden-hour sortie out of the Allied South Airfield across the strait and the front line.',
    mode: 'air_skirmish',
    winScore: 20,
    playerAirfieldId: 'allied_main',
    friendlyFlightCount: 9,
    enemyFlightCount: 10,
    defaultTimeOfDay: 'sunset',
    defaultWeather: 'cloudy',
  },
};

export function getMissionSpec(id: string): MissionSpec | undefined {
  return MISSIONS[id];
}

export function listMissions(): MissionSpec[] {
  return Object.values(MISSIONS);
}
