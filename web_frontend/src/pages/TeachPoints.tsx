import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Lock, OctagonX, Play, Plus, RefreshCw, Search, Trash2, XCircle } from 'lucide-react';
import { ApiError } from '../services/apiClient';
import { robotApi } from '../services/robotApi';
import { useConnectionStore } from '../stores/connectionStore';
import { useRobotStore } from '../stores/robotStore';
import type { MotionStatusResponse, PositionItem } from '../types/robot';

const MOVE_LOCK_TIP =
  'Moving to saved Teach Points requires Mock Mode or Phase 3.3 opt-in (`physical_movej_enabled: true` + Stationary Verification) and matching driver provenance.';

export const TeachPoints: React.FC = () => {
  const status = useRobotStore((s) => s.status);
  const addAppEvent = useRobotStore((s) => s.addAppEvent);
  const backendReachable = useConnectionStore((s) => s.backendReachable);
  const isMock = status.driver === 'mock';

  const [positions, setPositions] = useState<PositionItem[]>([]);
  const [motionState, setMotionState] = useState<MotionStatusResponse | null>(null);
  const [replaySpeedPct, setReplaySpeedPct] = useState<string>('8');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [driverFilter, setDriverFilter] = useState<'all' | 'mock' | 'fairino'>('all');
  const [search, setSearch] = useState('');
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
      const driverParam = driverFilter === 'all' ? undefined : driverFilter;
      const res = await robotApi.listPositions(driverParam);
      setPositions(res.positions);
      setFeedback(null);
      if (res.positions.length > 0 && !selectedKey) {
        setSelectedKey(`${res.positions[0].driver}:${res.positions[0].name}`);
      }
    } catch (err) {
      const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to load positions';
      setFeedback({ tone: 'err', msg });
    } finally {
      setLoading(false);
    }
  }, [driverFilter, selectedKey]);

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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return positions;
    return positions.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.driver.toLowerCase().includes(q) ||
        p.validation_state.toLowerCase().includes(q)
    );
  }, [positions, search]);

  const selected = useMemo(
    () => filtered.find((p) => `${p.driver}:${p.name}` === selectedKey) ?? filtered[0] ?? null,
    [filtered, selectedKey]
  );

  const handleSaveMock = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || !isMock) return;
    setMutating(true);
    setFeedback(null);
    try {
      const res = await robotApi.createMockPosition(trimmed, overwrite);
      setNewName('');
      setSelectedKey(`${res.position.driver}:${res.position.name}`);
      setFeedback({ tone: 'ok', msg: `Saved mock position "${res.position.name}".` });
      addAppEvent(`Saved mock teach point "${res.position.name}".`, 'WEB');
      await loadPositions();
    } catch (err) {
      const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : 'Save failed';
      setFeedback({ tone: 'err', msg });
    } finally {
      setMutating(false);
    }
  };

  const handleDeleteMock = async (pos: PositionItem) => {
    if (!isMock || pos.driver !== 'mock') return;
    setMutating(true);
    setFeedback(null);
    try {
      await robotApi.deleteMockPosition(pos.name);
      setFeedback({ tone: 'ok', msg: `Deleted mock position "${pos.name}".` });
      addAppEvent(`Deleted mock teach point "${pos.name}".`, 'WEB');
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

  return (
    <div className="space-y-4">
      {/* Toolbar & Mock Save Form */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search points..."
              aria-label="Search teach points"
              className="h-8 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] pl-8 pr-3 text-xs text-[#172B43] focus:border-[#087FC1] focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by driver"
            value={driverFilter}
            onChange={(e) => setDriverFilter(e.target.value as 'all' | 'mock' | 'fairino')}
            className="h-8 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-xs font-medium text-[#172B43]"
          >
            <option value="all">All drivers</option>
            <option value="mock">Mock only</option>
            <option value="fairino">Fairino only</option>
          </select>

          <button
            type="button"
            onClick={() => void loadPositions()}
            disabled={loading}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#172B43] hover:bg-[#F8FAFC]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Reload
          </button>
        </div>

        <form onSubmit={(e) => void handleSaveMock(e)} className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={isMock ? 'New mock point name...' : 'Write disabled on live driver'}
            disabled={!isMock || mutating}
            aria-label="New mock position name"
            className="h-8 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-xs text-[#172B43] disabled:opacity-60"
          />
          <label className="flex items-center gap-1 text-xs text-[#64748B]">
            <input
              type="checkbox"
              checked={overwrite}
              onChange={(e) => setOverwrite(e.target.checked)}
              disabled={!isMock || mutating}
            />
            Overwrite
          </label>
          <button
            type="submit"
            disabled={!isMock || mutating || !newName.trim() || !status.connected}
            title={!isMock ? 'Saving points is allowed only in Mock mode during Phase 2.5.' : undefined}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#087FC1] px-3 text-xs font-semibold text-white hover:bg-[#076EA8] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B]"
          >
            <Plus className="h-3.5 w-3.5" />
            Save Current Pose (Mock)
          </button>
        </form>
      </div>

      {!isMock && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-[#92400E]">
          Live Fairino driver active — Teach Points are shown in read-only inspection mode. Writing or deleting saved points is restricted to Mock mode.
        </div>
      )}

      {feedback && (
        <div
          className={`rounded-lg border px-3 py-2 text-xs font-medium ${
            feedback.tone === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-[#16A34A]'
              : 'border-red-200 bg-red-50 text-[#DC2626]'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Table / List */}
        <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs lg:col-span-7">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#172B43]">Saved Teach Points ({filtered.length})</h2>
            <span className="text-xs text-[#64748B]">Provenance-isolated by driver</span>
          </div>

          {filtered.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#E2E8F0] bg-[#F8FAFC] p-6 text-center text-xs text-[#64748B]">
              {loading ? 'Loading teach points...' : 'No saved positions match the current filter.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                    <th className="py-2 pr-3 font-semibold">Name</th>
                    <th className="py-2 pr-3 font-semibold">Driver</th>
                    <th className="py-2 pr-3 font-semibold">Joints (deg)</th>
                    <th className="py-2 pr-3 font-semibold">Validation</th>
                    <th className="py-2 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {filtered.map((pos) => {
                    const key = `${pos.driver}:${pos.name}`;
                    const active = selected && `${selected.driver}:${selected.name}` === key;
                    return (
                      <tr
                        key={key}
                        onClick={() => setSelectedKey(key)}
                        className={`cursor-pointer transition-colors ${active ? 'bg-sky-50/70' : 'hover:bg-[#F8FAFC]'}`}
                      >
                        <td className="py-2 pr-3 font-semibold text-[#172B43]">{pos.name}</td>
                        <td className="py-2 pr-3">
                          <span className="rounded bg-[#F1F5F9] px-1.5 py-0.5 font-mono text-[11px] text-[#172B43]">
                            {pos.driver}
                          </span>
                        </td>
                        <td className="py-2 pr-3 font-mono text-[11px] tabular-nums text-[#475569]">
                          {pos.joints_deg.map((v) => v.toFixed(1)).join(', ')}
                        </td>
                        <td className="py-2 pr-3 text-[11px] text-[#64748B]">{pos.validation_state}</td>
                        <td className="py-2 text-right">
                          <button
                            type="button"
                            disabled={!isMock || pos.driver !== 'mock' || mutating}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteMock(pos);
                            }}
                            title={isMock && pos.driver === 'mock' ? 'Delete mock position' : 'Delete restricted to mock positions in Mock mode'}
                            className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#E2E8F0] bg-white text-[#DC2626] hover:bg-red-50 disabled:cursor-not-allowed disabled:text-[#CBD5E1] disabled:hover:bg-white"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Inspector & Supervised Teach Replay */}
        <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs lg:col-span-5">
          {(() => {
            const caps = motionState?.capabilities;
            const physicalUnlocked = !isMock && Boolean(caps?.physical_motion_enabled);
            const stationaryOk = Boolean(caps?.stationary_verified);
            const provenanceOk = Boolean(selected && (isMock || selected.driver === status.driver));
            const maxTeachStep = caps?.max_teach_step_deg ?? 15.0;
            const maxSpeed = isMock ? 100 : (caps?.max_speed_pct ?? 10.0);
            const deltas =
              selected && status.joints_deg && status.joints_deg.length === 6
                ? selected.joints_deg.map((v, i) => v - status.joints_deg![i])
                : null;
            const maxDelta = deltas ? Math.max(...deltas.map((d) => Math.abs(d))) : null;
            const stepWithinCap = isMock || (maxDelta !== null && maxDelta <= maxTeachStep);
            const canRequestReplay =
              Boolean(selected && status.connected && !mutating && !motionState?.active_command) &&
              provenanceOk &&
              stepWithinCap &&
              (isMock || (physicalUnlocked && (!caps?.require_stationary_check || stationaryOk)));
            const activeCmd = motionState?.active_command;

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
                setFeedback({
                  tone: 'ok',
                  msg: `Teach Point MoveJ "${selected.name}" (${res.command.command_id}) queued for approval.`,
                });
                addAppEvent(`Queued Teach Point MoveJ "${selected.name}".`, 'WEB');
                await loadMotion();
              } catch (err) {
                const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to queue Teach Point MoveJ';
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
                  setFeedback({ tone: 'ok', msg: `Command ${activeCmd.command_id} updated (${action}).` });
                }
                await loadMotion();
              } catch (err) {
                const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : 'Action failed';
                setFeedback({ tone: 'err', msg });
              } finally {
                setMutating(false);
              }
            };

            return (
              <>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-[#172B43]">Position Inspector</h2>
                  <div className="flex items-center gap-1.5">
                    {selected && (isMock || physicalUnlocked) && (
                      <input
                        type="number"
                        min="1"
                        max={maxSpeed}
                        value={replaySpeedPct}
                        onChange={(e) => setReplaySpeedPct(e.target.value)}
                        aria-label="Replay speed percent"
                        title={`Replay speed % (cap ${maxSpeed}%)`}
                        className="h-8 w-16 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2 font-mono text-xs font-semibold text-[#172B43]"
                      />
                    )}
                    <button
                      type="button"
                      disabled={!canRequestReplay}
                      onClick={() => void handleRequestReplay()}
                      title={canRequestReplay ? `Queue MoveJ to "${selected?.name}" (cap ${maxTeachStep}°)` : MOVE_LOCK_TIP}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold ${
                        canRequestReplay
                          ? 'bg-[#087FC1] text-white hover:bg-[#076EA8]'
                          : 'cursor-not-allowed border border-[#E2E8F0] bg-[#F8FAFC] text-[#94A3B8]'
                      }`}
                    >
                      {canRequestReplay ? <Play className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                      Move to Position
                    </button>
                  </div>
                </div>

                {selected && !isMock && !provenanceOk && (
                  <div className="mb-3 rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] font-medium text-[#DC2626]">
                    Cross-driver safety lock: Mock points (`{selected.driver}`) cannot be replayed onto physical FAIRINO robot.
                  </div>
                )}

                {selected && !isMock && maxDelta !== null && maxDelta > maxTeachStep && (
                  <div className="mb-3 rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-[#92400E]">
                    Max joint delta {maxDelta.toFixed(2)}° exceeds Phase 3.3 Teach Point cap ({maxTeachStep}°). Jog closer first or adjust config cap.
                  </div>
                )}

                {activeCmd && (
                  <div className="mb-3 space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-[#92400E]">
                        {activeCmd.command_type} • {activeCmd.lifecycle_state}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleDecision('stop')}
                        disabled={mutating || (!isMock && !physicalUnlocked)}
                        className="inline-flex h-7 items-center gap-1 rounded border border-red-200 bg-red-50 px-2 text-[11px] font-semibold text-[#DC2626]"
                      >
                        <OctagonX className="h-3 w-3" />
                        Stop
                      </button>
                    </div>
                    {activeCmd.lifecycle_state === 'pending' && (
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleDecision('approve')}
                          disabled={mutating}
                          className="inline-flex h-7 items-center gap-1 rounded bg-[#16A34A] px-2.5 text-[11px] font-semibold text-white"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDecision('reject')}
                          disabled={mutating}
                          className="inline-flex h-7 items-center gap-1 rounded border border-[#E2E8F0] bg-white px-2 text-[11px] font-semibold text-[#172B43]"
                        >
                          <XCircle className="h-3 w-3 text-[#DC2626]" />
                          Reject
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDecision('cancel')}
                          disabled={mutating}
                          className="inline-flex h-7 items-center rounded border border-[#E2E8F0] bg-white px-2 text-[11px] text-[#64748B]"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {!selected ? (
                  <div className="rounded-lg border border-dashed border-[#E2E8F0] bg-[#F8FAFC] p-6 text-center text-xs text-[#64748B]">
                    Select a teach point to inspect joint values and metadata.
                  </div>
                ) : (
                  <div className="space-y-3 text-xs">
                    <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                      <div className="flex justify-between py-0.5">
                        <span className="text-[#64748B]">Name</span>
                        <span className="font-bold text-[#172B43]">{selected.name}</span>
                      </div>
                      <div className="flex justify-between py-0.5">
                        <span className="text-[#64748B]">Driver / Identity</span>
                        <span className="font-mono text-[#172B43]">
                          {selected.driver} ({selected.controller_identity ?? 'n/a'})
                        </span>
                      </div>
                      <div className="flex justify-between py-0.5">
                        <span className="text-[#64748B]">Captured UTC</span>
                        <span className="font-mono text-[#172B43]">{selected.captured_at_utc}</span>
                      </div>
                      <div className="flex justify-between py-0.5">
                        <span className="text-[#64748B]">Tool / Workobject</span>
                        <span className="font-mono text-[#172B43]">
                          T{selected.tool_id ?? '?'} / W{selected.workobject_id ?? '?'}
                        </span>
                      </div>
                      <div className="flex justify-between py-0.5">
                        <span className="text-[#64748B]">Max Joint Delta</span>
                        <span className="font-mono font-semibold text-[#172B43]">
                          {maxDelta !== null ? `${maxDelta.toFixed(2)}°` : 'n/a'}
                        </span>
                      </div>
                    </div>

                    <div>
                      <div className="mb-1.5 font-semibold text-[#172B43]">Joint Angles (deg) &amp; Live Delta</div>
                      <div className="grid grid-cols-3 gap-2">
                        {selected.joints_deg.map((deg, idx) => (
                          <div key={idx} className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5">
                            <div className="flex justify-between text-[10px] text-[#64748B]">
                              <span>J{idx + 1}</span>
                              {deltas && (
                                <span className="font-mono">
                                  {deltas[idx] >= 0 ? `+${deltas[idx].toFixed(1)}°` : `${deltas[idx].toFixed(1)}°`}
                                </span>
                              )}
                            </div>
                            <div className="font-mono font-bold tabular-nums text-[#087FC1]">{deg.toFixed(3)}°</div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="mb-1.5 font-semibold text-[#172B43]">TCP Pose (mm / deg)</div>
                      {selected.tcp_mm_deg ? (
                        <div className="grid grid-cols-3 gap-2">
                          {['X', 'Y', 'Z', 'Rx', 'Ry', 'Rz'].map((axis, idx) => (
                            <div key={axis} className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5">
                              <div className="text-[10px] text-[#64748B]">{axis}</div>
                              <div className="font-mono font-semibold tabular-nums text-[#172B43]">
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
              </>
            );
          })()}
        </section>
      </div>
    </div>
  );
};
