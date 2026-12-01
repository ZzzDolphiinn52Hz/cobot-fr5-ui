import { describe, expect, it } from 'vitest';
import { JointInterpolator } from '../digital_twin/JointInterpolator';

describe('JointInterpolator bounded visual-only behavior', () => {
  it('interpolates within [0, 1] and clamps at target without extrapolation', () => {
    const interp = new JointInterpolator();
    expect(interp.pushSample([0, 0, 0, 0, 0, 0], 1.0, true, false)).toBe(true);
    expect(interp.pushSample([10, -10, 15, -20, 25, -30], 1.1, true, false)).toBe(true);

    const mid = interp.sample(1.15, true);
    expect(mid).not.toBeNull();
    expect(mid![0]).toBeGreaterThan(0);
    expect(mid![0]).toBeLessThan(10);

    // Way past horizon: must clamp exactly to target, never overshoot/extrapolate.
    const past = interp.sample(5.0, true);
    expect(past).toEqual([10, -10, 15, -20, 25, -30]);
  });

  it('snaps immediately on large joint discontinuity > 45 deg', () => {
    const interp = new JointInterpolator();
    interp.pushSample([0, 0, 0, 0, 0, 0], 1.0, true, false);
    interp.pushSample([120, 0, 0, 0, 0, 0], 1.05, true, false);

    expect(interp.discontinuityCount).toBe(1);
    const snapped = interp.sample(1.06, true);
    expect(snapped).toEqual([120, 0, 0, 0, 0, 0]);
  });

  it('resets and returns null on disconnect or stale telemetry', () => {
    const interp = new JointInterpolator();
    interp.pushSample([1, 2, 3, 4, 5, 6], 1.0, true, false);
    expect(interp.sample(1.0, false)).toEqual([1, 2, 3, 4, 5, 6]);

    // Stale telemetry triggers reset
    expect(interp.pushSample([1, 2, 3, 4, 5, 6], 1.1, true, true)).toBe(false);
    expect(interp.sample(1.2, true)).toBeNull();
  });

  it('produces smooth monotone motion across jittered arrivals without teleport or overshoot', () => {
    const interp = new JointInterpolator(45.0, 0.5, 0.02, 0.11);
    // Simulate jittered ~10 Hz CNDE updates (90ms, 130ms, 70ms, 110ms)
    const frames: Array<[number, number]> = [
      [1.00, 0],
      [1.09, 5],
      [1.22, 12],
      [1.29, 16],
      [1.40, 22],
      [1.50, 22], // deceleration to stop
    ];
    let nextFrame = 0;
    let prevVal = 0;
    for (let t = 1.0; t <= 1.7; t += 1 / 60) {
      while (nextFrame < frames.length && frames[nextFrame][0] <= t) {
        const [ft, angle] = frames[nextFrame];
        interp.pushSample([angle, 0, 0, 0, 0, 0], ft, true, false);
        nextFrame += 1;
      }
      const out = interp.sample(t, true);
      expect(out).not.toBeNull();
      // Strictly monotone & bounded within [0, 22] with no backward jumps or overshoot
      expect(out![0]).toBeGreaterThanOrEqual(prevVal - 1e-6);
      expect(out![0]).toBeLessThanOrEqual(22 + 1e-6);
      // No large single-frame teleport
      expect(out![0] - prevVal).toBeLessThan(2.0);
      prevVal = out![0];
    }
    expect(prevVal).toBeCloseTo(22, 5);
  });

  it('smoothly glides from stationary pose after an idle gap instead of snapping', () => {
    const interp = new JointInterpolator(45.0, 0.5, 0.02, 0.11);
    interp.pushSample([0, 0, 0, 0, 0, 0], 1.0, true, false);
    // 2 seconds later, robot begins moving with small delta
    interp.pushSample([4, 0, 0, 0, 0, 0], 3.0, true, false);
    expect(interp.discontinuityCount).toBe(0);
    const mid = interp.sample(3.055, true);
    expect(mid).not.toBeNull();
    expect(mid![0]).toBeGreaterThan(0);
    expect(mid![0]).toBeLessThan(4);
  });
});
