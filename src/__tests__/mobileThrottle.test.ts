import { describe, expect, it } from 'vitest';
import {
  TOUCH_BRAKE_PULL_PX,
  mapThrottleToTouchRatio,
  mapTouchRatioToThrottle,
  mapTouchThrottleDrag,
} from '../ui/mobileControls';
import { resolveGroundBrake } from '../input/inputManager';

describe('Mobile Throttle plain progress bar', () => {
  it('maps the slider linearly 0..1 and never exceeds 100% (WEP is the flame button)', () => {
    expect(mapTouchRatioToThrottle(0)).toBeCloseTo(0, 4);
    expect(mapTouchRatioToThrottle(0.25)).toBeCloseTo(0.25, 4);
    expect(mapTouchRatioToThrottle(0.5)).toBeCloseTo(0.5, 4);
    expect(mapTouchRatioToThrottle(0.76)).toBeCloseTo(0.76, 4);
    expect(mapTouchRatioToThrottle(0.88)).toBeCloseTo(0.88, 4);
    expect(mapTouchRatioToThrottle(1.0)).toBeCloseTo(1.0, 4);
    expect(mapTouchRatioToThrottle(1.4)).toBeCloseTo(1.0, 4);
    expect(mapTouchRatioToThrottle(-0.2)).toBeCloseTo(0, 4);

    // Inverse mapping round-trips; WEP (1.1) parks the knob at the top.
    expect(mapThrottleToTouchRatio(0)).toBeCloseTo(0, 4);
    expect(mapThrottleToTouchRatio(0.5)).toBeCloseTo(0.5, 4);
    expect(mapThrottleToTouchRatio(1.0)).toBeCloseTo(1.0, 4);
    expect(mapThrottleToTouchRatio(1.1)).toBeCloseTo(1.0, 4);
  });

  it('drives throttle 0..1 inside the track and pulls wheel brake below zero', () => {
    const top = 228;
    const height = 112;
    expect(mapTouchThrottleDrag(top, top, height)).toEqual({ ratio: 1, brake: 0 });
    expect(mapTouchThrottleDrag(top + height / 2, top, height)).toEqual({ ratio: 0.5, brake: 0 });
    // 95%+ snaps to full throttle so the WEP flame button arms reliably.
    expect(mapTouchThrottleDrag(top + height * 0.03, top, height)).toEqual({ ratio: 1, brake: 0 });
    // At the bottom edge: throttle 0, brake 0.
    expect(mapTouchThrottleDrag(top + height, top, height)).toEqual({ ratio: 0, brake: 0 });
    // Pulling below zero keeps throttle at 0 and ramps brake to full over the pad.
    const halfPull = mapTouchThrottleDrag(top + height + TOUCH_BRAKE_PULL_PX / 2, top, height);
    expect(halfPull.ratio).toBe(0);
    expect(halfPull.brake).toBeCloseTo(0.5, 5);
    expect(mapTouchThrottleDrag(top + height + TOUCH_BRAKE_PULL_PX, top, height)).toEqual({
      ratio: 0,
      brake: 1,
    });
    expect(mapTouchThrottleDrag(top + height + 200, top, height)).toEqual({ ratio: 0, brake: 1 });
  });

  it('brakes on the ground at zero throttle, releases with gas, and never brakes in the air', () => {
    const base = { keyBrake: false, onGround: true, holdBrake: 0, wheelBrake: 0, touchBrake: 0 };
    // Idle on the ground = automatic wheel brake (works even at throttle 0).
    expect(resolveGroundBrake({ ...base, throttle: 0 })).toBe(1);
    // Giving gas releases the automatic brake.
    expect(resolveGroundBrake({ ...base, throttle: 0.15 })).toBe(0);
    // Touch brake pad / below-zero pull works even while throttle is 0.
    expect(resolveGroundBrake({ ...base, throttle: 0, touchBrake: 0.6 })).toBe(1);
    expect(resolveGroundBrake({ ...base, throttle: 0, touchBrake: 0, wheelBrake: 1 })).toBe(1);
    // Wheel brake still works when gas is applied (key/scroll below zero).
    expect(resolveGroundBrake({ ...base, throttle: 0.4, wheelBrake: 1 })).toBe(1);
    // Airborne: no wheel brake anchor.
    expect(resolveGroundBrake({ ...base, onGround: false, throttle: 0, touchBrake: 1 })).toBe(0);
  });
});
