import { describe, expect, it } from 'vitest';
import { evaluateAtmosphereAtHour } from '../render/skyAtmosphere';
import { WEATHER_PRESETS, computeTurbulenceVector } from '../render/weather';

describe('24h Day/Night Cycle & Dynamic Weather', () => {
  it('wraps atmosphere seamlessly across midnight (0h == 24h) with high nightFactor at night and 0 at noon', () => {
    const t0 = evaluateAtmosphereAtHour(0.0);
    const t24 = evaluateAtmosphereAtHour(24.0);
    const noon = evaluateAtmosphereAtHour(12.5);
    const dawn = evaluateAtmosphereAtHour(6.0);
    const sunset = evaluateAtmosphereAtHour(18.5);

    expect(Math.abs(t0.nightFactor - t24.nightFactor)).toBeLessThan(1e-4);
    expect(t0.sunDir.distanceTo(t24.sunDir)).toBeLessThan(1e-4);
    expect(t0.nightFactor).toBeGreaterThan(0.9);
    expect(noon.nightFactor).toBe(0);
    expect(noon.sunDir.y).toBeGreaterThan(0.7);
    expect(dawn.godRayStrength).toBeGreaterThan(0.2);
    expect(sunset.godRayStrength).toBeGreaterThan(0.2);
  });

  it('keeps clear daytime visibility long and night detail dim but visible', () => {
    const clearNoon = evaluateAtmosphereAtHour(12.8);
    const clearNight = evaluateAtmosphereAtHour(23.0);

    expect(clearNoon.fogDensity).toBeLessThanOrEqual(0.00008);
    expect(clearNight.fogDensity).toBeLessThanOrEqual(0.00023);
    expect(clearNight.nightFactor).toBeGreaterThan(0.9);
    expect(clearNight.sunIntensity).toBeGreaterThanOrEqual(0.5);
    expect(clearNight.hemiIntensity).toBeGreaterThanOrEqual(0.22);
  });

  it('produces zero turbulence on clear weather and bounded gust vectors during storms', () => {
    expect(WEATHER_PRESETS.clear.rainIntensity).toBe(0);
    expect(WEATHER_PRESETS.storm.rainIntensity).toBeGreaterThan(0.8);

    const calm = computeTurbulenceVector(12.3, WEATHER_PRESETS.clear.turbulence);
    expect(calm).toEqual({ x: 0, y: 0, z: 0 });

    const gust = computeTurbulenceVector(12.3, WEATHER_PRESETS.storm.turbulence);
    expect(Number.isFinite(gust.x)).toBe(true);
    expect(Number.isFinite(gust.y)).toBe(true);
    expect(Number.isFinite(gust.z)).toBe(true);
    expect(Math.hypot(gust.x, gust.y, gust.z)).toBeGreaterThan(0);
    expect(Math.hypot(gust.x, gust.y, gust.z)).toBeLessThan(12);
  });
});
