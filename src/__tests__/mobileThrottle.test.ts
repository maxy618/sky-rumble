import { describe, expect, it } from 'vitest';
import {
  isTouchThrottleBrake,
  mapThrottleToTouchRatio,
  mapTouchRatioToThrottle,
} from '../ui/mobileControls';

describe('Mobile throttle with below-zero wheel-brake detent', () => {
  it('maps the slider linearly 0..1 and never exceeds 100% (WEP is the flame button)', () => {
    expect(mapTouchRatioToThrottle(0)).toBeCloseTo(0, 4);
    expect(mapTouchRatioToThrottle(0.25)).toBeCloseTo(0.25, 4);
    expect(mapTouchRatioToThrottle(0.5)).toBeCloseTo(0.5, 4);
    expect(mapTouchRatioToThrottle(0.76)).toBeCloseTo(0.76, 4);
    expect(mapTouchRatioToThrottle(0.88)).toBeCloseTo(0.88, 4);
    expect(mapTouchRatioToThrottle(1.0)).toBeCloseTo(1.0, 4);
    expect(mapTouchRatioToThrottle(1.4)).toBeCloseTo(1.0, 4);
    expect(mapTouchRatioToThrottle(-0.2)).toBeCloseTo(0, 4);
    expect(isTouchThrottleBrake(-0.2)).toBe(true);
    expect(isTouchThrottleBrake(-0.051)).toBe(true);
    expect(isTouchThrottleBrake(-0.05)).toBe(false);
    expect(isTouchThrottleBrake(0)).toBe(false);

    // Inverse mapping round-trips; WEP (1.1) parks the knob at the top.
    expect(mapThrottleToTouchRatio(0)).toBeCloseTo(0, 4);
    expect(mapThrottleToTouchRatio(0.5)).toBeCloseTo(0.5, 4);
    expect(mapThrottleToTouchRatio(1.0)).toBeCloseTo(1.0, 4);
    expect(mapThrottleToTouchRatio(1.1)).toBeCloseTo(1.0, 4);
  });
});
