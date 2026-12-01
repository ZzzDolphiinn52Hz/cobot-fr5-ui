/**
 * Bounded visual-only joint interpolator driven by monotonic host time using a
 * short playout delay buffer and monotone-clamped cubic Hermite (PCHIP) spline.
 *
 * Properties:
 * - Absorbs telemetry / WebSocket / CNDE arrival jitter (100-150 ms buffer)
 *   without teleporting forward on early packets or freezing on slightly late ones.
 * - C1-continuous velocity across frames with strict monotonicity (zero overshoot).
 * - Never extrapolates beyond the latest received sample.
 * - Resets on disconnect / stale telemetry and snaps immediately on true large
 *   discontinuities (> maxJumpDeg).
 */

interface JointSample {
  t: number;
  q: number[];
}

const MAX_BUFFER_SAMPLES = 16;

function pchipTangent(
  qPrev: number,
  qCurr: number,
  qNext: number,
  hPrev: number,
  hNext: number,
): number {
  if (hPrev <= 1e-6 || hNext <= 1e-6) return 0;
  const dPrev = (qCurr - qPrev) / hPrev;
  const dNext = (qNext - qCurr) / hNext;
  if (dPrev * dNext <= 0) {
    return 0;
  }
  const w1 = 2 * hNext + hPrev;
  const w2 = hNext + 2 * hPrev;
  return (w1 + w2) / (w1 / dPrev + w2 / dNext);
}

export class JointInterpolator {
  readonly maxJumpDeg: number;
  readonly maxIntervalSec: number;
  readonly minIntervalSec: number;
  readonly playoutDelaySec: number;

  private samples: JointSample[] = [];
  discontinuityCount = 0;

  constructor(
    maxJumpDeg = 45.0,
    maxIntervalSec = 0.5,
    minIntervalSec = 0.02,
    playoutDelaySec = 0.11,
  ) {
    this.maxJumpDeg = maxJumpDeg;
    this.maxIntervalSec = maxIntervalSec;
    this.minIntervalSec = minIntervalSec;
    this.playoutDelaySec = Math.max(0.02, Math.min(0.25, playoutDelaySec));
  }

  reset(): void {
    this.samples = [];
  }

  pushSample(
    jointsDeg: readonly number[] | null | undefined,
    sampleTimeSec: number,
    connected: boolean,
    stale: boolean,
  ): boolean {
    if (
      !connected ||
      stale ||
      !jointsDeg ||
      jointsDeg.length !== 6 ||
      !jointsDeg.every(Number.isFinite) ||
      !Number.isFinite(sampleTimeSec)
    ) {
      this.reset();
      return false;
    }

    const q = jointsDeg.slice(0, 6);
    const n = this.samples.length;
    if (n === 0) {
      this.samples = [{ t: sampleTimeSec, q }];
      return true;
    }

    const last = this.samples[n - 1];
    const dt = sampleTimeSec - last.t;
    let maxDelta = 0;
    for (let i = 0; i < 6; i += 1) {
      maxDelta = Math.max(maxDelta, Math.abs(q[i] - last.q[i]));
    }

    // Genuine large discontinuity: snap immediately.
    if (maxDelta > this.maxJumpDeg) {
      this.discontinuityCount += 1;
      this.samples = [{ t: sampleTimeSec, q }];
      return true;
    }

    // Non-increasing timestamp: update latest sample in place.
    if (dt <= 1e-6) {
      last.q = q;
      return true;
    }

    // After an idle gap (> maxIntervalSec) with bounded motion, re-anchor the
    // previous stationary pose just before the new sample so motion starts
    // smoothly over one playout window instead of jumping on the first frame.
    if (dt > this.maxIntervalSec) {
      const anchorSpan = Math.min(this.playoutDelaySec, 0.12);
      this.samples = [
        { t: sampleTimeSec - anchorSpan, q: last.q.slice() },
        { t: sampleTimeSec, q },
      ];
      return true;
    }

    this.samples.push({ t: sampleTimeSec, q });

    // Trim history well behind the playout horizon while keeping context for PCHIP tangents.
    const keepAfter = sampleTimeSec - Math.max(0.8, this.playoutDelaySec * 4);
    while (this.samples.length > MAX_BUFFER_SAMPLES || (this.samples.length > 4 && this.samples[1].t < keepAfter)) {
      this.samples.shift();
    }
    return true;
  }

  sample(nowSec: number, enabled = true): number[] | null {
    const n = this.samples.length;
    if (n === 0) {
      return null;
    }
    const latest = this.samples[n - 1];
    if (!enabled || n === 1) {
      return latest.q.slice();
    }

    const renderT = nowSec - this.playoutDelaySec;
    if (renderT <= this.samples[0].t) {
      return this.samples[0].q.slice();
    }
    if (renderT >= latest.t) {
      return latest.q.slice();
    }

    // Locate bracketing segment [idx, idx + 1] containing renderT.
    let idx = n - 2;
    for (let i = n - 2; i >= 0; i -= 1) {
      if (this.samples[i].t <= renderT) {
        idx = i;
        break;
      }
    }

    const p0 = this.samples[idx];
    const p1 = this.samples[idx + 1];
    const h = p1.t - p0.t;
    if (h <= 1e-6) {
      return p1.q.slice();
    }

    const s = Math.min(1.0, Math.max(0.0, (renderT - p0.t) / h));
    const s2 = s * s;
    const s3 = s2 * s;
    const h00 = 2 * s3 - 3 * s2 + 1;
    const h10 = s3 - 2 * s2 + s;
    const h01 = -2 * s3 + 3 * s2;
    const h11 = s3 - s2;

    const pPrev = idx > 0 ? this.samples[idx - 1] : null;
    const pNext = idx + 2 < n ? this.samples[idx + 2] : null;
    const hPrev = pPrev ? p0.t - pPrev.t : 0;
    const hNext = pNext ? pNext.t - p1.t : 0;

    const out = new Array<number>(6);
    for (let j = 0; j < 6; j += 1) {
      const q0 = p0.q[j];
      const q1 = p1.q[j];
      const d = (q1 - q0) / h;
      const m0 = pPrev ? pchipTangent(pPrev.q[j], q0, q1, hPrev, h) : d;
      const m1 = pNext ? pchipTangent(q0, q1, pNext.q[j], h, hNext) : d;
      const raw = h00 * q0 + h10 * h * m0 + h01 * q1 + h11 * h * m1;
      const lo = Math.min(q0, q1);
      const hi = Math.max(q0, q1);
      out[j] = Math.min(hi, Math.max(lo, raw));
    }
    return out;
  }
}
