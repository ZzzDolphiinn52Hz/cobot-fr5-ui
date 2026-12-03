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
  return (
    <div className="ks-panel space-y-4 overflow-auto p-5 text-[#F1F5F9]">
      <h2 className="font-brand text-lg font-bold">ROS 2 Motion — Fake Hardware</h2>
      <p className="text-sm text-[#A5BACB]">Plan a joint target, preview the Gateway trajectory, then approve execution.</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {joints.map((value, i) => (
          <label key={i} className="text-xs">J{i + 1} (deg)
            <input aria-label={`J${i + 1} target degrees`} type="number" step="0.1" value={value}
              onChange={(e) => { setJoints(joints.map((v, j) => j === i ? e.target.value : v)); setPlan(null); clearPreview(); }}
              className="mt-1 block w-full rounded border border-[#25465D] bg-[#091827] p-2 text-sm" />
          </label>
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
    </div>
  );
};
