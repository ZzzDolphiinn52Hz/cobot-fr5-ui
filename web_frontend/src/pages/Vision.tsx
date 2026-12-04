import React, { useEffect, useState } from 'react';
import { Camera, CircleAlert, RefreshCw } from 'lucide-react';
import type { VisionSnapshot } from '../types/vision';

export const Vision: React.FC = () => {
  const [snapshot, setSnapshot] = useState<VisionSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const response = await fetch('/api/v1/vision/objects');
        if (!response.ok) throw new Error(`Vision API ${response.status}`);
        const data = (await response.json()) as VisionSnapshot;
        if (active) { setSnapshot(data); setError(null); }
      } catch (err) { if (active) setError(err instanceof Error ? err.message : 'Vision unavailable'); }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 500);
    return () => { active = false; window.clearInterval(timer); };
  }, []);
  return <div className="space-y-4 p-1">
    <div className="ks-panel flex items-center justify-between p-4">
      <div className="flex items-center gap-3"><Camera className="h-5 w-5 text-[#00C9B7]" /><div><h2 className="font-brand text-lg font-bold">Vision Objects</h2><p className="text-xs text-[#A5BACB]">{snapshot?.simulation ? 'Offline mock vision · Simulation only' : 'Jetson vision · camera coordinates'}</p></div></div>
      <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${snapshot && !snapshot.stale ? 'border-[#00C9B7]/50 text-[#5EEAD4]' : 'border-amber-400/50 text-amber-200'}`}>{snapshot && !snapshot.stale ? 'Fresh' : 'Stale / unavailable'}</span>
    </div>
    {error && <div className="ks-panel flex gap-2 p-4 text-sm text-red-200"><CircleAlert className="h-4 w-4" />{error}</div>}
    <div className="ks-panel grid gap-3 p-4 text-xs text-[#CBD5E1] sm:grid-cols-3"><div>Frame<br /><b className="text-[#F1F5F9]">{snapshot?.frame_id ?? '—'}</b></div><div>Calibration<br /><b className="text-[#F1F5F9]">{snapshot?.calibration_valid ? snapshot.calibration_id : 'Unavailable'}</b></div><div>Sequence<br /><b className="text-[#F1F5F9]">{snapshot?.sequence ?? '—'}</b></div></div>
    <div className="ks-panel overflow-hidden"><div className="border-b border-[#25465D] p-4 font-semibold">Detected objects ({snapshot?.objects?.length ?? 0})</div><div className="divide-y divide-[#25465D]/70">{snapshot?.objects?.map((obj) => <div key={obj.object_id} className="grid gap-2 p-4 sm:grid-cols-[1fr_1fr_1.5fr_1fr]"><div><b className="text-[#F1F5F9]">{obj.object_id}</b><br /><span className="text-[#5EEAD4]">{obj.class_name}</span></div><div>Depth<br /><b>{obj.depth_valid ? 'Valid' : 'Invalid'}</b></div><div>Camera XYZ (m)<br /><b>{obj.position_m?.length === 3 ? `[${obj.position_m.map((v) => v.toFixed(3)).join(', ')}]` : 'Unavailable'}</b></div><div>Base marker<br /><b>{obj.base_position_m ? 'Visible' : 'Hidden'}</b></div></div>)}</div></div>
    {!snapshot && !error && <div className="flex items-center gap-2 p-4 text-xs text-[#A5BACB]"><RefreshCw className="h-4 w-4 animate-spin" />Waiting for mock snapshot…</div>}
  </div>;
};
