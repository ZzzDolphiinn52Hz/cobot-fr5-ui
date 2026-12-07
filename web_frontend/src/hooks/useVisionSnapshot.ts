import { useEffect, useState } from 'react';
import type { VisionSnapshot, VisionSource } from '../types/vision';

const isVector = (v: unknown, n: number) => Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x));

/** Simulated snapshots must be schema 0.5 from the simulated source; anything else is rejected, never coerced. */
export function isSimulatedSnapshot(data: unknown): data is VisionSnapshot {
  const s = data as VisionSnapshot | null;
  return Boolean(s && s.schema_version === '0.5' && s.source === 'simulated' && Array.isArray(s.objects)
    && s.objects.every((o) => typeof o.object_id === 'string'
      && (o.base_position_m == null || isVector(o.base_position_m, 3))
      && (o.dimensions_m == null || isVector(o.dimensions_m, 3))
      && (o.orientation_xyzw == null || isVector(o.orientation_xyzw, 4))));
}

/** Polls the selected vision source. The real source URL is unchanged (schema 0.3 path untouched). */
export function useVisionSnapshot(source: VisionSource, enabled = true, intervalMs = 500) {
  const [snapshot, setSnapshot] = useState<VisionSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setSnapshot(null); setError(null);
    if (!enabled) return undefined;
    let active = true;
    const url = source === 'simulated' ? '/api/v1/vision/objects?source=simulated' : '/api/v1/vision/objects';
    const poll = async () => {
      try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Vision API ${response.status}`);
        const data = await response.json();
        if (source === 'simulated' && !isSimulatedSnapshot(data)) throw new Error('Unexpected simulated vision schema');
        if (active) { setSnapshot(data as VisionSnapshot); setError(null); }
      } catch (err) {
        if (active) { setSnapshot(null); setError(err instanceof Error ? err.message : 'Vision unavailable'); }
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), intervalMs);
    return () => { active = false; window.clearInterval(timer); };
  }, [source, enabled, intervalMs]);
  return { snapshot, error };
}
