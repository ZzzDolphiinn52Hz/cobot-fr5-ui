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
});
