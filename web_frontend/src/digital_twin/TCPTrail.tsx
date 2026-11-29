import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useRobotStore } from '../stores/robotStore';
import { useUiStore } from '../stores/uiStore';

interface Segment {
  p0: [number, number, number];
  p1: [number, number, number];
}

/**
 * Bounded SDK TCP path buffer that never bridges across disconnects,
 * stale telemetry, tool/workobject changes, resets, or spatial jumps.
 */
export class TrailTracker {
  maxSegments: number;
  readonly maxStepM: number;
  readonly minStepM: number;

  private segments: Segment[] = [];
  private lastPt: [number, number, number] | null = null;
  private lastContext: string | null = null;

  constructor(maxSegments = 300, maxStepM = 0.25, minStepM = 0.0015) {
    this.maxSegments = Math.max(1, maxSegments);
    this.maxStepM = maxStepM;
    this.minStepM = minStepM;
  }

  setMaxSegments(n: number): void {
    this.maxSegments = Math.max(1, n);
    if (this.segments.length > this.maxSegments) {
      this.segments = this.segments.slice(this.segments.length - this.maxSegments);
    }
  }

  breakStroke(): void {
    this.lastPt = null;
  }

  clear(): void {
    this.segments = [];
    this.lastPt = null;
    this.lastContext = null;
  }

  pushPoint(pointM: readonly number[] | null, context: string, valid: boolean): boolean {
    if (!valid || !pointM || pointM.length < 3 || !pointM.slice(0, 3).every(Number.isFinite)) {
      this.breakStroke();
      return false;
    }

    if (this.lastContext !== null && this.lastContext !== context) {
      if (this.lastContext.split('|')[0] !== context.split('|')[0]) {
        this.segments = [];
      }
      this.breakStroke();
    }
    this.lastContext = context;

    const pt: [number, number, number] = [pointM[0], pointM[1], pointM[2]];
    if (this.lastPt !== null) {
      const dx = pt[0] - this.lastPt[0];
      const dy = pt[1] - this.lastPt[1];
      const dz = pt[2] - this.lastPt[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist > this.maxStepM) {
        this.breakStroke();
      } else if (dist < this.minStepM) {
        return true;
      } else {
        this.segments.push({ p0: this.lastPt, p1: pt });
        if (this.segments.length > this.maxSegments) {
          this.segments.shift();
        }
      }
    }
    this.lastPt = pt;
    return true;
  }

  get length(): number {
    return this.segments.length;
  }

  fillBuffers(posArray: Float32Array, colorArray: Float32Array): number {
    const n = this.segments.length;
    if (n === 0) return 0;
    // Older segments blend softly toward the light background; newest tip is crisp cyan-blue.
    const oldRgb = [0.78, 0.85, 0.91];
    const newRgb = [0.01, 0.52, 0.78];

    for (let i = 0; i < n; i += 1) {
      const seg = this.segments[i];
      const t0 = i / Math.max(1, n);
      const t1 = (i + 1) / Math.max(1, n);

      const base = i * 6;
      posArray[base] = seg.p0[0];
      posArray[base + 1] = seg.p0[1];
      posArray[base + 2] = seg.p0[2];
      posArray[base + 3] = seg.p1[0];
      posArray[base + 4] = seg.p1[1];
      posArray[base + 5] = seg.p1[2];

      colorArray[base] = oldRgb[0] + (newRgb[0] - oldRgb[0]) * t0;
      colorArray[base + 1] = oldRgb[1] + (newRgb[1] - oldRgb[1]) * t0;
      colorArray[base + 2] = oldRgb[2] + (newRgb[2] - oldRgb[2]) * t0;
      colorArray[base + 3] = oldRgb[0] + (newRgb[0] - oldRgb[0]) * t1;
      colorArray[base + 4] = oldRgb[1] + (newRgb[1] - oldRgb[1]) * t1;
      colorArray[base + 5] = oldRgb[2] + (newRgb[2] - oldRgb[2]) * t1;
    }
    return n * 2;
  }
}

const MAX_ALLOC_SEGMENTS = 600;

export function TCPTrail() {
  const showTrail = useUiStore((s) => s.showTrail);
  const trailMaxPoints = useUiStore((s) => s.trailMaxPoints);
  const clearNonce = useUiStore((s) => s.trailClearNonce);

  const trackerRef = useRef(new TrailTracker(trailMaxPoints));
  const lastSampleKeyRef = useRef<string | null>(null);
  const lineRef = useRef<THREE.LineSegments | null>(null);

  const { geometry, posBuffer, colorBuffer } = useMemo(() => {
    const geom = new THREE.BufferGeometry();
    const pos = new Float32Array(MAX_ALLOC_SEGMENTS * 2 * 3);
    const col = new Float32Array(MAX_ALLOC_SEGMENTS * 2 * 3);
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geom.setDrawRange(0, 0);
    return { geometry: geom, posBuffer: pos, colorBuffer: col };
  }, []);

  const material = useMemo(
    () => new THREE.LineBasicMaterial({ vertexColors: true }),
    [],
  );

  useEffect(() => {
    trackerRef.current.setMaxSegments(trailMaxPoints);
  }, [trailMaxPoints]);

  useEffect(() => {
    trackerRef.current.clear();
    geometry.setDrawRange(0, 0);
  }, [clearNonce, geometry]);

  useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  useFrame(() => {
    const status = useRobotStore.getState().status;
    const tracker = trackerRef.current;

    if (!status.connected || status.stale) {
      tracker.breakStroke();
      if (lineRef.current) {
        lineRef.current.visible = showTrail && tracker.length > 0;
      }
      return;
    }

    const key = `${status.sequence}:${status.host_received_at_utc}`;
    if (key !== lastSampleKeyRef.current) {
      lastSampleKeyRef.current = key;
      const validTcp =
        Array.isArray(status.tcp_mm_deg) &&
        status.tcp_mm_deg.length >= 3 &&
        (status.workobject_id === null || status.workobject_id === 0);

      if (validTcp && status.tcp_mm_deg) {
        const ptM = [
          status.tcp_mm_deg[0] * 0.001,
          status.tcp_mm_deg[1] * 0.001,
          status.tcp_mm_deg[2] * 0.001,
        ];
        const ctx = `${status.driver}|${status.tool_id ?? 'null'}|${status.workobject_id ?? 'null'}`;
        tracker.pushPoint(ptM, ctx, true);
        const vertCount = tracker.fillBuffers(posBuffer, colorBuffer);
        geometry.attributes.position.needsUpdate = true;
        geometry.attributes.color.needsUpdate = true;
        geometry.setDrawRange(0, vertCount);
        geometry.computeBoundingSphere();
      } else {
        tracker.breakStroke();
      }
    }

    if (lineRef.current) {
      lineRef.current.visible = showTrail && tracker.length > 0;
    }
  });

  return <lineSegments ref={lineRef} geometry={geometry} material={material} frustumCulled={false} />;
}
