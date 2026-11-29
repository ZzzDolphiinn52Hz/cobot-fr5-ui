import { describe, expect, it } from 'vitest';
import { TrailTracker } from '../digital_twin/TCPTrail';

describe('TrailTracker TCP trail buffer', () => {
  it('appends SDK TCP points in meters with minimum spacing', () => {
    const tracker = new TrailTracker(100, 0.25, 0.0015);
    expect(tracker.pushPoint([0.1, 0.2, 0.3], 'T0|W0', true)).toBe(true);
    expect(tracker.length).toBe(0); // first point starts anchor without segment

    // Too small movement (< 1.5 mm) -> no new segment
    expect(tracker.pushPoint([0.1005, 0.2, 0.3], 'T0|W0', true)).toBe(true);
    expect(tracker.length).toBe(0);

    // Valid movement (> 1.5 mm) -> creates segment
    expect(tracker.pushPoint([0.12, 0.2, 0.3], 'T0|W0', true)).toBe(true);
    expect(tracker.length).toBe(1);
  });

  it('breaks stroke on tool/wobj change or jump > 0.25m and clears on reset', () => {
    const tracker = new TrailTracker(100, 0.25, 0.0015);
    tracker.pushPoint([0, 0, 0], 'T0|W0', true);
    tracker.pushPoint([0.05, 0, 0], 'T0|W0', true);
    expect(tracker.length).toBe(1);

    // Tool change clears and breaks stroke cleanly
    tracker.pushPoint([0.06, 0, 0], 'T1|W0', true);
    expect(tracker.length).toBe(0);

    // Jump > 0.25 m breaks without adding jump segment
    tracker.pushPoint([0.5, 0, 0], 'T1|W0', true);
    expect(tracker.length).toBe(0);

    tracker.clear();
    expect(tracker.length).toBe(0);
  });

  it('respects bounded capacity', () => {
    const tracker = new TrailTracker(10, 0.25, 0.0015);
    for (let i = 0; i < 25; i++) {
      tracker.pushPoint([i * 0.01, 0, 0], 'T0|W0', true);
    }
    expect(tracker.length).toBe(10);
  });
});
