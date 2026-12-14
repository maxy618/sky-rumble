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
    name: 'Metropolis Air Skirmish',
    description: '10v10 air superiority battle over the Metropolis, Harbor and Three Bridges to 20 points.',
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
    description: 'Golden-hour forward sortie out of Allied West Strip across the Bay Bridge.',
    mode: 'air_skirmish',
    winScore: 20,
    playerAirfieldId: 'allied_west',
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
