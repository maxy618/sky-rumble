import { describe, expect, it } from 'vitest';
import {
  THROTTLE_STOP_HIGH,
  THROTTLE_STOP_LOW,
  mapThrottleToTouchRatio,
  mapTouchRatioToThrottle,
} from '../ui/mobileControls';

describe('Mobile Throttle WEP Detent Stop', () => {
  it('holds cleanly at 100% inside the mechanical stop band before entering WEP', () => {
    expect(mapTouchRatioToThrottle(0)).toBeCloseTo(0, 4);
    expect(mapTouchRatioToThrottle(THROTTLE_STOP_LOW * 0.5)).toBeCloseTo(0.5, 4);

    // Anywhere inside the stop notch [0.76..0.88) stays strictly at 100% (1.0), NOT 109% WEP!
    expect(mapTouchRatioToThrottle(THROTTLE_STOP_LOW)).toBeCloseTo(1.0, 4);
    expect(mapTouchRatioToThrottle((THROTTLE_STOP_LOW + THROTTLE_STOP_HIGH) * 0.5)).toBeCloseTo(1.0, 4);
    expect(mapTouchRatioToThrottle(THROTTLE_STOP_HIGH - 0.002)).toBeCloseTo(1.0, 4);

    // Deliberately pulling into the upper zone now stays at 100% (1.0):
    // WEP lives on the separate flame button, never on the slider.
    expect(mapTouchRatioToThrottle(THROTTLE_STOP_HIGH)).toBeCloseTo(1.0, 4);
    expect(mapTouchRatioToThrottle(1.0)).toBeCloseTo(1.0, 4);

    // Inverse mapping round-trips smoothly
    expect(mapThrottleToTouchRatio(0.5)).toBeCloseTo(THROTTLE_STOP_LOW * 0.5, 4);
    expect(mapThrottleToTouchRatio(1.0)).toBeCloseTo(THROTTLE_STOP_LOW, 4);
    expect(mapThrottleToTouchRatio(1.1)).toBeCloseTo(1.0, 4);
  });
});
