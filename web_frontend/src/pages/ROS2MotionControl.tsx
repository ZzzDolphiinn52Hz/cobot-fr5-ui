import React, { useEffect, useRef, useState } from 'react';
import { requestJson } from '../services/apiClient';
import { useRobotStore } from '../stores/robotStore';
import { useUiStore } from '../stores/uiStore';

type Point = { time_from_start_sec: number; positions_deg: number[] };
type Plan = { plan_id: string; expires_at: string; trajectory: Point[] };
type Execution = { plan_id: string; execution_id: string | null; status: string; error: string | null };

export const ROS2MotionControl: React.FC = () => {
  const status = useRobotStore((s) => s.status);
  const setGhost = useUiStore((s) => s.setGhostJointsDeg);
  const [joints, setJoints] = useState<string[]>(() => (status.joints_deg ?? [0, 0, 0, 0, 0, 0]).map(String));
  const [velocity, setVelocity] = useState('0.1');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [previewed, setPreviewed] = useState(false);
  const [execution, setExecution] = useState<Execution | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const frame = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const response = await requestJson<{ execution: Execution | null }>('/api/v1/motion/ros2/execution');
        if (alive) setExecution(response.execution);
      } catch { /* Backend status is shown in the shared header. */ }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 500);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);
  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    setGhost(null);
  }, [setGhost]);

  const invoke = async (fn: () => Promise<void>) => {
    setBusy(true); setMessage('');
    try { await fn(); } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Gateway request failed.');
    } finally { setBusy(false); }
  };

  const clearPreview = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    setGhost(null);
    setPreviewed(false);
  };

  const preview = (value: Plan) => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    setPreviewed(true);
    const points = value.trajectory;
    const start = performance.now();
    const tick = (now: number) => {
      const elapsed = (now - start) / 1000;
      const next = points.findIndex((p) => p.time_from_start_sec >= elapsed);
      if (next < 0) { setGhost(points[points.length - 1].positions_deg); frame.current = null; return; }
      if (next === 0) setGhost(points[0].positions_deg);
      else {
        const a = points[next - 1]; const b = points[next];
        const alpha = (elapsed - a.time_from_start_sec) / (b.time_from_start_sec - a.time_from_start_sec);
        setGhost(a.positions_deg.map((v, i) => v + alpha * (b.positions_deg[i] - v)));
      }
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  };

  const active = execution && ['accepted', 'executing', 'cancel_requested', 'unknown'].includes(execution.status);
  const limits = [[-175,175],[-265,85],[-162,162],[-265,85],[-175,175],[-175,175]];
  const updateJoint = (index: number, value: string) => { setJoints(joints.map((v, j) => j === index ? value : v)); setPlan(null); clearPreview(); };
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-hidden text-[#F1F5F9]">
      <section className="shrink-0 rounded-xl border border-[#25465D] bg-[#0D2032] p-3.5 shadow-xs">
        <div className="mb-3 flex items-center gap-2"><h2 className="text-sm font-bold">Robot Status</h2><span className="rounded-full border border-[#00C9B7]/40 px-2 py-1 text-xs text-[#5EEAD4]">ROS 2 · Fake Hardware</span></div>
        <div className="grid grid-cols-2 gap-3">{[['Robot state', status.robot_state ?? 'unknown'], ['Robot mode', status.robot_mode ?? 'simulation']].map(([label, value]) => <div key={label} className="rounded-xl border border-[#25465D] bg-[#091827] px-4 py-3"><div className="text-[11px] text-[#849AAF]">{label}</div><div className="text-sm font-bold">{value}</div></div>)}</div>
      </section>
      <section className="min-h-0 flex-1 space-y-4 overflow-y-auto rounded-xl border border-[#25465D] bg-[#0D2032] p-4 shadow-xs">
      <div className="flex items-center justify-between"><h3 className="text-sm font-bold">Joint Sliders</h3><span className="text-xs text-[#A5BACB]">ROS 2 trajectory planning</span></div>
      <div className="space-y-3">
        {joints.map((value, i) => (
          <div key={i} className="flex items-center gap-2.5"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#132B40] font-mono text-xs font-bold">J{i + 1}</span>
            <input aria-label={`J${i + 1} target degrees`} type="number" step="0.1" value={value} disabled={busy || Boolean(active)} onChange={(e) => updateJoint(i, e.target.value)} className="h-8 w-20 shrink-0 rounded-lg border border-transparent bg-transparent px-1.5 text-right font-mono text-xs font-bold focus:border-[#0D9488]" />
            <button type="button" aria-label={`Nudge target J${i + 1} minus`} disabled={busy || Boolean(active)} onClick={() => updateJoint(i, String(Math.max(limits[i][0], Number(value) - 5)))} className="h-8 w-8 rounded-lg border border-[#25465D] text-[#A5BACB] disabled:opacity-40">−</button>
            <input aria-label={`Slider J${i + 1}`} type="range" min={limits[i][0]} max={limits[i][1]} step="0.5" value={Math.max(limits[i][0], Math.min(limits[i][1], Number(value) || 0))} disabled={busy || Boolean(active)} onChange={e => updateJoint(i, e.target.value)} className="h-2 flex-1 accent-[#00C9B7] disabled:opacity-50" />
            <button type="button" aria-label={`Nudge target J${i + 1} plus`} disabled={busy || Boolean(active)} onClick={() => updateJoint(i, String(Math.min(limits[i][1], Number(value) + 5)))} className="h-8 w-8 rounded-lg border border-[#25465D] text-[#A5BACB] disabled:opacity-40">+</button></div>
        ))}
      </div>
      <label className="block text-xs">Velocity scaling (0–1)
        <input aria-label="Velocity scaling" type="number" min="0.01" max="1" step="0.01" value={velocity}
          onChange={(e) => { setVelocity(e.target.value); setPlan(null); clearPreview(); }}
          className="ml-3 w-24 rounded border border-[#25465D] bg-[#091827] p-2 text-sm" />
      </label>
      <div className="flex flex-wrap gap-2">
        <button disabled={busy || !status.connected || status.stale || Boolean(active)}
          className="rounded bg-[#008F82] px-4 py-2 text-sm disabled:opacity-40"
          onClick={() => void invoke(async () => {
            const values = joints.map(Number); const speed = Number(velocity);
            if (joints.some((v) => !v.trim()) || values.some((v) => !Number.isFinite(v)) || !Number.isFinite(speed) || speed <= 0 || speed > 1) throw new Error('Enter six finite joint angles and velocity between 0 and 1.');
            const response = await requestJson<{ plan: Plan }>('/api/v1/motion/ros2/plans',
              { method: 'POST', body: JSON.stringify({ joints_deg: values, velocity_scaling: speed }) }, 15000);
            setPlan(response.plan); clearPreview(); setMessage('Plan ready for preview and approval.');
          })}>Plan</button>
        <button disabled={!plan || busy} className="rounded border border-[#00C9B7] px-4 py-2 text-sm disabled:opacity-40"
          onClick={() => plan && preview(plan)}>Preview trajectory</button>
        <button disabled={!plan || !previewed || busy || Boolean(active)} className="rounded bg-[#008F82] px-4 py-2 text-sm disabled:opacity-40"
          onClick={() => void invoke(async () => {
            if (!plan) return;
            const selected = plan; setPlan(null);
            const response = await requestJson<{ execution: Execution }>('/api/v1/motion/ros2/execute',
              { method: 'POST', body: JSON.stringify({ plan_id: selected.plan_id }) }, 12000);
            setExecution(response.execution);
          })}>Approve &amp; Execute</button>
        <button disabled={busy || !execution || !['accepted', 'executing', 'cancel_requested'].includes(execution.status)}
          className="rounded bg-red-700 px-4 py-2 text-sm disabled:opacity-40"
          onClick={() => void invoke(async () => {
            const response = await requestJson<{ execution: Execution }>('/api/v1/motion/ros2/cancel', { method: 'POST' }, 12000);
            setExecution(response.execution);
          })}>Cancel execution</button>
      </div>
      {plan && <p className="text-xs text-[#A5BACB]">Plan {plan.plan_id} · {plan.trajectory.length} points · expires {plan.expires_at}</p>}
      <p className="text-sm">Execution: {execution?.status ?? 'idle'} {execution?.error ?? ''}</p>
      <p className="text-sm">Live robot: {status.connected ? (status.stale ? 'stale' : 'connected') : 'disconnected'} · {status.robot_state ?? 'unknown'}</p>
      <p className="font-mono text-xs">Live joints: {(status.joints_deg ?? []).map((v) => v.toFixed(2)).join(', ')} deg</p>
      {message && <p role="status" className="text-sm text-[#A5BACB]">{message}</p>}
      <p className="text-xs text-[#849AAF]">MoveL, jog, servo, gripper and physical controls are unavailable in ROS 2 mode.</p>
      </section>
    </div>
  );
};
