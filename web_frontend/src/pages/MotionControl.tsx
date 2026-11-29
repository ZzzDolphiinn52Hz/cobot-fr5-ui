import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Home,
  Lock,
  OctagonX,
  Play,
  Power,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { ApiError } from '../services/apiClient';
import { robotApi } from '../services/robotApi';
import { useConnectionStore } from '../stores/connectionStore';
import { useRobotStore } from '../stores/robotStore';
import type { MotionCommandRecord, MotionStatusResponse, StationaryVerificationReport } from '../types/robot';
import { JointTelemetry } from '../components/telemetry/JointTelemetry';
import { TcpPosePanel } from '../components/telemetry/TcpPosePanel';

const LOCK_TOOLTIP =
  'Physical motion requires config opt-in (read_only: false & physical_movej_enabled/physical_jog_enabled: true) plus Stationary Verification.';
const SUBSYSTEM_LOCK_TOOLTIP =
  'Enable Servo, MoveL, Cartesian Jog, and Error Reset remain locked in Phase 3.3 until Euler parity and pendant checks are signed off.';

function stateBadgeClass(state: string): string {
  switch (state) {
    case 'completed':
      return 'border-emerald-200 bg-emerald-50 text-[#16A34A]';
    case 'executing':
    case 'approved':
      return 'border-sky-200 bg-sky-50 text-[#087FC1]';
    case 'pending':
    case 'stop_requested':
      return 'border-amber-200 bg-amber-50 text-[#D97706]';
    case 'failed':
    case 'execution_unknown':
    case 'rejected':
      return 'border-red-200 bg-red-50 text-[#DC2626]';
    default:
      return 'border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]';
  }
}

export const MotionControl: React.FC = () => {
  const status = useRobotStore((s) => s.status);
  const systemInfo = useRobotStore((s) => s.systemInfo);
  const addAppEvent = useRobotStore((s) => s.addAppEvent);
  const backendReachable = useConnectionStore((s) => s.backendReachable);

  const isMock = status.driver === 'mock';

  const [motionState, setMotionState] = useState<MotionStatusResponse | null>(null);
  const [stationaryReport, setStationaryReport] = useState<StationaryVerificationReport | null>(null);
  const [targetJoints, setTargetJoints] = useState<string[]>(['0', '-30', '60', '0', '45', '0']);
  const [speedPct, setSpeedPct] = useState<string>('10');
  const [jogStepDeg, setJogStepDeg] = useState<number>(1.0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; msg: string } | null>(null);

  const loadMotionStatus = useCallback(async () => {
    if (!backendReachable) return;
    try {
      const res = await robotApi.getMotionStatus();
      setMotionState(res);
    } catch {
      // Backend connectivity is tracked globally in StatusBar/Header.
    }
  }, [backendReachable]);

  useEffect(() => {
    void loadMotionStatus();
    const activeLifecycle = motionState?.active_command?.lifecycle_state;
    const intervalMs =
      activeLifecycle === 'executing' || activeLifecycle === 'pending' || activeLifecycle === 'stop_requested' ? 400 : 2000;
    const timer = window.setInterval(() => {
      void loadMotionStatus();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [loadMotionStatus, motionState?.active_command?.lifecycle_state]);

  const caps = motionState?.capabilities;
  const physicalMovejUnlocked = !isMock && Boolean(caps?.physical_motion_enabled ?? systemInfo?.physical_motion_enabled);
  const physicalJogUnlocked = !isMock && Boolean(caps?.physical_jog_enabled);
  const anyPhysicalUnlocked = physicalMovejUnlocked || physicalJogUnlocked;
  const stationaryVerified = Boolean(caps?.stationary_verified);
  const requireStat = Boolean(caps?.require_stationary_check ?? true);
  const movejLocked = !isMock && (!physicalMovejUnlocked || (requireStat && !stationaryVerified));
  const jogLocked = !isMock && (!physicalJogUnlocked || (requireStat && !stationaryVerified));
  const stopLocked = !isMock && !anyPhysicalUnlocked;

  const maxStepDeg = caps?.max_step_deg ?? 5.0;
  const maxJogStepDeg = caps?.max_jog_step_deg ?? 5.0;
  const maxSpeedPct = isMock ? 100 : (caps?.max_speed_pct ?? 10.0);

  const activeCmd: MotionCommandRecord | null = motionState?.active_command ?? null;
  const lastCmd: MotionCommandRecord | null = motionState?.last_command ?? null;
  const displayCmd = activeCmd ?? lastCmd;

  const approveLocked =
    displayCmd?.command_type === 'jog' ? jogLocked : movejLocked;

  const handleLoadCurrent = () => {
    if (status.joints_deg && status.joints_deg.length === 6) {
      setTargetJoints(status.joints_deg.map((v) => v.toFixed(2)));
    }
  };

  const handleLoadDemoPose = () => {
    setTargetJoints(['15', '-45', '75', '-30', '45', '15']);
  };

  const handleNudgeTarget = (jointIdx: number, deltaDeg: number) => {
    const base = status.joints_deg?.[jointIdx] ?? (Number(targetJoints[jointIdx]) || 0);
    const next = [...targetJoints];
    next[jointIdx] = (base + deltaDeg).toFixed(2);
    setTargetJoints(next);
  };

  const runMutation = async (fn: () => Promise<void>) => {
    setBusy(true);
    setFeedback(null);
    try {
      await fn();
      await loadMotionStatus();
    } catch (err) {
      const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : 'Motion request failed';
      setFeedback({ tone: 'err', msg });
      addAppEvent(`Motion error: ${msg}`, 'WEB');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyStationary = () => {
    void runMutation(async () => {
      const res = await robotApi.verifyStationary();
      setStationaryReport(res.report);
      setFeedback({
        tone: res.report.verified ? 'ok' : 'err',
        msg: res.report.verified
          ? `Stationary verification PASSED (${res.report.stop_note})`
          : `Stationary verification INCOMPLETE (${res.report.stop_note})`,
      });
      addAppEvent(`Stationary probe: verified=${String(res.report.verified)}`, 'WEB');
    });
  };

  const handleRequestMoveJ = (e: React.FormEvent) => {
    e.preventDefault();
    if (movejLocked) return;
    const parsedJoints = targetJoints.map((v) => Number(v));
    const spd = Number(speedPct);
    void runMutation(async () => {
      const res = await robotApi.createMotionRequest({
        command_type: 'move_j',
        command_source: 'web_ui',
        requested_speed_pct: spd,
        target: { joints_deg: parsedJoints },
      });
      setFeedback({
        tone: 'ok',
        msg: `${isMock ? 'Mock' : 'Supervised'} MoveJ request ${res.command.command_id} queued (pending approval).`,
      });
      addAppEvent(`Queued MoveJ ${res.command.command_id}.`, 'WEB');
    });
  };

  const handleRequestJog = (axis: number, direction: -1 | 1) => {
    if (jogLocked) return;
    const spd = Math.min(maxSpeedPct, Math.max(1, Number(speedPct) || 5));
    const step = Math.min(maxJogStepDeg, jogStepDeg);
    void runMutation(async () => {
      const res = await robotApi.createMotionRequest({
        command_type: 'jog',
        command_source: 'web_ui',
        requested_speed_pct: spd,
        target: {
          jog_axis: axis,
          jog_direction: direction,
          jog_step: step,
          jog_frame: 'joint',
        },
      });
      setFeedback({
        tone: 'ok',
        msg: `Joint Jog J${axis} ${direction > 0 ? '+' : '-'}${step}° (${res.command.command_id}) queued (pending approval).`,
      });
      addAppEvent(`Queued Joint Jog J${axis} ${direction > 0 ? '+' : '-'}${step}°.`, 'WEB');
    });
  };

  const handleRequestHome = () => {
    if (!isMock) return;
    const spd = Number(speedPct) || 20;
    void runMutation(async () => {
      const res = await robotApi.createMotionRequest({
        command_type: 'move_home',
        command_source: 'web_ui',
        requested_speed_pct: spd,
      });
      setFeedback({ tone: 'ok', msg: `Mock Home request ${res.command.command_id} queued (pending approval).` });
    });
  };

  const handleApprove = (id: string) => {
    if (approveLocked) return;
    void runMutation(async () => {
      const res = await robotApi.approveMotionRequest(id);
      setFeedback({ tone: 'ok', msg: `Command ${id} -> ${res.command.lifecycle_state}.` });
      addAppEvent(`Approved motion ${id}.`, 'WEB');
    });
  };

  const handleReject = (id: string) => {
    if (stopLocked) return;
    void runMutation(async () => {
      const res = await robotApi.rejectMotionRequest(id, 'Rejected from Web UI');
      setFeedback({ tone: 'ok', msg: `Command ${id} rejected (${res.command.lifecycle_state}).` });
    });
  };

  const handleCancel = (id: string) => {
    if (stopLocked) return;
    void runMutation(async () => {
      const res = await robotApi.cancelMotionRequest(id, 'Cancelled from Web UI');
      setFeedback({ tone: 'ok', msg: `Command ${id} cancelled (${res.command.lifecycle_state}).` });
    });
  };

  const handleStopMotion = () => {
    if (stopLocked) return;
    void runMutation(async () => {
      const res = await robotApi.stopMockMotion();
      setFeedback({ tone: 'ok', msg: res.message });
      addAppEvent(res.message, 'WEB');
    });
  };

  return (
    <div className="space-y-4">
      {/* Phase 3.3 Safety Banner */}
      {isMock ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 p-4 text-[#172B43] shadow-xs">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#087FC1]" />
            <div>
              <h2 className="text-sm font-bold">Phase 3.3 Motion Control — Mock Simulation Enabled</h2>
              <p className="mt-1 text-xs text-[#475569]">
                Mock simulation supports MoveJ, Joint Jog, and Teach Point replay (no physical movement or collision detection).
              </p>
            </div>
          </div>
          <span className="rounded-md border border-sky-200 bg-white px-2.5 py-1 font-mono text-xs font-semibold text-[#087FC1]">
            mock_execution_allowed: true
          </span>
        </div>
      ) : anyPhysicalUnlocked ? (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-red-300 bg-red-50 p-4 text-[#991B1B] shadow-xs">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#DC2626]" />
            <div>
              <h2 className="text-sm font-bold">FAIRINO — SUPERVISED MOTION UNLOCKED (CAPPED PHASE 3.3)</h2>
              <p className="mt-1 text-xs leading-relaxed">
                MoveJ cap &le; {maxStepDeg}&deg;, Jog step &le; {maxJogStepDeg}&deg;, Speed &le; {maxSpeedPct}%, Servo enabled required. MoveL, Cartesian Jog &amp; Gripper remain locked. Keep E-Stop in hand.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-2.5 py-1 font-mono text-xs font-semibold text-[#DC2626]">
            {stationaryVerified ? 'STATIONARY VERIFIED' : 'VERIFY STATIONARY FIRST'}
          </span>
        </div>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-[#92400E] shadow-xs">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#D97706]" />
            <div>
              <h2 className="text-sm font-bold text-[#78350F]">FAIRINO — READ ONLY • Physical Motion Locked</h2>
              <p className="mt-1 text-xs leading-relaxed">{LOCK_TOOLTIP}</p>
              {caps?.blocked_reasons && caps.blocked_reasons.length > 0 && (
                <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11px]">
                  {caps.blocked_reasons.map((reason, idx) => (
                    <li key={idx}>{reason}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          <span className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-[#B45309]">
            <Lock className="h-3.5 w-3.5" />
            physical_motion_enabled: false
          </span>
        </div>
      )}

      {/* Phase 3.3 Stationary Verification & Euler Calibration Card */}
      {!isMock && (
        <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className={`h-5 w-5 ${stationaryVerified ? 'text-[#16A34A]' : 'text-[#D97706]'}`} />
              <div>
                <h3 className="text-sm font-bold text-[#172B43]">
                  Stationary Pre-Flight &amp; Euler Calibration Probe (Non-Moving)
                </h3>
                <p className="text-xs text-[#64748B]">
                  Checks CNDE liveliness, soft limits, ForwardKin vs URDF Euler residuals, and TCP 8080 Stop without moving any axis.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleVerifyStationary}
              disabled={busy || !status.connected}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#087FC1] bg-[#087FC1] px-3.5 text-xs font-semibold text-white hover:bg-[#076EA8] disabled:cursor-not-allowed disabled:border-[#CBD5E1] disabled:bg-[#CBD5E1] disabled:text-[#64748B]"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Run Stationary Verification
            </button>
          </div>

          {stationaryReport && (
            <div className="mt-3 grid grid-cols-1 gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <span className="block text-[10px] text-[#64748B]">Stop Channel (TCP 8080)</span>
                <span className={`font-mono font-bold ${stationaryReport.stop_channel_ok ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}>
                  {stationaryReport.stop_note}
                </span>
              </div>
              <div>
                <span className="block text-[10px] text-[#64748B]">CNDE Liveliness</span>
                <span className="font-mono font-semibold text-[#172B43]">{stationaryReport.cnde_liveliness}</span>
              </div>
              <div>
                <span className="block text-[10px] text-[#64748B]">Euler Check (MoveL Prep)</span>
                <span className={`font-mono font-semibold ${stationaryReport.euler_check?.verified ? 'text-[#16A34A]' : 'text-[#D97706]'}`}>
                  {stationaryReport.euler_check?.note ?? 'Unavailable'}
                </span>
              </div>
              <div>
                <span className="block text-[10px] text-[#64748B]">Controller Soft Limits</span>
                <span className="font-mono text-[#172B43]">{stationaryReport.limit_note}</span>
              </div>
              <div>
                <span className="block text-[10px] text-[#64748B]">ForwardKin Check</span>
                <span className="font-mono text-[#172B43]">{stationaryReport.fk_note}</span>
              </div>
            </div>
          )}
        </section>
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
        {/* Left: MoveJ Form, Supervised Joint Jog, Lifecycle & History */}
        <div className="space-y-4 lg:col-span-7">
          <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#172B43]">
                  {isMock
                    ? 'Mock MoveJ Target & Request'
                    : movejLocked
                      ? 'Supervised Physical MoveJ (Locked)'
                      : `Supervised Physical MoveJ (Step <= ${maxStepDeg}°, Speed <= ${maxSpeedPct}%)`}
                </h3>
                <p className="text-xs text-[#64748B]">
                  {movejLocked
                    ? 'Target execution blocked until config opt-in & Stationary Verification pass.'
                    : 'Typing targets does NOT move the robot until operator explicitly submits AND approves.'}
                </p>
              </div>
              {!movejLocked && (
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={handleLoadCurrent}
                    className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-xs font-medium text-[#172B43] hover:bg-[#F1F5F9]"
                  >
                    Load Current
                  </button>
                  {isMock && (
                    <button
                      type="button"
                      onClick={handleLoadDemoPose}
                      className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-xs font-medium text-[#172B43] hover:bg-[#F1F5F9]"
                    >
                      Demo Pose
                    </button>
                  )}
                </div>
              )}
            </div>

            <form onSubmit={handleRequestMoveJ} className="space-y-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {targetJoints.map((val, idx) => (
                  <div key={idx} className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-semibold text-[#64748B]">J{idx + 1} Target (deg)</span>
                      {!movejLocked && (
                        <div className="flex gap-1">
                          <button
                            type="button"
                            onClick={() => handleNudgeTarget(idx, -Math.min(2, maxStepDeg))}
                            className="rounded bg-white px-1 font-mono text-[10px] text-[#087FC1] hover:bg-sky-50"
                          >
                            -{Math.min(2, maxStepDeg)}°
                          </button>
                          <button
                            type="button"
                            onClick={() => handleNudgeTarget(idx, Math.min(2, maxStepDeg))}
                            className="rounded bg-white px-1 font-mono text-[10px] text-[#087FC1] hover:bg-sky-50"
                          >
                            +{Math.min(2, maxStepDeg)}°
                          </button>
                        </div>
                      )}
                    </div>
                    <input
                      type="number"
                      step="0.1"
                      value={val}
                      disabled={movejLocked}
                      onChange={(e) => {
                        const next = [...targetJoints];
                        next[idx] = e.target.value;
                        setTargetJoints(next);
                      }}
                      aria-label={`Target J${idx + 1}`}
                      className="mt-0.5 w-full bg-transparent font-mono text-xs font-bold text-[#172B43] focus:outline-none disabled:text-[#94A3B8]"
                    />
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-end justify-between gap-3">
                <label className="block w-44 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5">
                  <span className="block text-[10px] font-semibold text-[#64748B]">
                    Speed Override (% &le; {maxSpeedPct}%)
                  </span>
                  <input
                    type="number"
                    min="1"
                    max={maxSpeedPct}
                    step="1"
                    value={speedPct}
                    disabled={movejLocked && jogLocked}
                    onChange={(e) => setSpeedPct(e.target.value)}
                    aria-label="Speed percentage"
                    className="mt-0.5 w-full bg-transparent font-mono text-xs font-bold text-[#172B43] focus:outline-none disabled:text-[#94A3B8]"
                  />
                </label>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={movejLocked || busy || !status.connected || Boolean(activeCmd)}
                    title={movejLocked ? LOCK_TOOLTIP : undefined}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#087FC1] px-3.5 text-xs font-semibold text-white hover:bg-[#076EA8] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B]"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {isMock ? 'Request Mock MoveJ' : 'Request Supervised MoveJ'}
                  </button>

                  {isMock && (
                    <button
                      type="button"
                      onClick={handleRequestHome}
                      disabled={busy || !status.connected || Boolean(activeCmd)}
                      title="Mock simulation Home [0,-30,60,0,45,0] (not real FR5 Home)"
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#172B43] hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:text-[#94A3B8]"
                    >
                      <Home className="h-3.5 w-3.5" />
                      Request Mock Home
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleStopMotion}
                    disabled={stopLocked || busy || !status.connected}
                    title={stopLocked ? LOCK_TOOLTIP : 'Out-of-band software stop (NOT a physical E-Stop)'}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-semibold text-[#DC2626] hover:bg-red-100 disabled:cursor-not-allowed disabled:border-[#E2E8F0] disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]"
                  >
                    <OctagonX className="h-3.5 w-3.5" />
                    {stopLocked ? 'Software Stop (Locked)' : isMock ? 'Mock Stop (Not E-Stop)' : 'Stop Move (TCP 8080 • Not E-Stop)'}
                  </button>
                </div>
              </div>
            </form>
          </section>

          {/* Supervised Joint Jogging (StartJOG step <= 5 deg, requires approval) */}
          <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#172B43]">
                  {jogLocked ? 'Joint Jogging (Locked — Opt-in Required)' : `Supervised Joint Jogging (Step <= ${maxJogStepDeg}°)`}
                </h3>
                <p className="text-xs text-[#64748B]">
                  Single bounded joint step (`StartJOG ref=0`) queued for explicit approval; Cartesian jog remains locked.
                </p>
              </div>
              <div className="flex items-center gap-1">
                {[0.5, 1.0, 2.0, 5.0]
                  .filter((s) => s <= maxJogStepDeg)
                  .map((stepVal) => (
                    <button
                      key={stepVal}
                      type="button"
                      disabled={jogLocked}
                      onClick={() => setJogStepDeg(stepVal)}
                      className={`rounded border px-2 py-1 font-mono text-[11px] font-semibold ${
                        jogStepDeg === stepVal
                          ? 'border-[#087FC1] bg-sky-50 text-[#087FC1]'
                          : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]'
                      } disabled:opacity-50`}
                    >
                      {stepVal}°
                    </button>
                  ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {[1, 2, 3, 4, 5, 6].map((axis) => (
                <div
                  key={axis}
                  className="flex items-center justify-between rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2"
                >
                  <span className="text-xs font-bold text-[#172B43]">J{axis}</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={jogLocked || busy || !status.connected || Boolean(activeCmd)}
                      onClick={() => handleRequestJog(axis, -1)}
                      aria-label={`Jog J${axis} minus`}
                      title={jogLocked ? LOCK_TOOLTIP : `Queue Jog J${axis} -${jogStepDeg}°`}
                      className="h-7 rounded border border-[#E2E8F0] bg-white px-2.5 font-mono text-xs font-bold text-[#172B43] hover:bg-sky-50 hover:text-[#087FC1] disabled:cursor-not-allowed disabled:text-[#94A3B8]"
                    >
                      -{jogStepDeg}°
                    </button>
                    <button
                      type="button"
                      disabled={jogLocked || busy || !status.connected || Boolean(activeCmd)}
                      onClick={() => handleRequestJog(axis, 1)}
                      aria-label={`Jog J${axis} plus`}
                      title={jogLocked ? LOCK_TOOLTIP : `Queue Jog J${axis} +${jogStepDeg}°`}
                      className="h-7 rounded border border-[#E2E8F0] bg-white px-2.5 font-mono text-xs font-bold text-[#172B43] hover:bg-sky-50 hover:text-[#087FC1] disabled:cursor-not-allowed disabled:text-[#94A3B8]"
                    >
                      +{jogStepDeg}°
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Pending / Active Command Lifecycle */}
          <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#172B43]">Command Lifecycle &amp; Approval Gate</h3>
              {displayCmd && (
                <span className={`rounded-md border px-2.5 py-0.5 font-mono text-xs font-semibold ${stateBadgeClass(displayCmd.lifecycle_state)}`}>
                  {displayCmd.lifecycle_state}
                </span>
              )}
            </div>

            {!displayCmd ? (
              <div className="rounded-lg border border-dashed border-[#E2E8F0] bg-[#F8FAFC] p-4 text-center text-xs text-[#64748B]">
                No pending or recent motion commands in this session.
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 sm:grid-cols-3">
                  <div>
                    <div className="text-[10px] text-[#64748B]">Command ID / Type</div>
                    <div className="font-mono font-bold text-[#172B43]">
                      {displayCmd.command_id.slice(0, 10)} • {displayCmd.command_type}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#64748B]">Approval / Execution</div>
                    <div className="font-mono font-semibold text-[#172B43]">
                      {displayCmd.approval_state} / {displayCmd.execution_state}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#64748B]">Completion Outcome</div>
                    <div className="font-mono font-semibold text-[#172B43]">
                      {displayCmd.actual_completion_state}
                      {displayCmd.sdk_return_code !== null ? ` (rc=${displayCmd.sdk_return_code})` : ''}
                    </div>
                  </div>
                </div>

                {displayCmd.progress_pct !== null && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-[#64748B]">
                      <span>Motion Progress</span>
                      <span className="font-mono font-semibold text-[#087FC1]">{displayCmd.progress_pct.toFixed(1)}%</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                      <div
                        className="h-full rounded-full bg-[#087FC1] transition-[width] duration-100"
                        style={{ width: `${Math.min(100, Math.max(0, displayCmd.progress_pct))}%` }}
                      />
                    </div>
                  </div>
                )}

                {displayCmd.error_message && (
                  <div className="rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-[#DC2626]">
                    {displayCmd.error_code}: {displayCmd.error_message}
                  </div>
                )}

                {displayCmd.lifecycle_state === 'pending' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
                    <span className="font-medium text-[#92400E]">
                      Awaiting local approval • expires in <strong className="font-mono">{displayCmd.expires_in_sec.toFixed(0)}s</strong>
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={approveLocked || busy}
                        onClick={() => handleApprove(displayCmd.command_id)}
                        className="inline-flex h-8 items-center gap-1 rounded-md bg-[#16A34A] px-3 text-xs font-semibold text-white hover:bg-[#15803D] disabled:cursor-not-allowed disabled:bg-[#CBD5E1]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {isMock ? 'Approve (Mock)' : 'Approve & Execute'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleReject(displayCmd.command_id)}
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#172B43] hover:bg-[#F8FAFC] disabled:cursor-not-allowed"
                      >
                        <XCircle className="h-3.5 w-3.5 text-[#DC2626]" />
                        Reject
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleCancel(displayCmd.command_id)}
                        className="inline-flex h-8 items-center rounded-md border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#64748B] hover:bg-[#F8FAFC] disabled:cursor-not-allowed"
                      >
                        Cancel Pending
                      </button>
                    </div>
                  </div>
                )}

                {displayCmd.interlocks.length > 0 && (
                  <div>
                    <div className="mb-1 text-[11px] font-semibold text-[#64748B]">Backend Software Interlocks Checked</div>
                    <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                      {displayCmd.interlocks.map((chk) => (
                        <div
                          key={chk.name}
                          className="flex items-center justify-between rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-1 text-[11px]"
                        >
                          <span className="truncate font-mono text-[#172B43]">{chk.name}</span>
                          <span className={`ml-2 shrink-0 font-semibold ${chk.passed ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}>
                            {chk.passed ? 'PASS' : 'FAIL'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Locked Subsystems */}
          <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#172B43]">Servo Enable, Cartesian MoveL &amp; Cartesian Jog (Locked)</h3>
              <span className="text-xs text-[#64748B]">Euler &amp; pendant checks required</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {['Enable Servo', 'Disable Servo', 'Cartesian MoveL', 'Cartesian Jog +/-', 'Reset Error'].map((label) => (
                <button
                  key={label}
                  type="button"
                  disabled
                  title={SUBSYSTEM_LOCK_TOOLTIP}
                  className="inline-flex h-8 cursor-not-allowed items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-semibold text-[#94A3B8]"
                >
                  {label.includes('Servo') ? <Power className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                  {label}
                </button>
              ))}
            </div>
          </section>

          {/* Command History */}
          <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
            <h3 className="mb-2 text-sm font-bold text-[#172B43]">
              Motion Command History ({motionState?.history.length ?? 0})
            </h3>
            {!motionState || motionState.history.length === 0 ? (
              <p className="text-xs text-[#64748B]">No completed, cancelled, or failed motion commands recorded yet.</p>
            ) : (
              <div className="max-h-48 overflow-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                      <th className="py-1.5 pr-2 font-semibold">ID</th>
                      <th className="py-1.5 pr-2 font-semibold">Type</th>
                      <th className="py-1.5 pr-2 font-semibold">Lifecycle</th>
                      <th className="py-1.5 pr-2 font-semibold">Outcome</th>
                      <th className="py-1.5 font-semibold">Speed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {motionState.history.map((item) => (
                      <tr key={item.command_id}>
                        <td className="py-1.5 pr-2 font-mono text-[11px]">{item.command_id.slice(0, 8)}</td>
                        <td className="py-1.5 pr-2 font-semibold">{item.command_type}</td>
                        <td className="py-1.5 pr-2">
                          <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${stateBadgeClass(item.lifecycle_state)}`}>
                            {item.lifecycle_state}
                          </span>
                        </td>
                        <td className="py-1.5 pr-2 font-mono text-[11px] text-[#64748B]">{item.actual_completion_state}</td>
                        <td className="py-1.5 font-mono text-[11px]">{item.requested_speed_pct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* Right: Capabilities & Telemetry */}
        <div className="space-y-4 lg:col-span-5">
          <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
            <h3 className="mb-2 text-sm font-bold text-[#172B43]">Phase 3.3 Motion Capabilities &amp; Caps</h3>
            <div className="divide-y divide-[#F1F5F9] rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs">
              <div className="flex justify-between py-1.5">
                <span className="text-[#64748B]">Driver</span>
                <span className="font-mono font-semibold">{caps?.driver ?? status.driver}</span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-[#64748B]">MoveJ / Joint Jog Gate</span>
                <span className={`font-mono font-semibold ${anyPhysicalUnlocked ? 'text-[#DC2626]' : 'text-[#D97706]'}`}>
                  MoveJ:{String(physicalMovejUnlocked)} • Jog:{String(physicalJogUnlocked)}
                </span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-[#64748B]">Stationary Verified</span>
                <span className={`font-mono font-semibold ${stationaryVerified ? 'text-[#16A34A]' : 'text-[#64748B]'}`}>
                  {String(stationaryVerified)}
                </span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-[#64748B]">Euler Verified (MoveL prep)</span>
                <span className={`font-mono font-semibold ${caps?.euler_convention_verified ? 'text-[#16A34A]' : 'text-[#D97706]'}`}>
                  {String(caps?.euler_convention_verified ?? false)}
                </span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-[#64748B]">Step Caps (MoveJ / Jog / Teach)</span>
                <span className="font-mono font-semibold">
                  {maxStepDeg}° / {maxJogStepDeg}° / {caps?.max_teach_step_deg ?? 15}°
                </span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-[#64748B]">Max Speed Cap</span>
                <span className="font-mono font-semibold">{maxSpeedPct}%</span>
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
            <h3 className="mb-3 text-sm font-bold text-[#172B43]">Actual Joint Readback (Driver Telemetry)</h3>
            <JointTelemetry />
          </section>

          <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
            <h3 className="mb-3 text-sm font-bold text-[#172B43]">Live TCP Readback</h3>
            <TcpPosePanel />
          </section>
        </div>
      </div>
    </div>
  );
};
