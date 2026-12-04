import React, { useEffect, useRef, useState } from 'react';
import { requestJson } from '../services/apiClient';
import { useUiStore } from '../stores/uiStore';
import type { VisionSnapshot } from '../types/vision';

type Point = { time_from_start_sec: number; positions_deg: number[] };
type Plan = { task_plan_id: string; expires_at: string; stages: { name: string; trajectory: Point[] }[] };
type Execution = { status: string; current_stage: string | null; completed_stages: string[]; error: string | null };

export const TaskControl: React.FC = () => {
  const [vision, setVision] = useState<VisionSnapshot | null>(null);
  const [object, setObject] = useState('');
  const [pick, setPick] = useState(['0.28', '0.08', '0.04']);
  const [place, setPlace] = useState(['0.3', '-0.1', '0.04']);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [previewed, setPreviewed] = useState(false);
  const [execution, setExecution] = useState<Execution | null>(null);
  const [executedObject, setExecutedObject] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const setGhost = useUiStore(s => s.setGhostJointsDeg);
  const animation = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    const poll = async () => {
      try { const data = await requestJson<VisionSnapshot>('/api/v1/vision/objects'); if (active) setVision(data); } catch { if (active) setVision(null); }
      try { const data = await requestJson<{ execution: Execution | null }>('/api/v1/tasks/execution'); if (active) setExecution(data.execution); } catch { /* ROS2 may be disconnected */ }
    };
    void poll(); const timer = window.setInterval(() => void poll(), 500);
    return () => { active = false; window.clearInterval(timer); if (animation.current !== null) cancelAnimationFrame(animation.current); setGhost(null); };
  }, [setGhost]);
  const clear = () => { if (animation.current !== null) cancelAnimationFrame(animation.current); animation.current = null; setGhost(null); setPreviewed(false); setPlan(null); };
  const invoke = async (fn: () => Promise<void>) => { setBusy(true); setError(''); try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'Task request failed'); } finally { setBusy(false); } };
  const preview = (value: Plan) => {
    if (animation.current !== null) cancelAnimationFrame(animation.current);
    const points: Point[] = []; let offset = 0;
    for (const stage of value.stages) { for (const p of stage.trajectory) points.push({ ...p, time_from_start_sec: offset + p.time_from_start_sec }); if (stage.trajectory.length) offset = points[points.length - 1].time_from_start_sec + 0.1; }
    if (!points.length) return;
    setPreviewed(true); const start = performance.now();
    const tick = (now: number) => { const elapsed = (now - start) / 1000; const i = points.findIndex(p => p.time_from_start_sec >= elapsed);
      if (i < 0) { setGhost(points[points.length - 1].positions_deg); animation.current = null; return; }
      if (i === 0) setGhost(points[0].positions_deg); else { const a = points[i - 1], b = points[i]; const f = (elapsed - a.time_from_start_sec) / (b.time_from_start_sec - a.time_from_start_sec); setGhost(a.positions_deg.map((x, j) => x + f * (b.positions_deg[j] - x))); }
      animation.current = requestAnimationFrame(tick);
    }; animation.current = requestAnimationFrame(tick);
  };
  const active = execution && !['succeeded', 'failed', 'cancelled'].includes(execution.status);
  const grasped = Boolean(execution?.completed_stages.includes('Grasp') && !execution.completed_stages.includes('Release'));
  return <div className="ks-panel h-full space-y-4 overflow-auto p-5 text-[#F1F5F9]">
    <h2 className="font-brand text-lg font-bold">Task Control · Simulation</h2>
    <p className="text-sm text-[#A5BACB]">Fake Gateway only · positions in base_link, metres.</p>
    <label className="block text-xs">Simulated object<select value={object} onChange={e => { setObject(e.target.value); const selected = vision?.objects.find(o => o.object_id === e.target.value); if (selected?.base_position_m) setPick(selected.base_position_m.map(String)); clear(); }} className="ml-3 rounded border border-[#25465D] bg-[#091827] p-2"><option value="">Select object</option><option value="virtual_red_01">Virtual red object</option><option value="virtual_blue_01">Virtual blue object</option>{vision?.simulation && vision.objects.map(o => <option key={o.object_id} value={o.object_id}>{o.object_id} · {o.class_name}</option>)}</select></label>
    {([['Pick', pick, setPick], ['Place', place, setPlace]] as const).map(([label, values, setter]) => <fieldset key={label} className="grid grid-cols-3 gap-2"><legend className="text-xs">{label} XYZ (m)</legend>{values.map((v, i) => <input key={i} aria-label={`${label} ${'XYZ'[i]}`} type="number" step="0.01" value={v} onChange={e => { setter(values.map((x, j) => i === j ? e.target.value : x)); clear(); }} className="rounded border border-[#25465D] bg-[#091827] p-2 text-sm" />)}</fieldset>)}
    <div className="flex flex-wrap gap-2">
      <button className="rounded bg-[#008F82] px-3 py-2 disabled:opacity-40" disabled={busy || !object || Boolean(active)} onClick={() => void invoke(async () => { if ([...pick, ...place].some(v => !v.trim() || !Number.isFinite(Number(v)))) throw new Error('Enter finite XYZ coordinates.'); clear(); const result = await requestJson<{ plan: Plan }>('/api/v1/tasks/plans', { method: 'POST', body: JSON.stringify({ object_id: object, pick_position_m: pick.map(Number), place_position_m: place.map(Number) }) }, 15000); setPlan(result.plan); })}>Plan Task</button>
      <button className="rounded border border-[#00C9B7] px-3 py-2 disabled:opacity-40" disabled={!plan || busy} onClick={() => plan && preview(plan)}>Preview trajectory</button>
      <button className="rounded bg-[#008F82] px-3 py-2 disabled:opacity-40" disabled={!plan || !previewed || busy || Boolean(active)} onClick={() => void invoke(async () => { if (!plan) return; const id = plan.task_plan_id; setExecutedObject(object); clear(); const result = await requestJson<{ execution: Execution }>('/api/v1/tasks/execute', { method: 'POST', body: JSON.stringify({ task_plan_id: id }) }, 12000); setExecution(result.execution); })}>Approve &amp; Execute</button>
      <button className="rounded bg-red-700 px-3 py-2 disabled:opacity-40" disabled={busy || !execution || !['accepted', 'executing', 'cancel_requested'].includes(execution.status)} onClick={() => void invoke(async () => { const result = await requestJson<{ execution: Execution }>('/api/v1/tasks/cancel', { method: 'POST' }, 12000); setExecution(result.execution); })}>Cancel</button>
    </div>
    {plan && <ol className="space-y-1 text-sm">{plan.stages.map((s, i) => <li key={s.name}>{i + 1}. {s.name} · {s.trajectory.length} points</li>)}</ol>}
    <p>Execution: {execution?.status ?? 'idle'} · Stage: {execution?.current_stage ?? '—'}</p>
    <p className="text-sm">Completed: {execution?.completed_stages.join(', ') || '—'}</p>
    <p className="text-sm text-[#A5BACB]">Simulated gripper: {execution ? (grasped ? 'closed (inferred)' : 'open / unknown') : 'unknown'} · Attached object: {grasped ? executedObject || 'unknown' : 'none / unknown'}</p>
    {(error || execution?.error) && <p role="alert" className="text-sm text-red-300">{error || execution?.error}</p>}
  </div>;
};
