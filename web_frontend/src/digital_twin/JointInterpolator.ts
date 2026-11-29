/**
 * Bounded visual-only joint interpolator driven by monotonic host time.
 * Never extrapolates beyond the latest sample and resets/snaps on stale,
 * disconnected, invalid, or discontinuous inputs.
 */
export class JointInterpolator {
  readonly maxJumpDeg: number;
  readonly maxIntervalSec: number;
  readonly minIntervalSec: number;

  private prevQ: number[] | null = null;
  private currQ: number[] | null = null;
  private currT = 0;
  private spanT = 0;
  private active = false;
  discontinuityCount = 0;

  constructor(maxJumpDeg = 45.0, maxIntervalSec = 0.5, minIntervalSec = 0.02) {
    this.maxJumpDeg = maxJumpDeg;
    this.maxIntervalSec = maxIntervalSec;
    this.minIntervalSec = minIntervalSec;
  }

  reset(): void {
    this.prevQ = null;
    this.currQ = null;
    this.currT = 0;
    this.spanT = 0;
    this.active = false;
  }

  pushSample(
    jointsDeg: readonly number[] | null | undefined,
    sampleTimeSec: number,
    connected: boolean,
    stale: boolean,
  ): boolean {
    if (!connected || stale || !jointsDeg || jointsDeg.length !== 6 || !jointsDeg.every(Number.isFinite) || !Number.isFinite(sampleTimeSec)) {
      this.reset();
      return false;
    }

    const q = jointsDeg.slice(0, 6);
    if (!this.active || this.currQ === null) {
      this.prevQ = q.slice();
      this.currQ = q.slice();
      this.currT = sampleTimeSec;
      this.spanT = 0;
      this.active = true;
      return true;
    }

    const dt = sampleTimeSec - this.currT;
    let maxDelta = 0;
    for (let i = 0; i < 6; i += 1) {
      maxDelta = Math.max(maxDelta, Math.abs(q[i] - this.currQ[i]));
    }

    if (maxDelta > this.maxJumpDeg || dt > this.maxIntervalSec) {
      this.discontinuityCount += 1;
      this.prevQ = q.slice();
      this.currQ = q.slice();
      this.currT = sampleTimeSec;
      this.spanT = 0;
      return true;
    }

    if (dt <= 0) {
      this.currQ = q.slice();
      return true;
    }

    this.prevQ = this.currQ.slice();
    this.currQ = q.slice();
    this.currT = sampleTimeSec;
    this.spanT = Math.min(Math.max(dt, this.minIntervalSec), this.maxIntervalSec);
    return true;
  }

  sample(nowSec: number, enabled = true): number[] | null {
    if (!this.active || this.currQ === null || this.prevQ === null) {
      return null;
    }
    if (!enabled || this.spanT <= 1e-6) {
      return this.currQ.slice();
    }
    const alpha = Math.min(1.0, Math.max(0.0, (nowSec - this.currT) / this.spanT));
    const out = new Array<number>(6);
    for (let i = 0; i < 6; i += 1) {
      out[i] = this.prevQ[i] + alpha * (this.currQ[i] - this.prevQ[i]);
    }
    return out;
  }
}
