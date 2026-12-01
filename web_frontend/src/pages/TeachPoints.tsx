import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Lock,
  OctagonX,
  Pencil,
  Play,
  Plus,
  Trash2,
  XCircle,
} from 'lucide-react';
import { ApiError } from '../services/apiClient';
import { robotApi } from '../services/robotApi';
import { useConnectionStore } from '../stores/connectionStore';
import { useRobotStore } from '../stores/robotStore';
import { useUiStore } from '../stores/uiStore';
import type { MotionStatusResponse, PositionItem } from '../types/robot';
import { Pill } from '../components/ui/Card';

const MOVE_LOCK_TIP =
  'Moving to saved Teach Points requires Mock Mode or Fairino opt-in and matching driver provenance.';

export const TeachPoints: React.FC = () => {
  const status = useRobotStore((s) => s.status);
  const systemInfo = useRobotStore((s) => s.systemInfo);
  const addAppEvent = useRobotStore((s) => s.addAppEvent);
  const backendReachable = useConnectionStore((s) => s.backendReachable);
  const isMock = status.driver === 'mock';

  const [positions, setPositions] = useState<PositionItem[]>([]);
  const [motionState, setMotionState] = useState<MotionStatusResponse | null>(null);
  const [replaySpeedPct, setReplaySpeedPct] = useState<string>('10');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [overwrite, setOverwrite] = useState(false);
  const [loading, setLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; msg: string } | null>(null);

  const loadMotion = useCallback(async () => {
    if (!backendReachable) return;
    try {
      const m = await robotApi.getMotionStatus();
      setMotionState(m);
    } catch {
      // Handled globally by connection store.
    }
  }, [backendReachable]);

  const loadPositions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await robotApi.listPositions();
      setPositions(res.positions);
      if (res.positions.length > 0 && !selectedKey) {
        setSelectedKey(`${res.positions[0].driver}:${res.positions[0].name}`);
      }
    } catch (err) {
      const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to load positions';
      setFeedback({ tone: 'err', msg });
    } finally {
      setLoading(false);
    }
  }, [selectedKey]);

  useEffect(() => {
    void loadPositions();
    void loadMotion();
    const activeState = motionState?.active_command?.lifecycle_state;
    const ms = activeState === 'executing' || activeState === 'pending' || activeState === 'stop_requested' ? 400 : 2500;
    const t = window.setInterval(() => {
      void loadMotion();
    }, ms);
    return () => window.clearInterval(t);
  }, [loadPositions, loadMotion, motionState?.active_command?.lifecycle_state]);

  const caps = motionState?.capabilities;
  const physicalUnlocked = !isMock && Boolean(caps?.physical_motion_enabled ?? systemInfo?.physical_motion_enabled);
  const unrestrictedLimits = Boolean(caps?.unrestricted_limits);
  const isReadOnly = !isMock && Boolean(caps?.read_only ?? systemInfo?.read_only ?? !physicalUnlocked);
  const canWritePoints = isMock || !isReadOnly;
  const stationaryOk = Boolean(caps?.stationary_verified);
  const requireStat = Boolean(caps?.require_stationary_check ?? true) && !unrestrictedLimits;
  const maxTeachStep = caps?.max_teach_step_deg ?? 15.0;
  const maxSpeed = isMock ? 100 : (caps?.max_speed_pct ?? 10.0);
  const activeCmd = motionState?.active_command ?? null;

  const selected = useMemo(
    () => positions.find((p) => `${p.driver}:${p.name}` === selectedKey) ?? positions[0] ?? null,
    [positions, selectedKey]
  );

  const deltas = useMemo(
    () =>
      selected && status.connected && status.joints_deg && status.joints_deg.length === 6
        ? selected.joints_deg.map((v, i) => v - status.joints_deg![i])
        : null,
    [selected, status.connected, status.joints_deg]
  );
  const maxDelta = deltas ? Math.max(...deltas.map((d) => Math.abs(d))) : null;
  const provenanceOk = Boolean(selected && (isMock || selected.driver === status.driver));
  const stepWithinCap = isMock || (maxDelta !== null && maxDelta <= maxTeachStep);
  const canRequestReplay =
    Boolean(selected && status.connected && !mutating && !activeCmd) &&
    provenanceOk &&
    stepWithinCap &&
    (isMock || (physicalUnlocked && (!requireStat || stationaryOk)));

  const replayBlockReason = useMemo(() => {
    if (!selected) return null;
    if (!status.connected) return 'Connect to the robot first.';
    if (activeCmd) return 'Motion in progress.';
    if (!isMock && !provenanceOk) return `Cross-driver safety lock: ${selected.driver} points cannot replay on ${status.driver}.`;
    if (!isMock && !physicalUnlocked) return 'Physical MoveJ is locked in configuration.';
    if (!isMock && requireStat && !stationaryOk) return 'Run Stationary Verification on the Motion page first.';
    if (!isMock && !stepWithinCap && maxDelta !== null) {
      return `Max joint delta ${maxDelta.toFixed(2)}° exceeds cap (${maxTeachStep}°).`;
    }
    return null;
  }, [activeCmd, isMock, maxDelta, maxTeachStep, physicalUnlocked, provenanceOk, requireStat, selected, stationaryOk, status.connected, status.driver, stepWithinCap]);

  const handleSaveCurrent = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || !canWritePoints || !status.connected) return;
    setMutating(true);
    setFeedback(null);
    try {
      const res = await robotApi.createMockPosition(trimmed, overwrite);
      setNewName('');
      setCaptureOpen(false);
      setSelectedKey(`${res.position.driver}:${res.position.name}`);
      setFeedback({ tone: 'ok', msg: `Captured "${res.position.name}".` });
      addAppEvent(`Saved teach point "${res.position.name}" (${res.position.driver}).`, 'WEB');
      await loadPositions();
    } catch (err) {
      const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : 'Save failed';
      setFeedback({ tone: 'err', msg });
    } finally {
      setMutating(false);
    }
  };

  const handleUpdatePose = async (pos: PositionItem) => {
    if (!canWritePoints || pos.driver !== status.driver || !status.connected) return;
    setMutating(true);
    setFeedback(null);
    try {
      const res = await robotApi.createMockPosition(pos.name, true);
      setFeedback({ tone: 'ok', msg: `Updated "${res.position.name}" with current live pose.` });
      addAppEvent(`Updated teach point "${res.position.name}".`, 'WEB');
      await loadPositions();
    } catch (err) {
      const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : 'Update failed';
      setFeedback({ tone: 'err', msg });
    } finally {
      setMutating(false);
    }
  };

  const handleDeletePosition = async (pos: PositionItem) => {
    if (!canWritePoints || pos.driver !== status.driver) return;
    setMutating(true);
    setFeedback(null);
    try {
      await robotApi.deleteMockPosition(pos.name);
      setFeedback({ tone: 'ok', msg: `Deleted "${pos.name}".` });
      addAppEvent(`Deleted teach point "${pos.name}".`, 'WEB');
      if (selectedKey === `${pos.driver}:${pos.name}`) {
        setSelectedKey(null);
      }
      await loadPositions();
    } catch (err) {
      const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : 'Delete failed';
      setFeedback({ tone: 'err', msg });
    } finally {
      setMutating(false);
    }
  };

  const handleRequestReplay = async () => {
    if (!selected || !canRequestReplay) return;
    setMutating(true);
    setFeedback(null);
    try {
      const spd = Math.min(maxSpeed, Math.max(1, Number(replaySpeedPct) || 5));
      const res = await robotApi.createMotionRequest({
        command_type: 'move_j',
        command_source: 'teach_point',
        requested_speed_pct: spd,
        target: {
          joints_deg: selected.joints_deg,
          source_position_name: selected.name,
          source_position_driver: selected.driver === 'mock' || selected.driver === 'fairino' ? selected.driver : null,
        },
      });
      if (isMock || unrestrictedLimits) {
        const execRes = await robotApi.approveMotionRequest(res.command.command_id);
        setFeedback({ tone: 'ok', msg: `Moving to "${selected.name}" (${execRes.command.lifecycle_state}).` });
        addAppEvent(`Started direct Teach Point MoveJ "${selected.name}".`, 'WEB');
      } else {
        setFeedback({ tone: 'ok', msg: `MoveJ "${selected.name}" queued for approval.` });
        addAppEvent(`Queued Teach Point MoveJ "${selected.name}".`, 'WEB');
      }
      await loadMotion();
    } catch (err) {
      const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to execute Teach Point MoveJ';
      setFeedback({ tone: 'err', msg });
    } finally {
      setMutating(false);
    }
  };

  const handleDecision = async (action: 'approve' | 'reject' | 'cancel' | 'stop') => {
    setMutating(true);
    setFeedback(null);
    try {
      if (action === 'stop') {
        const res = await robotApi.stopMockMotion();
        setFeedback({ tone: 'ok', msg: res.message });
      } else if (activeCmd) {
        if (action === 'approve') await robotApi.approveMotionRequest(activeCmd.command_id);
        if (action === 'reject') await robotApi.rejectMotionRequest(activeCmd.command_id);
        if (action === 'cancel') await robotApi.cancelMotionRequest(activeCmd.command_id);
      }
      await loadMotion();
    } catch (err) {
      const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : 'Action failed';
      setFeedback({ tone: 'err', msg });
    } finally {
      setMutating(false);
    }
  };

  const setGhostJointsDeg = useUiStore((s) => s.setGhostJointsDeg);
  const selectedJoints = selected?.joints_deg ?? null;
  useEffect(() => {
    setGhostJointsDeg(selectedJoints);
  }, [selectedJoints, setGhostJointsDeg]);
  useEffect(() => () => setGhostJointsDeg(null), [setGhostJointsDeg]);

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-2.5 text-xs font-medium ${
            feedback.tone === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-[#15803D]'
              : 'border-red-200 bg-red-50 text-[#DC2626]'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {/* Right Workspace: Saved Teach Points + Position Inspector */}
      <div className="space-y-4">
        <div className="min-w-0 space-y-4">
          <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#0F172A]">Saved Teach Points ({positions.length})</h2>
              <button
                type="button"
                disabled={!canWritePoints || !status.connected || mutating}
                onClick={() => setCaptureOpen((v) => !v)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0D9488] px-3.5 text-xs font-semibold text-white shadow-2xs hover:bg-[#0F766E] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B]"
              >
                <Plus className="h-3.5 w-3.5" />
                Capture Current Position
              </button>
            </div>

            {captureOpen && (
              <form onSubmit={(e) => void handleSaveCurrent(e)} className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-[#E2E8F0] bg-[#FAFBFD] p-2.5">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Point name (e.g. p1)..."
                  aria-label="New position name"
                  autoFocus
                  className="h-8 flex-1 rounded-md border border-[#E2E8F0] bg-white px-2.5 text-xs text-[#0F172A] focus:border-[#0D9488] focus:outline-none"
                />
                <label className="flex items-center gap-1 text-xs text-[#64748B]">
                  <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
                  Overwrite
                </label>
                <button
                  type="submit"
                  disabled={!newName.trim() || mutating}
                  className="inline-flex h-8 items-center rounded-md bg-[#0D9488] px-3 text-xs font-semibold text-white hover:bg-[#0F766E] disabled:bg-[#CBD5E1]"
                >
                  Save
                </button>
              </form>
            )}

            {positions.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#E2E8F0] bg-[#FAFBFD] p-6 text-center text-xs text-[#64748B]">
                {loading ? 'Loading teach points...' : 'No saved positions yet. Click "+ Capture Current Position" above.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                      <th className="py-2 pr-3 font-semibold">Name</th>
                      <th className="py-2 pr-3 font-semibold">Driver</th>
                      <th className="py-2 pr-3 font-semibold">Joint Angles (°)</th>
                      <th className="py-2 text-right font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {positions.map((pos) => {
                      const key = `${pos.driver}:${pos.name}`;
                      const active = selected && `${selected.driver}:${selected.name}` === key;
                      const canEditRow = canWritePoints && pos.driver === status.driver && !mutating;
                      return (
                        <tr
                          key={key}
                          onClick={() => setSelectedKey(key)}
                          className={`cursor-pointer transition-colors ${active ? 'bg-teal-50/70' : 'hover:bg-[#FAFBFD]'}`}
                        >
                          <td className="py-2.5 pr-3 font-bold text-[#0F172A]">{pos.name}</td>
                          <td className="py-2.5 pr-3">
                            <Pill tone={pos.driver === 'fairino' ? 'info' : 'muted'}>{pos.driver}</Pill>
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-[11px] tabular-nums text-[#475569]">
                            {pos.joints_deg.map((v) => v.toFixed(1)).join(', ')}
                          </td>
                          <td className="py-2.5 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={!canEditRow || !status.connected}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleUpdatePose(pos);
                                }}
                                title="Update with current live pose"
                                aria-label={`Update ${pos.name}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0D9488] disabled:cursor-not-allowed disabled:text-[#CBD5E1]"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={!canEditRow}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleDeletePosition(pos);
                                }}
                                title="Delete teach point"
                                aria-label={`Delete ${pos.name}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#E2E8F0] bg-white text-[#DC2626] hover:bg-red-50 disabled:cursor-not-allowed disabled:text-[#CBD5E1]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* Position Inspector */}
        <div className="min-w-0">
          <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#0F172A]">Position Inspector</h2>
              {activeCmd && (
                <button
                  type="button"
                  onClick={() => void handleDecision('stop')}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2.5 text-xs font-semibold text-[#DC2626] hover:bg-red-100"
                >
                  <OctagonX className="h-3.5 w-3.5" />
                  Stop
                </button>
              )}
            </div>

            {!selected ? (
              <div className="rounded-lg border border-dashed border-[#E2E8F0] bg-[#FAFBFD] p-8 text-center text-xs text-[#64748B]">
                Select a teach point to preview it in 3D and move to it.
              </div>
            ) : (
              <div className="space-y-4 text-xs">
                {/* Speed Slider + Move to Position CTA */}
                <div className="space-y-3">
                  <div>
                    <span className="mb-1.5 block text-xs font-medium text-[#64748B]">Move Speed (≤ {maxSpeed}%)</span>
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        min="1"
                        max={maxSpeed}
                        step="1"
                        value={Math.min(Number(replaySpeedPct) || 1, maxSpeed)}
                        onChange={(e) => setReplaySpeedPct(e.target.value)}
                        aria-label="Replay speed slider"
                        className="h-2 flex-1 cursor-pointer accent-[#0D9488]"
                      />
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          min="1"
                          max={maxSpeed}
                          value={replaySpeedPct}
                          onChange={(e) => setReplaySpeedPct(e.target.value)}
                          aria-label="Replay speed percent"
                          className="h-8 w-14 rounded-lg border border-[#E2E8F0] bg-[#FAFBFD] px-2 text-center font-mono text-xs font-bold text-[#0F172A]"
                        />
                        <span className="text-xs font-semibold text-[#64748B]">%</span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={!canRequestReplay}
                    onClick={() => void handleRequestReplay()}
                    title={canRequestReplay ? `Move to "${selected.name}"` : MOVE_LOCK_TIP}
                    className={`inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg text-xs font-semibold shadow-2xs ${
                      canRequestReplay
                        ? 'bg-[#0D9488] text-white hover:bg-[#0F766E]'
                        : 'cursor-not-allowed border border-[#E2E8F0] bg-[#F8FAFC] text-[#94A3B8]'
                    }`}
                  >
                    {canRequestReplay ? <Play className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                    Move to Position
                  </button>

                  {activeCmd?.lifecycle_state === 'pending' && (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5">
                      <span className="font-medium text-[#92400E]">Awaiting approval</span>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleDecision('approve')}
                          className="inline-flex h-7 items-center gap-1 rounded-md bg-[#16A34A] px-2.5 text-xs font-semibold text-white"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDecision('reject')}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2 text-xs text-[#0F172A]"
                        >
                          <XCircle className="h-3 w-3 text-[#DC2626]" />
                          Reject
                        </button>
                      </div>
                    </div>
                  )}

                  {activeCmd && activeCmd.progress_pct !== null && activeCmd.lifecycle_state !== 'pending' && (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                      <div
                        className="h-full rounded-full bg-[#0D9488] transition-[width] duration-100"
                        style={{ width: `${Math.min(100, Math.max(0, activeCmd.progress_pct))}%` }}
                      />
                    </div>
                  )}

                  {replayBlockReason && (
                    <div
                      className={`rounded-lg border px-3 py-2 text-[11px] font-medium ${
                        !isMock && !provenanceOk
                          ? 'border-red-200 bg-red-50 text-[#DC2626]'
                          : 'border-amber-200 bg-amber-50 text-[#92400E]'
                      }`}
                    >
                      {replayBlockReason}
                    </div>
                  )}
                </div>

                {/* Clean Metadata Rows */}
                <div className="divide-y divide-[#F1F5F9] border-y border-[#F1F5F9]">
                  <div className="flex justify-between py-2">
                    <span className="text-[#64748B]">Name</span>
                    <span className="font-bold text-[#0F172A]">{selected.name}</span>
                  </div>
                  <div className="flex justify-between py-2">
                    <span className="text-[#64748B]">Driver</span>
                    <span className="font-mono font-semibold text-[#0F172A]">
                      {selected.driver} ({selected.controller_identity ?? 'local'})
                    </span>
                  </div>
                  <div className="flex justify-between py-2">
                    <span className="text-[#64748B]">Captured At</span>
                    <span className="font-mono text-[#0F172A]">{selected.captured_at_utc.replace('T', ' ').slice(0, 19)}</span>
                  </div>
                  <div className="flex justify-between py-2">
                    <span className="text-[#64748B]">Tool / Workobject</span>
                    <span className="font-mono font-semibold text-[#0F172A]">
                      T{selected.tool_id ?? 0} / W{selected.workobject_id ?? 0}
                    </span>
                  </div>
                  <div className="flex justify-between py-2">
                    <span className="text-[#64748B]">Max Joint Delta</span>
                    <span className="font-mono font-bold text-[#0F172A]">
                      {maxDelta !== null ? `${maxDelta.toFixed(2)}°` : '—'}
                    </span>
                  </div>
                </div>

                {/* Joint Angles 3x2 Grid */}
                <div>
                  <div className="mb-2 font-bold text-[#0F172A]">Joint Angles (°)</div>
                  <div className="grid grid-cols-3 gap-2">
                    {selected.joints_deg.map((deg, idx) => (
                      <div key={idx} className="rounded-lg border border-[#E2E8F0] bg-[#FAFBFD] px-2.5 py-2 text-center">
                        <div className="text-[10px] font-medium text-[#64748B]">J{idx + 1}</div>
                        <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-[#0D9488]">{deg.toFixed(1)}°</div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* TCP Pose 3x2 Grid */}
                <div>
                  <div className="mb-2 font-bold text-[#0F172A]">TCP Pose (mm / deg)</div>
                  {selected.tcp_mm_deg ? (
                    <div className="grid grid-cols-3 gap-2">
                      {['X', 'Y', 'Z', 'Rx', 'Ry', 'Rz'].map((axis, idx) => (
                        <div key={axis} className="rounded-lg border border-[#E2E8F0] bg-[#FAFBFD] px-2.5 py-2 text-center">
                          <div className="text-[10px] font-medium text-[#64748B]">{axis}</div>
                          <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-[#0F172A]">
                            {selected.tcp_mm_deg?.[idx]?.toFixed(2) ?? '--'}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[#64748B]">TCP pose not captured with this point.</p>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
