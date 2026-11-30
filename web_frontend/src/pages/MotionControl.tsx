import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Home,
  Lock,
  OctagonX,
  Play,
  Power,
  ShieldAlert,
  ShieldCheck,
  Wrench,
  XCircle,
} from 'lucide-react';
import { ApiError } from '../services/apiClient';
import { robotApi } from '../services/robotApi';
import { useConnectionStore } from '../stores/connectionStore';
import { useRobotStore } from '../stores/robotStore';
import type { MotionCommandRecord, MotionStatusResponse, StationaryVerificationReport } from '../types/robot';
import { RobotScene } from '../digital_twin/RobotScene';
import { TcpPosePanel } from '../components/telemetry/TcpPosePanel';
import { Card, Pill, Segmented } from '../components/ui/Card';
import type { PillTone } from '../components/ui/Card';

const LOCK_TOOLTIP =
  'Physical motion requires config opt-in (read_only: false & physical_movej_enabled/physical_jog_enabled: true) plus Stationary Verification.';
const SUBSYSTEM_LOCK_TOOLTIP =
  'Enable Servo, MoveL, Cartesian Jog, and Error Reset require local opt-in (physical_movel_enabled / physical_service_controls_enabled: true).';

const DEFAULT_JOINT_LIMITS: [number, number][] = [
  [-175, 175],
  [-265, 85],
  [-162, 162],
  [-265, 85],
  [-175, 175],
  [-175, 175],
];

const CARTESIAN_LABELS = ['X (mm)', 'Y (mm)', 'Z (mm)', 'Rx (°)', 'Ry (°)', 'Rz (°)'];
const CARTESIAN_SHORT = ['X', 'Y', 'Z', 'Rx', 'Ry', 'Rz'];

type ControlTab = 'movej' | 'jog' | 'movel';
type JogFrame = 'joint' | 'base' | 'tool' | 'workobject';
type DetailsTab = 'limits' | 'tcp' | 'history';

function stateTone(state: string): PillTone {
  switch (state) {
    case 'completed':
      return 'ok';
    case 'executing':
    case 'approved':
      return 'info';
    case 'pending':
    case 'stop_requested':
      return 'warn';
    case 'failed':
    case 'execution_unknown':
    case 'rejected':
      return 'err';
    default:
      return 'muted';
  }
}

function describeCommand(c: MotionCommandRecord): string {
  const t = c.target;
  if (c.command_type === 'jog') {
    const frame = t.jog_frame ?? 'joint';
    const sign = (t.jog_direction ?? 1) > 0 ? '+' : '−';
    const axisName = frame === 'joint' ? `J${t.jog_axis ?? '?'}` : (CARTESIAN_SHORT[(t.jog_axis ?? 1) - 1] ?? `A${t.jog_axis}`);
    const unit = frame === 'joint' || (t.jog_axis ?? 1) >= 4 ? '°' : 'mm';
    return `Jog (${frame}) ${axisName} ${sign}${t.jog_step ?? '?'}${unit}`;
  }
  if (c.command_type === 'move_j') {
    const label = t.source_position_name ? `Teach Point “${t.source_position_name}”` : 'MoveJ';
    return t.joints_deg ? `${label} → [${t.joints_deg.map((v) => v.toFixed(1)).join(', ')}]` : label;
  }
  if (c.command_type === 'move_l') {
    return t.pose_mm_deg ? `MoveL → [${t.pose_mm_deg.map((v) => v.toFixed(1)).join(', ')}]` : 'MoveL';
  }
  if (c.command_type === 'enable') return 'Enable Robot Servo (RobotEnable(1))';
  if (c.command_type === 'disable') return 'Disable Robot Servo (RobotEnable(0))';
  if (c.command_type === 'reset_error') return 'Reset Controller Errors (ResetAllError)';
  if (c.command_type === 'move_home') return 'Move to Mock Home pose';
  return c.command_type;
}

const inputBase =
  'w-full rounded-md border border-[#E2E8F0] bg-white px-2 py-1 text-right font-mono text-xs font-semibold text-[#172B43] focus:border-[#087FC1] focus:outline-none disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]';
const ghostBtn =
  'inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#172B43] hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:text-[#94A3B8]';

export const MotionControl: React.FC = () => {
  const status = useRobotStore((s) => s.status);
  const systemInfo = useRobotStore((s) => s.systemInfo);
  const description = useRobotStore((s) => s.description);
  const addAppEvent = useRobotStore((s) => s.addAppEvent);
  const backendReachable = useConnectionStore((s) => s.backendReachable);

  const isMock = status.driver === 'mock';

  const [motionState, setMotionState] = useState<MotionStatusResponse | null>(null);
  const [stationaryReport, setStationaryReport] = useState<StationaryVerificationReport | null>(null);
  const [targetJoints, setTargetJoints] = useState<string[]>(() =>
    status.connected && status.joints_deg && status.joints_deg.length === 6 && status.joints_deg.every(Number.isFinite)
      ? status.joints_deg.map((v) => v.toFixed(1))
      : ['0', '0', '0', '0', '0', '0']
  );
  const [targetPose, setTargetPose] = useState<string[]>(() =>
    status.connected && status.tcp_mm_deg && status.tcp_mm_deg.length === 6 && status.tcp_mm_deg.every(Number.isFinite)
      ? status.tcp_mm_deg.map((v) => v.toFixed(2))
      : ['0', '0', '0', '0', '0', '0']
  );
  const [targetDirty, setTargetDirty] = useState(false);
  const [poseDirty, setPoseDirty] = useState(false);
  const [speedPct, setSpeedPct] = useState<string>('10');
  const [jogStepDeg, setJogStepDeg] = useState<number>(1.0);
  const [jogFrame, setJogFrame] = useState<JogFrame>('joint');
  const [jogHoverPreview, setJogHoverPreview] = useState<{ axis: number; dir: -1 | 1 } | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; msg: string } | null>(null);
  const [controlTab, setControlTab] = useState<ControlTab>('movej');
  const [detailsTab, setDetailsTab] = useState<DetailsTab | null>(null);
  const [showInterlocks, setShowInterlocks] = useState(false);
  const [showPreflightDetails, setShowPreflightDetails] = useState(false);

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
    if (!status.connected) {
      setTargetDirty(false);
      setPoseDirty(false);
      return;
    }
    if (!targetDirty && status.joints_deg && status.joints_deg.length === 6 && status.joints_deg.every(Number.isFinite)) {
      setTargetJoints(status.joints_deg.map((v) => v.toFixed(1)));
    }
    if (!poseDirty && status.tcp_mm_deg && status.tcp_mm_deg.length === 6 && status.tcp_mm_deg.every(Number.isFinite)) {
      setTargetPose(status.tcp_mm_deg.map((v) => v.toFixed(2)));
    }
  }, [status.connected, status.joints_deg, status.tcp_mm_deg, targetDirty, poseDirty]);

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
  const physicalMovelUnlocked = !isMock && Boolean(caps?.physical_movel_enabled);
  const physicalServiceUnlocked = !isMock && Boolean(caps?.physical_service_controls_enabled);
  const unrestrictedLimits = Boolean(caps?.unrestricted_limits);
  const anyPhysicalUnlocked = physicalMovejUnlocked || physicalJogUnlocked || physicalMovelUnlocked || physicalServiceUnlocked;

  const stationaryVerified = Boolean(caps?.stationary_verified);
  const requireStat = Boolean(caps?.require_stationary_check ?? true);
  const movejLocked = !isMock && (!physicalMovejUnlocked || (requireStat && !stationaryVerified));
  const jogLocked = !isMock && (!physicalJogUnlocked || (requireStat && !stationaryVerified));
  const movelLocked = isMock || !physicalMovelUnlocked || (requireStat && !stationaryVerified);
  const serviceLocked = isMock || !physicalServiceUnlocked;
  const stopLocked = !isMock && !anyPhysicalUnlocked;

  const maxStepDeg = caps?.max_step_deg ?? 5.0;
  const maxJogStepDeg = caps?.max_jog_step_deg ?? 5.0;
  const maxSpeedPct = isMock ? 100 : (caps?.max_speed_pct ?? 10.0);
  const fullSliderRange = isMock || unrestrictedLimits || maxStepDeg >= 180;

  const activeCmd: MotionCommandRecord | null = motionState?.active_command ?? null;
  const lastCmd: MotionCommandRecord | null = motionState?.last_command ?? null;
  const displayCmd = activeCmd ?? lastCmd;

  const approveLocked =
    displayCmd?.command_type === 'jog'
      ? jogLocked
      : displayCmd?.command_type === 'move_l'
        ? movelLocked
        : displayCmd?.command_type === 'enable'
          ? serviceLocked || (requireStat && !stationaryVerified)
          : displayCmd?.command_type === 'disable' || displayCmd?.command_type === 'reset_error'
            ? serviceLocked
            : movejLocked;

  const jointLimits = useMemo<[number, number][]>(() => {
    return DEFAULT_JOINT_LIMITS.map((fallback, idx) => {
      const ctrlLim = caps?.controller_soft_limits_deg?.[idx];
      if (ctrlLim && ctrlLim.length === 2) return [ctrlLim[0], ctrlLim[1]];
      const urdfLim = caps?.urdf_soft_limits_deg?.[idx];
      if (urdfLim && urdfLim.length === 2) return [urdfLim[0], urdfLim[1]];
      const descJoint = description?.joints?.[idx];
      if (descJoint?.limit_lower_deg != null && descJoint?.limit_upper_deg != null) {
        return [descJoint.limit_lower_deg, descJoint.limit_upper_deg];
      }
      return fallback;
    });
  }, [caps?.controller_soft_limits_deg, caps?.urdf_soft_limits_deg, description?.joints]);

  // Compute translucent ghost target joints for the live 3D preview.
  const previewJointsDeg = useMemo<number[] | null>(() => {
    if (activeCmd?.target.joints_deg && activeCmd.target.joints_deg.length === 6) {
      return activeCmd.target.joints_deg;
    }
    if (controlTab === 'movej') {
      const parsed = targetJoints.map((v) => Number(v));
      return parsed.length === 6 && parsed.every(Number.isFinite) ? parsed : null;
    }
    if (controlTab === 'jog' && jogFrame === 'joint' && jogHoverPreview && status.connected && status.joints_deg?.length === 6) {
      const next = [...status.joints_deg];
      const step = Math.min(maxJogStepDeg, jogStepDeg);
      next[jogHoverPreview.axis - 1] += jogHoverPreview.dir * step;
      return next;
    }
    return null;
  }, [activeCmd, controlTab, jogFrame, jogHoverPreview, jogStepDeg, maxJogStepDeg, status.connected, status.joints_deg, targetJoints]);

  const blockReason = (kind: 'movej' | 'jog' | 'movel'): string | null => {
    if (!status.connected) return 'Connect to the robot first.';
    if (activeCmd) return 'Another command is in progress.';
    if (kind === 'movel' && isMock) return 'Cartesian MoveL is available on physical FAIRINO only.';
    if (!isMock) {
      const unlocked = kind === 'movej' ? physicalMovejUnlocked : kind === 'jog' ? physicalJogUnlocked : physicalMovelUnlocked;
      if (!unlocked) {
        const label = kind === 'movej' ? 'MoveJ' : kind === 'jog' ? 'Jog' : 'MoveL';
        return `Physical ${label} is disabled in the local configuration.`;
      }
      if (requireStat && !stationaryVerified) return 'Run the pre-flight check first.';
    }
    return null;
  };
  const movejBlock = blockReason('movej');
  const jogBlock = blockReason('jog');
  const movelBlock = blockReason('movel');

  const needsPreflight = !isMock && requireStat;
  const currentStep = !status.connected ? 0 : needsPreflight && !stationaryVerified ? 1 : activeCmd ? 3 : 2;
  const steps = [
    { label: 'Connect', hint: status.connected ? 'Connected' : 'Use Connect in the header' },
    { label: 'Pre-flight', hint: !needsPreflight ? 'Not needed in simulation' : stationaryVerified ? 'Verified' : 'Run the check' },
    { label: 'Set target', hint: 'Drag sliders & preview 3D' },
    { label: 'Approve & run', hint: 'Review, then approve' },
  ];

  const handleLoadDemoPose = () => {
    setTargetDirty(true);
    setTargetJoints(['15', '-45', '75', '-30', '45', '15']);
  };

  const handleNudgeTarget = (jointIdx: number, deltaDeg: number) => {
    const [minLim, maxLim] = jointLimits[jointIdx];
    const current = Number(targetJoints[jointIdx]);
    const base = Number.isFinite(current) ? current : (status.joints_deg?.[jointIdx] ?? 0);
    const clamped = Math.min(maxLim, Math.max(minLim, base + deltaDeg));
    const next = [...targetJoints];
    next[jointIdx] = clamped.toFixed(1);
    setTargetDirty(true);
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
          ? `Pre-flight check passed (${res.report.stop_note})`
          : `Pre-flight check incomplete (${res.report.stop_note})`,
      });
      addAppEvent(`Stationary probe: verified=${String(res.report.verified)}`, 'WEB');
    });
  };

  const handleRequestMoveJ = (e: React.FormEvent) => {
    e.preventDefault();
    if (movejBlock) return;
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
        msg: `${isMock ? 'Mock' : 'Supervised'} MoveJ ${res.command.command_id.slice(0, 8)} queued. Review and approve it below.`,
      });
      addAppEvent(`Queued MoveJ ${res.command.command_id}.`, 'WEB');
    });
  };

  const handleRequestMoveL = (e: React.FormEvent) => {
    e.preventDefault();
    if (movelBlock) return;
    const parsedPose = targetPose.map((v) => Number(v));
    const spd = Number(speedPct);
    void runMutation(async () => {
      const res = await robotApi.createMotionRequest({
        command_type: 'move_l',
        command_source: 'web_ui',
        requested_speed_pct: spd,
        target: {
          pose_mm_deg: parsedPose,
          tool_id: status.tool_id ?? 0,
          workobject_id: status.workobject_id ?? 0,
        },
      });
      setFeedback({
        tone: 'ok',
        msg: `MoveL ${res.command.command_id.slice(0, 8)} queued. Review and approve it below.`,
      });
      addAppEvent(`Queued MoveL ${res.command.command_id}.`, 'WEB');
    });
  };

  const handleRequestJog = (axis: number, direction: -1 | 1) => {
    if (jogBlock) return;
    const spd = Math.min(maxSpeedPct, Math.max(1, Number(speedPct) || 5));
    const step = Math.min(maxJogStepDeg, jogStepDeg);
    const activeFrame: JogFrame = physicalMovelUnlocked ? jogFrame : 'joint';
    void runMutation(async () => {
      const res = await robotApi.createMotionRequest({
        command_type: 'jog',
        command_source: 'web_ui',
        requested_speed_pct: spd,
        target: {
          jog_axis: axis,
          jog_direction: direction,
          jog_step: step,
          jog_frame: activeFrame,
        },
      });
      const label = activeFrame === 'joint' ? `J${axis}` : (CARTESIAN_SHORT[axis - 1] ?? `A${axis}`);
      setFeedback({
        tone: 'ok',
        msg: `Jog (${activeFrame}) ${label} ${direction > 0 ? '+' : '−'}${step} queued (${res.command.command_id.slice(0, 8)}). Review and approve it below.`,
      });
      addAppEvent(`Queued Jog (${activeFrame}) ${label} ${direction > 0 ? '+' : '-'}${step}.`, 'WEB');
    });
  };

  const handleRequestServiceCommand = (commandType: 'enable' | 'disable' | 'reset_error') => {
    if (serviceLocked || busy || !status.connected || Boolean(activeCmd)) return;
    void runMutation(async () => {
      const res = await robotApi.createMotionRequest({
        command_type: commandType,
        command_source: 'web_ui',
        requested_speed_pct: 5,
      });
      setFeedback({
        tone: 'ok',
        msg: `Service command ${commandType} (${res.command.command_id.slice(0, 8)}) queued. Review and approve it below.`,
      });
      addAppEvent(`Queued ${commandType} ${res.command.command_id}.`, 'WEB');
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
      setFeedback({ tone: 'ok', msg: `Mock Home ${res.command.command_id.slice(0, 8)} queued. Review and approve it below.` });
    });
  };

  const handleApprove = (id: string) => {
    if (approveLocked) return;
    void runMutation(async () => {
      const res = await robotApi.approveMotionRequest(id);
      setTargetDirty(false);
      setPoseDirty(false);
      setFeedback({ tone: 'ok', msg: `Command ${id.slice(0, 8)} → ${res.command.lifecycle_state}.` });
      addAppEvent(`Approved motion ${id}.`, 'WEB');
    });
  };

  const handleReject = (id: string) => {
    if (stopLocked) return;
    void runMutation(async () => {
      const res = await robotApi.rejectMotionRequest(id, 'Rejected from Web UI');
      setTargetDirty(false);
      setPoseDirty(false);
      setFeedback({ tone: 'ok', msg: `Command ${id.slice(0, 8)} rejected (${res.command.lifecycle_state}).` });
    });
  };

  const handleCancel = (id: string) => {
    if (stopLocked) return;
    void runMutation(async () => {
      const res = await robotApi.cancelMotionRequest(id, 'Cancelled from Web UI');
      setTargetDirty(false);
      setPoseDirty(false);
      setFeedback({ tone: 'ok', msg: `Command ${id.slice(0, 8)} cancelled (${res.command.lifecycle_state}).` });
    });
  };

  const handleStopMotion = () => {
    if (stopLocked) return;
    void runMutation(async () => {
      const res = await robotApi.stopMockMotion();
      setTargetDirty(false);
      setPoseDirty(false);
      setFeedback({ tone: 'ok', msg: res.message });
      addAppEvent(res.message, 'WEB');
    });
  };

  const mainErr = status.main_error_code ?? 0;
  const subErr = status.sub_error_code ?? 0;
  const hasFault = mainErr !== 0 || subErr !== 0 || Boolean(status.emergency_stop) || Boolean(status.collision_detected);

  const jogSteps = [0.5, 1.0, 2.0, 5.0, 10.0, 15.0, 30.0].filter((s) => s <= maxJogStepDeg);

  return (
    <div className="space-y-4">
      {/* 1. Mode banner */}
      {isMock ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-[#172B43]">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-5 w-5 shrink-0 text-[#087FC1]" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold">Mock Simulation Enabled</h2>
              <p className="text-xs text-[#475569]">Drag any joint slider to preview the translucent target pose in 3D, then request &amp; approve.</p>
            </div>
          </div>
          <Pill tone="info">Safe simulation</Pill>
        </div>
      ) : anyPhysicalUnlocked ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-[#991B1B]">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#DC2626]" />
            <div>
              <h2 className="text-sm font-bold">
                FAIRINO — {unrestrictedLimits ? 'FULL PHYSICAL MOTION UNLOCKED' : 'SUPERVISED MOTION UNLOCKED'}
              </h2>
              <p className="text-xs leading-relaxed">
                Real robot. MoveJ ≤ {maxStepDeg}°, Jog ≤ {maxJogStepDeg}°, speed ≤ {maxSpeedPct}%.
                {physicalMovelUnlocked ? ' MoveL & Cartesian Jog enabled.' : ''}
                {physicalServiceUnlocked ? ' Servo & Error Reset enabled.' : ''} Keep the physical E-Stop within reach.
              </p>
            </div>
          </div>
          <Pill tone={stationaryVerified ? 'ok' : 'err'}>{stationaryVerified ? 'Pre-flight verified' : 'Pre-flight required'}</Pill>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-[#92400E]">
          <div className="flex items-start gap-3">
            <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#D97706]" />
            <div>
              <h2 className="text-sm font-bold text-[#78350F]">FAIRINO — READ ONLY</h2>
              <p className="text-xs leading-relaxed">Physical motion is locked. You can still inspect the 3D view and run the pre-flight check.</p>
            </div>
          </div>
          <Pill tone="warn">Motion locked</Pill>
        </div>
      )}

      {/* 2. Workflow stepper */}
      <ol aria-label="Motion workflow" className="grid grid-cols-2 gap-2 rounded-xl border border-[#E2E8F0] bg-white p-3 shadow-xs sm:grid-cols-4">
        {steps.map((step, idx) => {
          const done = idx < currentStep;
          const current = idx === currentStep;
          return (
            <li key={step.label} className="flex items-center gap-2.5">
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${
                  done
                    ? 'border-[#16A34A] bg-[#16A34A] text-white'
                    : current
                      ? 'border-[#087FC1] bg-[#087FC1] text-white'
                      : 'border-[#CBD5E1] bg-white text-[#94A3B8]'
                }`}
              >
                {done ? <Check className="h-3.5 w-3.5" /> : idx + 1}
              </span>
              <span className="min-w-0">
                <span className={`block truncate text-xs font-bold ${current ? 'text-[#087FC1]' : 'text-[#172B43]'}`}>{step.label}</span>
                <span className="block truncate text-[11px] text-[#64748B]">{step.hint}</span>
              </span>
            </li>
          );
        })}
      </ol>

      {feedback && (
        <div
          role="status"
          className={`rounded-lg border px-3 py-2 text-xs font-medium ${
            feedback.tone === 'ok' ? 'border-emerald-200 bg-emerald-50 text-[#15803D]' : 'border-red-200 bg-red-50 text-[#DC2626]'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {/* 3. Main 2-column workspace: Live 3D Current + Ghost Preview (left) | Controls & Safety (right) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: Live 3D Digital Twin with Ghost Target + Approval Gate */}
        <div className="min-w-0 space-y-4 lg:col-span-7">
          <RobotScene ghostJointsDeg={previewJointsDeg} minHeightClass="h-[460px]" />

          {/* Approval card appears whenever a command is pending or recently executed */}
          {displayCmd && (
            <Card
              title={activeCmd ? 'Review & approve' : 'Last command'}
              actions={<Pill tone={stateTone(displayCmd.lifecycle_state)}>{displayCmd.lifecycle_state}</Pill>}
              className={displayCmd.lifecycle_state === 'pending' ? 'border-amber-300' : ''}
            >
              <div className="space-y-3 text-xs">
                <div>
                  <div className="text-sm font-bold text-[#172B43]">{describeCommand(displayCmd)}</div>
                  <div className="mt-0.5 font-mono text-[11px] text-[#64748B]">
                    {displayCmd.command_type} · speed {displayCmd.requested_speed_pct}% · id {displayCmd.command_id.slice(0, 8)}
                    {displayCmd.sdk_return_code !== null ? ` · rc=${displayCmd.sdk_return_code}` : ''}
                  </div>
                </div>

                {displayCmd.lifecycle_state === 'pending' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
                    <span className="font-medium text-[#92400E]">
                      Verify the target, then approve. Expires in{' '}
                      <strong className="font-mono">{displayCmd.expires_in_sec.toFixed(0)}s</strong>.
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={approveLocked || busy}
                        onClick={() => handleApprove(displayCmd.command_id)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#16A34A] px-4 text-xs font-semibold text-white hover:bg-[#15803D] disabled:cursor-not-allowed disabled:bg-[#CBD5E1]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {isMock ? 'Approve (Mock)' : 'Approve & Execute'}
                      </button>
                      <button type="button" disabled={busy} onClick={() => handleReject(displayCmd.command_id)} className={ghostBtn}>
                        <XCircle className="h-3.5 w-3.5 text-[#DC2626]" />
                        Reject
                      </button>
                      <button type="button" disabled={busy} onClick={() => handleCancel(displayCmd.command_id)} className={`${ghostBtn} text-[#64748B]`}>
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {displayCmd.progress_pct !== null && displayCmd.lifecycle_state !== 'pending' && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-[#64748B]">
                      <span>Progress</span>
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

                {displayCmd.lifecycle_state !== 'pending' && (
                  <div className="text-[11px] text-[#64748B]">
                    Outcome: <span className="font-mono font-semibold text-[#172B43]">{displayCmd.actual_completion_state}</span>
                  </div>
                )}

                {displayCmd.error_message && (
                  <div className="rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-[#DC2626]">
                    {displayCmd.error_code}: {displayCmd.error_message}
                  </div>
                )}

                {displayCmd.interlocks.length > 0 && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setShowInterlocks((v) => !v)}
                      aria-expanded={showInterlocks}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#087FC1] hover:underline"
                    >
                      {showInterlocks ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                      Safety checks ({displayCmd.interlocks.filter((c) => c.passed).length}/{displayCmd.interlocks.length} passed)
                    </button>
                    {showInterlocks && (
                      <div className="mt-1.5 grid grid-cols-1 gap-1 sm:grid-cols-2">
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
                    )}
                  </div>
                )}
              </div>
            </Card>
          )}
        </div>

        {/* Right: Stop & State, Pre-flight, 6-Joint Sliders / Jog / MoveL, Servo & Reset */}
        <div className="min-w-0 space-y-4 lg:col-span-5">
          {/* Compact Stop + Robot State bar */}
          <Card bodyClassName="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <Pill tone={!status.connected || status.enabled === null ? 'muted' : status.enabled ? 'ok' : 'warn'}>
                  Servo: {!status.connected || status.enabled === null ? 'n/a' : status.enabled ? 'ON' : 'OFF'}
                </Pill>
                <Pill tone={!status.connected || status.motion_complete === null ? 'muted' : status.motion_complete ? 'ok' : 'info'}>
                  {!status.connected || status.motion_complete === null ? 'n/a' : status.motion_complete ? 'Idle' : 'Moving'}
                </Pill>
                <Pill tone={!status.connected ? 'muted' : hasFault ? 'err' : 'ok'}>
                  Fault: {!status.connected ? 'n/a' : hasFault ? `${mainErr}/${subErr}` : '0'}
                </Pill>
              </div>
            </div>
            <button
              type="button"
              onClick={handleStopMotion}
              disabled={stopLocked || busy || !status.connected}
              title={stopLocked ? LOCK_TOOLTIP : 'Out-of-band software stop (NOT a physical E-Stop)'}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-red-300 bg-red-50 text-sm font-bold text-[#DC2626] hover:bg-red-100 disabled:cursor-not-allowed disabled:border-[#E2E8F0] disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]"
            >
              <OctagonX className="h-5 w-5" />
              {stopLocked ? 'Software Stop (Locked)' : isMock ? 'Mock Stop' : 'Stop Move'}
            </button>
          </Card>

          {!isMock && (
            <Card
              title="Pre-flight check"
              subtitle="Does not move the robot."
              actions={<Pill tone={stationaryVerified ? 'ok' : 'warn'}>{stationaryVerified ? 'Verified' : 'Not verified'}</Pill>}
              bodyClassName="space-y-3"
            >
              <button
                type="button"
                onClick={handleVerifyStationary}
                disabled={busy || !status.connected}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-[#087FC1] text-xs font-semibold text-white hover:bg-[#076EA8] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B]"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Run Stationary Verification
              </button>
              {stationaryReport && (
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[#64748B]">Stop channel</span>
                    <Pill tone={stationaryReport.stop_channel_ok ? 'ok' : 'err'}>{stationaryReport.stop_channel_ok ? 'OK' : 'Failed'}</Pill>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#64748B]">Telemetry</span>
                    <Pill tone={stationaryReport.cnde_liveliness === 'live' ? 'ok' : 'warn'}>{stationaryReport.cnde_liveliness}</Pill>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#64748B]">Euler check</span>
                    <Pill tone={stationaryReport.euler_check?.verified ? 'ok' : 'warn'}>
                      {stationaryReport.euler_check?.verified ? 'Matched' : 'Not matched'}
                    </Pill>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowPreflightDetails((v) => !v)}
                    aria-expanded={showPreflightDetails}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#087FC1] hover:underline"
                  >
                    {showPreflightDetails ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                    Technical details
                  </button>
                  {showPreflightDetails && (
                    <dl className="space-y-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 font-mono text-[11px] text-[#172B43]">
                      <div>
                        <dt className="text-[#64748B]">Stop channel (TCP 8080)</dt>
                        <dd>{stationaryReport.stop_note}</dd>
                      </div>
                      <div>
                        <dt className="text-[#64748B]">Euler check</dt>
                        <dd>{stationaryReport.euler_check?.note ?? 'Unavailable'}</dd>
                      </div>
                      <div>
                        <dt className="text-[#64748B]">Soft limits</dt>
                        <dd>{stationaryReport.limit_note}</dd>
                      </div>
                      <div>
                        <dt className="text-[#64748B]">ForwardKin</dt>
                        <dd>{stationaryReport.fk_note}</dd>
                      </div>
                    </dl>
                  )}
                </div>
              )}
            </Card>
          )}

          {/* Control Card: Joint Sliders / Jog / Cartesian MoveL */}
          <Card
            title="Control"
            actions={
              <Segmented
                ariaLabel="Control mode"
                value={controlTab}
                onChange={(next) => {
                  setControlTab(next);
                  setJogHoverPreview(null);
                }}
                options={[
                  { id: 'movej', label: 'Joint sliders' },
                  { id: 'jog', label: 'Jog joint' },
                  ...(physicalMovelUnlocked ? [{ id: 'movel' as const, label: 'MoveL' }] : []),
                ]}
              />
            }
          >
            {controlTab === 'movej' && (
              <form onSubmit={handleRequestMoveJ} className="space-y-3.5">
                <div className="space-y-2.5">
                  {targetJoints.map((val, idx) => {
                    const [minLim, maxLim] = jointLimits[idx];
                    const current = status.connected ? status.joints_deg?.[idx] : undefined;
                    const parsedVal = val !== '' && Number.isFinite(Number(val)) ? Number(val) : (current ?? 0);
                    const delta = current !== undefined ? parsedVal - current : null;
                    const exceeds = !isMock && delta !== null && Math.abs(delta) > maxStepDeg;
                    const sliderMin = !fullSliderRange && current !== undefined ? Math.max(minLim, Number((current - maxStepDeg).toFixed(1))) : minLim;
                    const sliderMax = !fullSliderRange && current !== undefined ? Math.min(maxLim, Number((current + maxStepDeg).toFixed(1))) : maxLim;
                    const sliderVal = Math.min(sliderMax, Math.max(sliderMin, parsedVal));
                    const nudge = Math.min(5, maxStepDeg);

                    return (
                      <div key={idx} className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="inline-flex h-5 w-7 items-center justify-center rounded bg-[#172B43] font-mono text-[11px] font-bold text-white">
                              J{idx + 1}
                            </span>
                            <span className="font-mono text-[11px] tabular-nums text-[#64748B]">
                              Cur {current !== undefined ? `${current.toFixed(1)}°` : '--'}
                            </span>
                            {delta !== null && Math.abs(delta) > 0.05 && (
                              <span
                                className={`font-mono text-[11px] font-semibold tabular-nums ${
                                  exceeds ? 'text-[#DC2626]' : 'text-[#087FC1]'
                                }`}
                              >
                                ({delta >= 0 ? '+' : ''}
                                {delta.toFixed(1)}°)
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={movejLocked}
                              onClick={() => handleNudgeTarget(idx, -nudge)}
                              aria-label={`Nudge target J${idx + 1} minus`}
                              className="h-6 rounded border border-[#E2E8F0] bg-white px-1.5 font-mono text-[10px] font-semibold text-[#087FC1] hover:bg-sky-50 disabled:text-[#CBD5E1]"
                            >
                              −{nudge}°
                            </button>
                            <input
                              type="number"
                              step="0.1"
                              value={val}
                              disabled={movejLocked}
                              onChange={(e) => {
                                const next = [...targetJoints];
                                next[idx] = e.target.value;
                                setTargetDirty(true);
                                setTargetJoints(next);
                              }}
                              aria-label={`Target J${idx + 1}`}
                              className={`${inputBase} h-6 w-16 px-1.5 py-0`}
                            />
                            <button
                              type="button"
                              disabled={movejLocked}
                              onClick={() => handleNudgeTarget(idx, nudge)}
                              aria-label={`Nudge target J${idx + 1} plus`}
                              className="h-6 rounded border border-[#E2E8F0] bg-white px-1.5 font-mono text-[10px] font-semibold text-[#087FC1] hover:bg-sky-50 disabled:text-[#CBD5E1]"
                            >
                              +{nudge}°
                            </button>
                          </div>
                        </div>

                        <div className="mt-1.5 flex items-center gap-2">
                          <span className="w-9 font-mono text-[10px] tabular-nums text-[#94A3B8]">{sliderMin}°</span>
                          <input
                            type="range"
                            min={sliderMin}
                            max={sliderMax}
                            step={fullSliderRange ? 0.5 : 0.1}
                            value={sliderVal}
                            disabled={movejLocked}
                            onChange={(e) => {
                              const next = [...targetJoints];
                              next[idx] = Number(e.target.value).toFixed(1);
                              setTargetDirty(true);
                              setTargetJoints(next);
                            }}
                            aria-label={`Slider J${idx + 1}`}
                            className="h-1.5 flex-1 cursor-pointer accent-[#087FC1] disabled:cursor-not-allowed disabled:opacity-50"
                          />
                          <span className="w-9 text-right font-mono text-[10px] tabular-nums text-[#94A3B8]">{sliderMax}°</span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {!isMock &&
                  targetJoints.some((v, i) => {
                    const cur = status.joints_deg?.[i];
                    return cur !== undefined && v !== '' && Math.abs(Number(v) - cur) > maxStepDeg;
                  }) && (
                    <p className="rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-[11px] font-medium text-[#DC2626]">
                      One or more joints change by more than {maxStepDeg}°. The backend will reject this request.
                    </p>
                  )}

                {/* Speed Override */}
                <div className="flex items-center justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                  <span className="text-xs font-semibold text-[#475569]">Speed (≤ {maxSpeedPct}%)</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min="1"
                      max={maxSpeedPct}
                      step="1"
                      value={Math.min(Number(speedPct) || 1, maxSpeedPct)}
                      disabled={movejLocked && jogLocked}
                      onChange={(e) => setSpeedPct(e.target.value)}
                      aria-label="Speed slider"
                      className="w-28 accent-[#087FC1]"
                    />
                    <input
                      type="number"
                      min="1"
                      max={maxSpeedPct}
                      step="1"
                      value={speedPct}
                      disabled={movejLocked && jogLocked}
                      onChange={(e) => setSpeedPct(e.target.value)}
                      aria-label="Speed percentage"
                      className={`${inputBase} h-7 w-14`}
                    />
                    <span className="text-xs text-[#64748B]">%</span>
                  </div>
                </div>

                {/* Preset & Submit Row */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {isMock && (
                      <>
                        <button type="button" onClick={handleLoadDemoPose} className={ghostBtn}>
                          Demo pose
                        </button>
                        <button
                          type="button"
                          onClick={handleRequestHome}
                          disabled={busy || !status.connected || Boolean(activeCmd)}
                          title="Mock simulation Home [0,-30,60,0,45,0] (not real FR5 Home)"
                          className={ghostBtn}
                        >
                          <Home className="h-3.5 w-3.5" />
                          Home
                        </button>
                      </>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={Boolean(movejBlock) || busy}
                    title={movejBlock ? LOCK_TOOLTIP : undefined}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#087FC1] px-4 text-xs font-semibold text-white hover:bg-[#076EA8] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B]"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {isMock ? 'Request Mock MoveJ' : 'Request Supervised MoveJ'}
                  </button>
                </div>

                {movejBlock && (
                  <p className="flex items-center gap-1.5 text-xs font-medium text-[#B45309]">
                    <Lock className="h-3.5 w-3.5" />
                    {movejBlock}
                  </p>
                )}
              </form>
            )}

            {controlTab === 'jog' && (
              <div className="space-y-3.5">
                {physicalMovelUnlocked && (
                  <div>
                    <span className="mb-1 block text-[11px] font-semibold text-[#64748B]">Jog Frame</span>
                    <div className="flex flex-wrap gap-1">
                      {(['joint', 'base', 'tool', 'workobject'] as const).map((frame) => (
                        <button
                          key={frame}
                          type="button"
                          onClick={() => {
                            setJogFrame(frame);
                            setJogHoverPreview(null);
                          }}
                          className={`h-7 rounded-md border px-2.5 text-xs font-semibold capitalize ${
                            jogFrame === frame
                              ? 'border-[#087FC1] bg-sky-50 text-[#087FC1]'
                              : 'border-[#E2E8F0] bg-white text-[#64748B] hover:bg-[#F8FAFC]'
                          }`}
                        >
                          {frame}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <span className="mb-1 block text-[11px] font-semibold text-[#64748B]">
                      Step size (max {maxJogStepDeg}
                      {jogFrame === 'joint' ? '°' : ' mm/°'})
                    </span>
                    <div className="flex flex-wrap gap-1">
                      {jogSteps.map((stepVal) => (
                        <button
                          key={stepVal}
                          type="button"
                          disabled={jogLocked}
                          onClick={() => setJogStepDeg(stepVal)}
                          aria-pressed={jogStepDeg === stepVal}
                          className={`h-8 rounded-lg border px-2.5 font-mono text-xs font-semibold disabled:opacity-50 ${
                            jogStepDeg === stepVal
                              ? 'border-[#087FC1] bg-sky-50 text-[#087FC1]'
                              : 'border-[#E2E8F0] bg-white text-[#64748B] hover:bg-[#F8FAFC]'
                          }`}
                        >
                          {stepVal}
                          {jogFrame === 'joint' ? '°' : ''}
                        </button>
                      ))}
                    </div>
                  </div>
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-semibold text-[#64748B]">Speed (≤ {maxSpeedPct}%)</span>
                    <input
                      type="number"
                      min="1"
                      max={maxSpeedPct}
                      step="1"
                      value={speedPct}
                      disabled={jogLocked}
                      onChange={(e) => setSpeedPct(e.target.value)}
                      aria-label="Jog speed percentage"
                      className={`${inputBase} h-8 w-20`}
                    />
                  </label>
                </div>

                <div className="space-y-2">
                  {[1, 2, 3, 4, 5, 6].map((axis) => {
                    const isJointFrame = !physicalMovelUnlocked || jogFrame === 'joint';
                    const axisLabel = isJointFrame ? `J${axis}` : CARTESIAN_SHORT[axis - 1];
                    const cur = status.connected ? (isJointFrame ? status.joints_deg?.[axis - 1] : status.tcp_mm_deg?.[axis - 1]) : undefined;
                    const unit = isJointFrame || axis >= 4 ? '°' : 'mm';
                    return (
                      <div key={axis} className="flex items-center justify-between rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex h-5 w-8 items-center justify-center rounded bg-[#172B43] font-mono text-[11px] font-bold text-white">
                            {axisLabel}
                          </span>
                          <span className="font-mono text-xs tabular-nums text-[#475569]">
                            {cur !== undefined ? `${cur.toFixed(2)}${unit}` : '--'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={Boolean(jogBlock) || busy}
                            onMouseEnter={() => isJointFrame && setJogHoverPreview({ axis, dir: -1 })}
                            onMouseLeave={() => setJogHoverPreview(null)}
                            onClick={() => handleRequestJog(axis, -1)}
                            aria-label={`Jog ${axisLabel} minus`}
                            title={jogBlock ? LOCK_TOOLTIP : `Queue Jog ${axisLabel} −${jogStepDeg}${unit}`}
                            className="h-8 min-w-14 rounded-md border border-[#E2E8F0] bg-white px-2.5 font-mono text-xs font-bold text-[#172B43] hover:bg-sky-50 hover:text-[#087FC1] disabled:cursor-not-allowed disabled:text-[#94A3B8]"
                          >
                            −{jogStepDeg}
                            {unit}
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(jogBlock) || busy}
                            onMouseEnter={() => isJointFrame && setJogHoverPreview({ axis, dir: 1 })}
                            onMouseLeave={() => setJogHoverPreview(null)}
                            onClick={() => handleRequestJog(axis, 1)}
                            aria-label={`Jog ${axisLabel} plus`}
                            title={jogBlock ? LOCK_TOOLTIP : `Queue Jog ${axisLabel} +${jogStepDeg}${unit}`}
                            className="h-8 min-w-14 rounded-md border border-[#E2E8F0] bg-white px-2.5 font-mono text-xs font-bold text-[#172B43] hover:bg-sky-50 hover:text-[#087FC1] disabled:cursor-not-allowed disabled:text-[#94A3B8]"
                          >
                            +{jogStepDeg}
                            {unit}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {jogBlock ? (
                  <p className="flex items-center gap-1.5 text-xs font-medium text-[#B45309]">
                    <Lock className="h-3.5 w-3.5" />
                    {jogBlock}
                  </p>
                ) : (
                  <p className="text-xs text-[#64748B]">Each click queues one bounded step for approval.</p>
                )}
              </div>
            )}

            {controlTab === 'movel' && (
              <form onSubmit={handleRequestMoveL} className="space-y-3.5">
                <div className="grid grid-cols-2 gap-2">
                  {CARTESIAN_LABELS.map((label, idx) => (
                    <label key={label} className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5">
                      <span className="block text-[10px] font-semibold text-[#64748B]">{label}</span>
                      <input
                        type="number"
                        step="0.1"
                        value={targetPose[idx]}
                        disabled={movelLocked}
                        onChange={(e) => {
                          const next = [...targetPose];
                          next[idx] = e.target.value;
                          setPoseDirty(true);
                          setTargetPose(next);
                        }}
                        aria-label={`Target ${CARTESIAN_SHORT[idx]}`}
                        className="mt-0.5 w-full bg-transparent font-mono text-xs font-bold text-[#172B43] focus:outline-none disabled:text-[#94A3B8]"
                      />
                    </label>
                  ))}
                </div>

                <div className="flex items-center justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
                  <span className="text-xs font-semibold text-[#475569]">Speed (≤ {maxSpeedPct}%)</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min="1"
                      max={maxSpeedPct}
                      step="1"
                      value={Math.min(Number(speedPct) || 1, maxSpeedPct)}
                      disabled={movelLocked}
                      onChange={(e) => setSpeedPct(e.target.value)}
                      className="w-28 accent-[#087FC1]"
                    />
                    <input
                      type="number"
                      min="1"
                      max={maxSpeedPct}
                      step="1"
                      value={speedPct}
                      disabled={movelLocked}
                      onChange={(e) => setSpeedPct(e.target.value)}
                      className={`${inputBase} h-7 w-14`}
                    />
                    <span className="text-xs text-[#64748B]">%</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="submit"
                    disabled={Boolean(movelBlock) || busy}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#087FC1] px-4 text-xs font-semibold text-white hover:bg-[#076EA8] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B]"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Request MoveL
                  </button>
                </div>

                {movelBlock && (
                  <p className="flex items-center gap-1.5 text-xs font-medium text-[#B45309]">
                    <Lock className="h-3.5 w-3.5" />
                    {movelBlock}
                  </p>
                )}
              </form>
            )}
          </Card>

          {/* Service & Cartesian Controls (unlocked when opted in, locked otherwise) */}
          <Card
            title={physicalServiceUnlocked || physicalMovelUnlocked ? 'Servo, Error & Cartesian Controls' : 'Not available yet'}
            subtitle={
              physicalServiceUnlocked || physicalMovelUnlocked
                ? 'Actions queue for operator approval before executing on the FR5 controller.'
                : 'Locked until local config opt-in is enabled.'
            }
            bodyClassName="flex flex-wrap gap-1.5"
          >
            <button
              type="button"
              disabled={serviceLocked || busy || !status.connected || Boolean(activeCmd) || (requireStat && !stationaryVerified)}
              onClick={() => handleRequestServiceCommand('enable')}
              title={serviceLocked ? SUBSYSTEM_LOCK_TOOLTIP : 'Queue RobotEnable(1) for approval'}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2.5 text-[11px] font-semibold text-[#172B43] hover:bg-emerald-50 hover:text-[#15803D] disabled:cursor-not-allowed disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]"
            >
              <Power className="h-3 w-3" />
              Enable Servo
            </button>
            <button
              type="button"
              disabled={serviceLocked || busy || !status.connected || Boolean(activeCmd)}
              onClick={() => handleRequestServiceCommand('disable')}
              title={serviceLocked ? SUBSYSTEM_LOCK_TOOLTIP : 'Queue RobotEnable(0) for approval'}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2.5 text-[11px] font-semibold text-[#172B43] hover:bg-amber-50 hover:text-[#B45309] disabled:cursor-not-allowed disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]"
            >
              <Power className="h-3 w-3" />
              Disable Servo
            </button>
            <button
              type="button"
              disabled={movelLocked}
              onClick={() => setControlTab('movel')}
              title={movelLocked ? SUBSYSTEM_LOCK_TOOLTIP : 'Open Cartesian MoveL control tab'}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2.5 text-[11px] font-semibold text-[#172B43] hover:bg-sky-50 hover:text-[#087FC1] disabled:cursor-not-allowed disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]"
            >
              {movelLocked ? <Lock className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              Cartesian MoveL
            </button>
            <button
              type="button"
              disabled={jogLocked || !physicalMovelUnlocked}
              onClick={() => {
                setControlTab('jog');
                setJogFrame('base');
              }}
              title={jogLocked || !physicalMovelUnlocked ? SUBSYSTEM_LOCK_TOOLTIP : 'Open Cartesian Jog (Base frame)'}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2.5 text-[11px] font-semibold text-[#172B43] hover:bg-sky-50 hover:text-[#087FC1] disabled:cursor-not-allowed disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]"
            >
              {jogLocked || !physicalMovelUnlocked ? <Lock className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              Cartesian Jog +/-
            </button>
            <button
              type="button"
              disabled={serviceLocked || busy || !status.connected || Boolean(activeCmd)}
              onClick={() => handleRequestServiceCommand('reset_error')}
              title={serviceLocked ? SUBSYSTEM_LOCK_TOOLTIP : 'Queue ResetAllError() for approval'}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2.5 text-[11px] font-semibold text-[#172B43] hover:bg-sky-50 hover:text-[#087FC1] disabled:cursor-not-allowed disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]"
            >
              {serviceLocked ? <Lock className="h-3 w-3" /> : <Wrench className="h-3 w-3" />}
              Reset Error
            </button>
          </Card>
        </div>
      </div>

      {/* 4. Collapsible Details */}
      <section className="rounded-xl border border-[#E2E8F0] bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div>
            <h2 className="text-sm font-bold text-[#172B43]">Details</h2>
            <p className="text-xs text-[#64748B]">Limits, TCP pose and command history. Open only when needed.</p>
          </div>
          <div className="flex gap-1" role="group" aria-label="Detail sections">
            {(
              [
                { id: 'limits', label: 'Safety limits' },
                { id: 'tcp', label: 'TCP pose' },
                { id: 'history', label: `History (${motionState?.history.length ?? 0})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={detailsTab === t.id}
                onClick={() => setDetailsTab((cur) => (cur === t.id ? null : t.id))}
                className={`h-8 rounded-lg border px-3 text-xs font-semibold ${
                  detailsTab === t.id
                    ? 'border-[#087FC1] bg-sky-50 text-[#087FC1]'
                    : 'border-[#E2E8F0] bg-white text-[#64748B] hover:bg-[#F8FAFC]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {detailsTab && (
          <div className="border-t border-[#F1F5F9] p-4">
            {detailsTab === 'limits' && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="divide-y divide-[#F1F5F9] rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs">
                  {[
                    ['Driver', caps?.driver ?? status.driver],
                    ['Physical MoveJ', physicalMovejUnlocked ? 'Unlocked' : 'Locked'],
                    ['Physical Jog', physicalJogUnlocked ? 'Unlocked' : 'Locked'],
                    ['Physical MoveL / Cart Jog', physicalMovelUnlocked ? 'Unlocked' : 'Locked'],
                    ['Servo & Error Reset', physicalServiceUnlocked ? 'Unlocked' : 'Locked'],
                    ['Unrestricted Limits', unrestrictedLimits ? 'Yes' : 'No'],
                    ['Pre-flight verified', stationaryVerified ? 'Yes' : 'No'],
                    ['Euler convention verified', caps?.euler_convention_verified ? 'Yes' : 'No'],
                    ['Max step (MoveJ / Jog / Teach)', `${maxStepDeg}° / ${maxJogStepDeg}° / ${caps?.max_teach_step_deg ?? 15}°`],
                    ['Max speed', `${maxSpeedPct}%`],
                  ].map(([k, v]) => (
                    <div key={k} className="flex justify-between py-1.5">
                      <span className="text-[#64748B]">{k}</span>
                      <span className="font-mono font-semibold text-[#172B43]">{v}</span>
                    </div>
                  ))}
                </div>
                <div className="text-xs">
                  <h3 className="mb-1.5 font-semibold text-[#172B43]">Why is motion locked?</h3>
                  {caps?.blocked_reasons && caps.blocked_reasons.length > 0 ? (
                    <ul className="list-disc space-y-0.5 pl-4 text-[#475569]">
                      {caps.blocked_reasons.map((reason, idx) => (
                        <li key={idx}>{reason}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[#64748B]">{isMock ? 'Simulation mode has no physical locks.' : 'No blocking reasons reported.'}</p>
                  )}
                  {!isMock && <p className="mt-2 text-[#64748B]">{LOCK_TOOLTIP}</p>}
                </div>
              </div>
            )}

            {detailsTab === 'tcp' && <TcpPosePanel />}

            {detailsTab === 'history' &&
              (!motionState || motionState.history.length === 0 ? (
                <p className="text-xs text-[#64748B]">No completed, cancelled, or failed motion commands recorded yet.</p>
              ) : (
                <div className="max-h-56 overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                        <th className="py-1.5 pr-2 font-semibold">Command</th>
                        <th className="py-1.5 pr-2 font-semibold">Status</th>
                        <th className="py-1.5 pr-2 font-semibold">Outcome</th>
                        <th className="py-1.5 font-semibold">Speed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {motionState.history.map((item) => (
                        <tr key={item.command_id}>
                          <td className="py-1.5 pr-2">
                            <div className="font-semibold text-[#172B43]">{describeCommand(item)}</div>
                            <div className="font-mono text-[10px] text-[#94A3B8]">{item.command_id.slice(0, 8)}</div>
                          </td>
                          <td className="py-1.5 pr-2">
                            <Pill tone={stateTone(item.lifecycle_state)}>{item.lifecycle_state}</Pill>
                          </td>
                          <td className="py-1.5 pr-2 font-mono text-[11px] text-[#64748B]">{item.actual_completion_state}</td>
                          <td className="py-1.5 font-mono text-[11px]">{item.requested_speed_pct}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
          </div>
        )}
      </section>
    </div>
  );
};
