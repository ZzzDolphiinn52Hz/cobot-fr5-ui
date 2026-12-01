import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Home,
  Layers,
  Lock,
  OctagonX,
  Play,
  Power,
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
import { ForceSensorPanel } from '../components/telemetry/ForceSensorPanel';
import { TcpPosePanel } from '../components/telemetry/TcpPosePanel';
import { Pill } from '../components/ui/Card';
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
type DetailsTab = 'limits' | 'tcp' | 'force' | 'history';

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

function formatTitle(val: string | null | undefined, fallback: string): string {
  if (!val) return fallback;
  return val.charAt(0).toUpperCase() + val.slice(1);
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
  if (c.command_type === 'set_gripper') return `Gripper → ${t.gripper_pos_pct ?? 0}%`;
  if (c.command_type === 'activate_gripper') return `Activate Gripper (ID ${t.gripper_index ?? 2})`;
  if (c.command_type === 'reset_gripper') return `Reset Gripper (ID ${t.gripper_index ?? 2})`;
  if (c.command_type === 'move_home') return 'Move to Mock Home pose';
  return c.command_type;
}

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
  const [gripperIndex, setGripperIndex] = useState<number>(2);
  const [gripperPosPct, setGripperPosPct] = useState<number>(0);
  const [gripperForcePct, setGripperForcePct] = useState<number>(50);
  const [jogStepDeg, setJogStepDeg] = useState<number>(1.0);
  const [jogFrame, setJogFrame] = useState<JogFrame>('joint');
  const [jogHoverPreview, setJogHoverPreview] = useState<{ axis: number; dir: -1 | 1 } | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; msg: string } | null>(null);
  const [controlTab, setControlTab] = useState<ControlTab>('movej');
  const [detailsTab, setDetailsTab] = useState<DetailsTab | null>(null);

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
  const gripperLocked = !isMock && !physicalServiceUnlocked;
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
    if (!backendReachable) return 'Backend unavailable. Motion status will refresh after reconnect.';
    if (!status.connected) return 'Connect to the robot first.';
    if (activeCmd?.command_type === 'set_gripper' && activeCmd.lifecycle_state === 'executing') {
      return 'Waiting for gripper completion feedback.';
    }
    if (activeCmd) return 'Another command is in progress.';
    if (kind === 'movel' && isMock) return 'Cartesian MoveL is available on physical FAIRINO only.';
    if (!isMock) {
      const unlocked = kind === 'movej' ? physicalMovejUnlocked : kind === 'jog' ? physicalJogUnlocked : physicalMovelUnlocked;
      if (!unlocked) {
        const label = kind === 'movej' ? 'MoveJ' : kind === 'jog' ? 'Jog' : 'MoveL';
        return `Physical ${label} is disabled in the local configuration.`;
      }
      if (requireStat && !stationaryVerified) return 'Run Stationary Verification first.';
    }
    return null;
  };
  const movejBlock = blockReason('movej');
  const jogBlock = blockReason('jog');
  const movelBlock = blockReason('movel');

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
        msg: `MoveJ ${res.command.command_id.slice(0, 8)} queued — review & approve below.`,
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
        msg: `MoveL ${res.command.command_id.slice(0, 8)} queued — review & approve below.`,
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
      await robotApi.createMotionRequest({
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
        msg: `Jog (${activeFrame}) ${label} ${direction > 0 ? '+' : '−'}${step} queued.`,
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
      if (commandType === 'reset_error') {
        const exec = await robotApi.approveMotionRequest(res.command.command_id);
        setFeedback({ tone: 'ok', msg: `Controller error reset (${exec.command.lifecycle_state}).` });
        addAppEvent(`Executed reset_error (${exec.command.lifecycle_state}).`, 'WEB');
      } else {
        setFeedback({ tone: 'ok', msg: `Service command ${commandType} queued for approval.` });
        addAppEvent(`Queued ${commandType} ${res.command.command_id}.`, 'WEB');
      }
    });
  };

  const handleGripperAction = (action: 'activate_gripper' | 'reset_gripper') => {
    if (gripperLocked || busy || !status.connected || Boolean(activeCmd)) return;
    void runMutation(async () => {
      const res = await robotApi.createMotionRequest({
        command_type: action,
        command_source: 'web_ui',
        requested_speed_pct: 50,
        target: { gripper_index: gripperIndex },
      });
      const exec = await robotApi.approveMotionRequest(res.command.command_id);
      setFeedback({
        tone: 'ok',
        msg: `${action === 'activate_gripper' ? 'Gripper activated' : 'Gripper reset'} (ID ${gripperIndex}, ${exec.command.lifecycle_state}).`,
      });
    });
  };

  const handleMoveGripper = (posPct: number) => {
    if (gripperLocked || busy || !status.connected || Boolean(activeCmd)) return;
    const clamped = Math.max(0, Math.min(100, Math.round(posPct)));
    const force = Math.max(1, Math.min(100, Math.round(gripperForcePct)));
    setGripperPosPct(clamped);
    void runMutation(async () => {
      const res = await robotApi.createMotionRequest({
        command_type: 'set_gripper',
        command_source: 'web_ui',
        requested_speed_pct: 50,
        target: { gripper_index: gripperIndex, gripper_pos_pct: clamped, gripper_force_pct: force },
      });
      const { command } = await robotApi.approveMotionRequest(res.command.command_id);
      const accepted = command.lifecycle_state === 'executing' || command.lifecycle_state === 'completed';
      setFeedback({
        tone: accepted ? 'ok' : 'err',
        msg: accepted
          ? `Gripper ID ${gripperIndex} → ${clamped}% requested. See the live command status below.`
          : command.error_message || `Gripper command ended with status: ${command.lifecycle_state}.`,
      });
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
      setFeedback({ tone: 'ok', msg: `Mock Home ${res.command.command_id.slice(0, 8)} queued.` });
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
      await robotApi.rejectMotionRequest(id, 'Rejected from Web UI');
      setTargetDirty(false);
      setPoseDirty(false);
      setFeedback({ tone: 'ok', msg: `Command ${id.slice(0, 8)} rejected.` });
    });
  };

  const handleCancel = (id: string) => {
    if (stopLocked) return;
    void runMutation(async () => {
      await robotApi.cancelMotionRequest(id, 'Cancelled from Web UI');
      setTargetDirty(false);
      setPoseDirty(false);
      setFeedback({ tone: 'ok', msg: `Command ${id.slice(0, 8)} cancelled.` });
    });
  };

  const handleStopMotion = () => {
    if (stopLocked) return;
    void runMutation(async () => {
      const res = await robotApi.stopMockMotion();
      setTargetDirty(false);
      setPoseDirty(false);
      setFeedback({ tone: res.outcome === 'unknown' ? 'err' : 'ok', msg: res.message });
      addAppEvent(res.message, 'WEB');
    });
  };

  const mainErr = status.main_error_code ?? 0;
  const subErr = status.sub_error_code ?? 0;
  const hasFault = mainErr !== 0 || subErr !== 0 || Boolean(status.emergency_stop) || Boolean(status.collision_detected);
  const robotStateLabel = !status.connected ? 'Offline' : formatTitle(status.robot_state ?? status.program_state, 'Unknown');
  const robotModeLabel = !status.connected ? '—' : formatTitle(status.robot_mode, 'Unknown');
  const jogSteps = [0.5, 1.0, 2.0, 5.0, 10.0, 15.0, 30.0].filter((s) => s <= maxJogStepDeg);
  const speedPresets = [5, 10, 20, 30, 50, 75, 100].filter((v) => v <= maxSpeedPct);

  return (
    <div className="space-y-4">
      {/* 1. Clean Robot Status Bar (matches Mockup 2) */}
      <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-[#172B43]">Robot Status</h2>
            <Pill tone={isMock ? 'info' : anyPhysicalUnlocked ? 'err' : 'warn'}>
              {isMock
                ? 'Mock Simulation Enabled'
                : anyPhysicalUnlocked
                  ? 'FAIRINO — LIVE'
                  : 'FAIRINO — READ ONLY'}
            </Pill>
            {hasFault && (
              <Pill tone="err">
                <Activity className="h-3 w-3" />
                Fault {mainErr}/{subErr}
              </Pill>
            )}
          </div>

          {!isMock && (
            <button
              type="button"
              onClick={handleVerifyStationary}
              disabled={busy || !status.connected}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                stationaryVerified
                  ? 'border border-emerald-200 bg-emerald-50 text-[#15803D] hover:bg-emerald-100'
                  : 'bg-[#087FC1] text-white hover:bg-[#076EA8] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B]'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {stationaryVerified ? 'Pre-flight Verified' : 'Run Stationary Verification'}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex items-center gap-3 rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] px-4 py-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-[#172B43] shadow-2xs ring-1 ring-[#E2E8F0]">
              <Cpu className="h-4 w-4" />
            </div>
            <div>
              <div className="text-[11px] font-medium text-[#64748B]">Robot state</div>
              <div className="text-sm font-bold text-[#172B43]">{robotStateLabel}</div>
            </div>
          </div>

          <div className="flex items-center gap-3 rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] px-4 py-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-[#172B43] shadow-2xs ring-1 ring-[#E2E8F0]">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <div className="text-[11px] font-medium text-[#64748B]">Robot mode</div>
              <div className="text-sm font-bold text-[#087FC1]">{robotModeLabel}</div>
            </div>
          </div>
        </div>
      </section>

      {feedback && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-2.5 text-xs font-medium ${
            feedback.tone === 'ok' ? 'border-emerald-200 bg-emerald-50 text-[#15803D]' : 'border-red-200 bg-red-50 text-[#DC2626]'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {/* 2. Main 2-Column Split: Digital Twin (left) | Sliders, Jog, MoveL & Gripper (right) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: Digital Twin + Approval Strip */}
        <div className="min-w-0 space-y-4 lg:col-span-6">
          <RobotScene ghostJointsDeg={previewJointsDeg} minHeightClass="h-[460px]" />

          {displayCmd && (
            <section
              className={`rounded-xl border bg-white p-4 shadow-xs ${
                displayCmd.lifecycle_state === 'pending' ? 'border-amber-300' : 'border-[#E2E8F0]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-[#172B43]">{describeCommand(displayCmd)}</div>
                  <div className="font-mono text-[11px] text-[#64748B]">
                    speed {displayCmd.requested_speed_pct}% · id {displayCmd.command_id.slice(0, 8)}
                    {displayCmd.sdk_return_code !== null ? ` · rc=${displayCmd.sdk_return_code}` : ''}
                  </div>
                </div>
                <Pill tone={stateTone(displayCmd.lifecycle_state)}>{displayCmd.lifecycle_state}</Pill>
              </div>

              {displayCmd.lifecycle_state === 'pending' && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs">
                  <span className="font-medium text-[#92400E]">
                    Confirm 3D ghost target · expires in <strong className="font-mono">{displayCmd.expires_in_sec.toFixed(0)}s</strong>
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      disabled={approveLocked || busy}
                      onClick={() => handleApprove(displayCmd.command_id)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#16A34A] px-3 text-xs font-semibold text-white hover:bg-[#15803D] disabled:bg-[#CBD5E1]"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {isMock ? 'Approve (Mock)' : 'Approve & Execute'}
                    </button>
                    <button type="button" disabled={busy} onClick={() => handleReject(displayCmd.command_id)} className={ghostBtn}>
                      <XCircle className="h-3.5 w-3.5 text-[#DC2626]" />
                      Reject
                    </button>
                    <button type="button" disabled={busy} onClick={() => handleCancel(displayCmd.command_id)} className={ghostBtn}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {displayCmd.progress_pct !== null && displayCmd.lifecycle_state !== 'pending' && (
                <div className="mt-3 space-y-1">
                  <div className="flex justify-between text-[11px] text-[#64748B]">
                    <span>Progress</span>
                    <span className="font-mono font-semibold text-[#087FC1]">{displayCmd.progress_pct.toFixed(1)}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                    <div
                      className="h-full rounded-full bg-[#087FC1] transition-[width] duration-100"
                      style={{ width: `${Math.min(100, Math.max(0, displayCmd.progress_pct))}%` }}
                    />
                  </div>
                </div>
              )}

              {displayCmd.error_message && (
                <div className="mt-2.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs text-[#DC2626]">
                  {displayCmd.error_code}: {displayCmd.error_message}
                </div>
              )}
            </section>
          )}
        </div>

        {/* Right: Clean Unified Control Panel (matches Mockup 2) */}
        <div className="min-w-0 space-y-4 lg:col-span-6">
          <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
            {/* Top Tabs + Speed Selector */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div role="tablist" aria-label="Control mode" className="inline-flex rounded-lg bg-[#F1F5F9] p-1">
                {(
                  [
                    { id: 'movej', label: 'Joint Sliders' },
                    { id: 'jog', label: 'Jog joint' },
                    ...(physicalMovelUnlocked ? [{ id: 'movel' as const, label: 'MoveL' }] : []),
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={controlTab === tab.id}
                    onClick={() => {
                      setControlTab(tab.id);
                      setJogHoverPreview(null);
                    }}
                    className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                      controlTab === tab.id
                        ? 'bg-[#087FC1] text-white shadow-xs'
                        : 'text-[#475569] hover:text-[#172B43]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-[#64748B]">Speed</span>
                <select
                  aria-label="Speed preset"
                  value={speedPresets.includes(Number(speedPct)) ? speedPct : String(speedPresets[0] ?? 10)}
                  disabled={movejLocked && jogLocked}
                  onChange={(e) => setSpeedPct(e.target.value)}
                  className="h-8 rounded-lg border border-[#E2E8F0] bg-white px-2.5 font-mono text-xs font-semibold text-[#172B43] focus:border-[#087FC1] focus:outline-none disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]"
                >
                  {speedPresets.map((v) => (
                    <option key={v} value={String(v)}>
                      {v}%
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Tab 1: Clean 6-Joint Sliders (Mockup 2 style) */}
            {controlTab === 'movej' && (
              <form onSubmit={handleRequestMoveJ} className="space-y-4">
                <div className="space-y-3">
                  {targetJoints.map((val, idx) => {
                    const [minLim, maxLim] = jointLimits[idx];
                    const current = status.connected ? status.joints_deg?.[idx] : undefined;
                    const parsedVal = val !== '' && Number.isFinite(Number(val)) ? Number(val) : (current ?? 0);
                    const sliderMin =
                      !fullSliderRange && current !== undefined ? Math.max(minLim, Number((current - maxStepDeg).toFixed(1))) : minLim;
                    const sliderMax =
                      !fullSliderRange && current !== undefined ? Math.min(maxLim, Number((current + maxStepDeg).toFixed(1))) : maxLim;
                    const sliderVal = Math.min(sliderMax, Math.max(sliderMin, parsedVal));
                    const nudge = Math.min(5, maxStepDeg);

                    return (
                      <div key={idx} className="flex items-center gap-2.5">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#F1F5F9] font-mono text-xs font-bold text-[#172B43]">
                          J{idx + 1}
                        </span>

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
                          className="h-8 w-20 shrink-0 rounded-lg border border-transparent bg-transparent px-1.5 text-right font-mono text-xs font-bold tabular-nums text-[#172B43] hover:border-[#E2E8F0] focus:border-[#087FC1] focus:bg-white focus:outline-none disabled:text-[#94A3B8]"
                        />

                        <button
                          type="button"
                          disabled={movejLocked}
                          onClick={() => handleNudgeTarget(idx, -nudge)}
                          aria-label={`Nudge target J${idx + 1} minus`}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E2E8F0] bg-white text-sm font-semibold text-[#475569] hover:bg-[#F8FAFC] hover:text-[#087FC1] disabled:cursor-not-allowed disabled:text-[#CBD5E1]"
                        >
                          −
                        </button>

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
                          className="h-2 flex-1 cursor-pointer accent-[#087FC1] disabled:cursor-not-allowed disabled:opacity-50"
                        />

                        <button
                          type="button"
                          disabled={movejLocked}
                          onClick={() => handleNudgeTarget(idx, nudge)}
                          aria-label={`Nudge target J${idx + 1} plus`}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E2E8F0] bg-white text-sm font-semibold text-[#475569] hover:bg-[#F8FAFC] hover:text-[#087FC1] disabled:cursor-not-allowed disabled:text-[#CBD5E1]"
                        >
                          +
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Bottom 3-Button Bar matching Mockup 2 */}
                <div className="grid grid-cols-3 gap-2.5 pt-2">
                  <button
                    type="submit"
                    disabled={Boolean(movejBlock) || busy}
                    title={movejBlock ? LOCK_TOOLTIP : undefined}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#087FC1] px-3 text-xs font-semibold text-white shadow-2xs hover:bg-[#076EA8] disabled:cursor-not-allowed disabled:bg-[#E2E8F0] disabled:text-[#64748B]"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {isMock ? 'Request Mock MoveJ' : 'Request Supervised MoveJ'}
                  </button>

                  <button
                    type="button"
                    onClick={handleStopMotion}
                    disabled={stopLocked || busy || !status.connected}
                    title={stopLocked ? LOCK_TOOLTIP : 'Out-of-band software stop (NOT a physical E-Stop)'}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-semibold text-[#DC2626] hover:bg-red-100 disabled:cursor-not-allowed disabled:border-[#E2E8F0] disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]"
                  >
                    <OctagonX className="h-3.5 w-3.5" />
                    {stopLocked ? 'Software Stop (Locked)' : isMock ? 'Mock Stop' : 'Stop'}
                  </button>

                  {isMock ? (
                    <button
                      type="button"
                      onClick={handleRequestHome}
                      disabled={busy || !status.connected || Boolean(activeCmd)}
                      className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-semibold text-[#172B43] hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:text-[#94A3B8]"
                    >
                      <Home className="h-3.5 w-3.5" />
                      Home
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleRequestServiceCommand('reset_error')}
                      disabled={serviceLocked || busy || !status.connected || Boolean(activeCmd)}
                      className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-semibold text-[#172B43] hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:text-[#94A3B8]"
                    >
                      <Wrench className="h-3.5 w-3.5" />
                      Reset Error
                    </button>
                  )}
                </div>

                {movejBlock && (
                  <p className="flex items-center gap-1.5 text-xs font-medium text-[#B45309]">
                    <Lock className="h-3.5 w-3.5 shrink-0" />
                    {movejBlock}
                  </p>
                )}
              </form>
            )}

            {/* Tab 2: Jog (Joint or Cartesian) */}
            {controlTab === 'jog' && (
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {physicalMovelUnlocked && (
                    <div className="flex gap-1">
                      {(['joint', 'base', 'tool', 'workobject'] as const).map((frame) => (
                        <button
                          key={frame}
                          type="button"
                          onClick={() => {
                            setJogFrame(frame);
                            setJogHoverPreview(null);
                          }}
                          className={`h-7 rounded-md border px-2 text-xs font-semibold capitalize ${
                            jogFrame === frame
                              ? 'border-[#087FC1] bg-sky-50 text-[#087FC1]'
                              : 'border-[#E2E8F0] bg-white text-[#64748B]'
                          }`}
                        >
                          {frame}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1">
                    {jogSteps.map((stepVal) => (
                      <button
                        key={stepVal}
                        type="button"
                        disabled={jogLocked}
                        onClick={() => setJogStepDeg(stepVal)}
                        className={`h-7 rounded-md border px-2 font-mono text-xs font-semibold disabled:opacity-50 ${
                          jogStepDeg === stepVal
                            ? 'border-[#087FC1] bg-sky-50 text-[#087FC1]'
                            : 'border-[#E2E8F0] bg-white text-[#64748B]'
                        }`}
                      >
                        {stepVal}
                        {jogFrame === 'joint' ? '°' : ''}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  {[1, 2, 3, 4, 5, 6].map((axis) => {
                    const isJointFrame = !physicalMovelUnlocked || jogFrame === 'joint';
                    const axisLabel = isJointFrame ? `J${axis}` : CARTESIAN_SHORT[axis - 1];
                    const cur = status.connected ? (isJointFrame ? status.joints_deg?.[axis - 1] : status.tcp_mm_deg?.[axis - 1]) : undefined;
                    const unit = isJointFrame || axis >= 4 ? '°' : 'mm';
                    return (
                      <div key={axis} className="flex items-center justify-between rounded-lg border border-[#E2E8F0] bg-[#FAFBFD] px-3 py-2">
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-7 w-8 items-center justify-center rounded-md bg-[#F1F5F9] font-mono text-xs font-bold text-[#172B43]">
                            {axisLabel}
                          </span>
                          <span className="font-mono text-xs font-semibold tabular-nums text-[#475569]">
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
                            className="h-8 min-w-14 rounded-lg border border-[#E2E8F0] bg-white px-2.5 font-mono text-xs font-bold text-[#172B43] hover:bg-sky-50 hover:text-[#087FC1] disabled:cursor-not-allowed disabled:text-[#94A3B8]"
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
                            className="h-8 min-w-14 rounded-lg border border-[#E2E8F0] bg-white px-2.5 font-mono text-xs font-bold text-[#172B43] hover:bg-sky-50 hover:text-[#087FC1] disabled:cursor-not-allowed disabled:text-[#94A3B8]"
                          >
                            +{jogStepDeg}
                            {unit}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={handleStopMotion}
                  disabled={stopLocked || busy || !status.connected}
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50 text-xs font-semibold text-[#DC2626] hover:bg-red-100 disabled:cursor-not-allowed disabled:border-[#E2E8F0] disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]"
                >
                  <OctagonX className="h-4 w-4" />
                  {stopLocked ? 'Software Stop (Locked)' : isMock ? 'Mock Stop' : 'Stop'}
                </button>

                {jogBlock && (
                  <p className="flex items-center gap-1.5 text-xs font-medium text-[#B45309]">
                    <Lock className="h-3.5 w-3.5 shrink-0" />
                    {jogBlock}
                  </p>
                )}
              </div>
            )}

            {/* Tab 3: Cartesian MoveL */}
            {controlTab === 'movel' && (
              <form onSubmit={handleRequestMoveL} className="space-y-3.5">
                <div className="grid grid-cols-2 gap-2.5">
                  {CARTESIAN_LABELS.map((label, idx) => (
                    <label key={label} className="rounded-lg border border-[#E2E8F0] bg-[#FAFBFD] px-3 py-2">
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
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="submit"
                    disabled={Boolean(movelBlock) || busy}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#087FC1] text-xs font-semibold text-white hover:bg-[#076EA8] disabled:bg-[#CBD5E1] disabled:text-[#64748B]"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Request MoveL
                  </button>
                  <button
                    type="button"
                    onClick={handleStopMotion}
                    disabled={stopLocked || busy || !status.connected}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50 text-xs font-semibold text-[#DC2626] hover:bg-red-100 disabled:border-[#E2E8F0] disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]"
                  >
                    <OctagonX className="h-3.5 w-3.5" />
                    Stop
                  </button>
                </div>
              </form>
            )}

            {/* Compact Integrated Gripper (ELGPS40-100) */}
            <div className="mt-4 border-t border-[#F1F5F9] pt-4">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#172B43]">Gripper (ELGPS40-100)</span>
                <div className="flex items-center gap-1.5">
                  <select
                    value={gripperIndex}
                    disabled={gripperLocked}
                    onChange={(e) => setGripperIndex(Number(e.target.value))}
                    aria-label="Gripper ID"
                    className="h-7 rounded-md border border-[#E2E8F0] bg-[#FAFBFD] px-1.5 font-mono text-[11px] font-bold text-[#172B43]"
                  >
                    {[1, 2, 3, 4].map((id) => (
                      <option key={id} value={id}>
                        ID {id}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={gripperLocked || busy || !status.connected || Boolean(activeCmd)}
                    onClick={() => handleGripperAction('activate_gripper')}
                    className="h-7 rounded-md border border-emerald-200 bg-emerald-50 px-2 text-[11px] font-semibold text-[#15803D] hover:bg-emerald-100 disabled:border-[#E2E8F0] disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]"
                  >
                    Activate
                  </button>
                  <button
                    type="button"
                    disabled={gripperLocked || busy || !status.connected || Boolean(activeCmd)}
                    onClick={() => handleGripperAction('reset_gripper')}
                    className="h-7 rounded-md border border-[#E2E8F0] bg-white px-2 text-[11px] font-semibold text-[#64748B] hover:bg-[#F8FAFC] disabled:text-[#CBD5E1]"
                  >
                    Reset
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-medium text-[#64748B]">Open</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={gripperPosPct}
                  disabled={gripperLocked || busy || !status.connected}
                  onChange={(e) => setGripperPosPct(Number(e.target.value))}
                  aria-label="Gripper position slider"
                  className="h-2 flex-1 cursor-pointer accent-[#087FC1] disabled:cursor-not-allowed disabled:opacity-50"
                />
                <span className="text-[11px] font-medium text-[#64748B]">Close</span>
                <span className="w-10 text-right font-mono text-xs font-bold tabular-nums text-[#172B43]">{gripperPosPct}%</span>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={gripperLocked || busy || !status.connected || Boolean(activeCmd)}
                    onClick={() => handleMoveGripper(0)}
                    className={ghostBtn}
                  >
                    Open (0%)
                  </button>
                  <button
                    type="button"
                    disabled={gripperLocked || busy || !status.connected || Boolean(activeCmd)}
                    onClick={() => handleMoveGripper(100)}
                    className={ghostBtn}
                  >
                    Close (100%)
                  </button>
                  <label className="flex items-center gap-1 text-[11px] font-medium text-[#64748B]">
                    Force
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={gripperForcePct}
                      disabled={gripperLocked}
                      onChange={(e) => setGripperForcePct(Number(e.target.value) || 50)}
                      aria-label="Gripper force percent"
                      className="h-7 w-12 rounded-md border border-[#E2E8F0] bg-white px-1.5 text-right font-mono text-xs font-semibold text-[#172B43]"
                    />
                    %
                  </label>
                </div>
                <button
                  type="button"
                  disabled={gripperLocked || busy || !status.connected || Boolean(activeCmd)}
                  onClick={() => handleMoveGripper(gripperPosPct)}
                  className="inline-flex h-8 items-center rounded-lg bg-[#087FC1] px-3 text-xs font-semibold text-white hover:bg-[#076EA8] disabled:bg-[#CBD5E1] disabled:text-[#64748B]"
                >
                  Set {gripperPosPct}%
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* 3. Compact Bottom Controls & Details Bar */}
      <section className="rounded-xl border border-[#E2E8F0] bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={serviceLocked || busy || !status.connected || Boolean(activeCmd) || (requireStat && !stationaryVerified)}
              onClick={() => handleRequestServiceCommand('enable')}
              title={serviceLocked ? SUBSYSTEM_LOCK_TOOLTIP : 'Queue RobotEnable(1)'}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2.5 text-[11px] font-semibold text-[#172B43] hover:bg-emerald-50 hover:text-[#15803D] disabled:cursor-not-allowed disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]"
            >
              <Power className="h-3 w-3" />
              Enable Servo
            </button>
            <button
              type="button"
              disabled={serviceLocked || busy || !status.connected || Boolean(activeCmd)}
              onClick={() => handleRequestServiceCommand('disable')}
              title={serviceLocked ? SUBSYSTEM_LOCK_TOOLTIP : 'Queue RobotEnable(0)'}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2.5 text-[11px] font-semibold text-[#172B43] hover:bg-amber-50 hover:text-[#B45309] disabled:cursor-not-allowed disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]"
            >
              <Power className="h-3 w-3" />
              Disable Servo
            </button>
            <button
              type="button"
              disabled={movelLocked}
              onClick={() => setControlTab('movel')}
              title={movelLocked ? SUBSYSTEM_LOCK_TOOLTIP : 'Open Cartesian MoveL'}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2.5 text-[11px] font-semibold text-[#172B43] hover:bg-sky-50 hover:text-[#087FC1] disabled:cursor-not-allowed disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]"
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
              title={jogLocked || !physicalMovelUnlocked ? SUBSYSTEM_LOCK_TOOLTIP : 'Open Cartesian Jog'}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2.5 text-[11px] font-semibold text-[#172B43] hover:bg-sky-50 hover:text-[#087FC1] disabled:cursor-not-allowed disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]"
            >
              {jogLocked || !physicalMovelUnlocked ? <Lock className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              Cartesian Jog +/-
            </button>
          </div>

          <div className="flex flex-wrap gap-1" role="group" aria-label="Detail sections">
            {(
              [
                { id: 'limits', label: 'Limits' },
                { id: 'tcp', label: 'TCP' },
                { id: 'force', label: 'Force' },
                { id: 'history', label: `History (${motionState?.history.length ?? 0})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={detailsTab === t.id}
                onClick={() => setDetailsTab((cur) => (cur === t.id ? null : t.id))}
                className={`inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-[11px] font-semibold ${
                  detailsTab === t.id
                    ? 'border-[#087FC1] bg-sky-50 text-[#087FC1]'
                    : 'border-[#E2E8F0] bg-white text-[#64748B] hover:bg-[#F8FAFC]'
                }`}
              >
                {t.label}
                {detailsTab === t.id ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              </button>
            ))}
          </div>
        </div>

        {detailsTab && (
          <div className="border-t border-[#F1F5F9] p-4">
            {detailsTab === 'limits' && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 text-xs">
                <div className="divide-y divide-[#F1F5F9] rounded-lg border border-[#E2E8F0] bg-[#FAFBFD] px-3">
                  {[
                    ['Driver', caps?.driver ?? status.driver],
                    ['MoveJ / Jog / MoveL', `${physicalMovejUnlocked ? 'ON' : 'OFF'} / ${physicalJogUnlocked ? 'ON' : 'OFF'} / ${physicalMovelUnlocked ? 'ON' : 'OFF'}`],
                    ['Unrestricted Limits', unrestrictedLimits ? 'Yes' : 'No'],
                    ['Max Step (MoveJ / Jog / Teach)', `${maxStepDeg}° / ${maxJogStepDeg}° / ${caps?.max_teach_step_deg ?? 15}°`],
                    ['Max Speed', `${maxSpeedPct}%`],
                  ].map(([k, v]) => (
                    <div key={k} className="flex justify-between py-1.5">
                      <span className="text-[#64748B]">{k}</span>
                      <span className="font-mono font-semibold text-[#172B43]">{v}</span>
                    </div>
                  ))}
                </div>
                {stationaryReport ? (
                  <div className="divide-y divide-[#F1F5F9] rounded-lg border border-[#E2E8F0] bg-[#FAFBFD] px-3 font-mono text-[11px]">
                    <div className="flex justify-between py-1.5">
                      <span className="text-[#64748B]">Stop TCP 8080</span>
                      <span>{stationaryReport.stop_note}</span>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <span className="text-[#64748B]">CNDE</span>
                      <span>{stationaryReport.cnde_liveliness}</span>
                    </div>
                    <div className="flex justify-between py-1.5">
                      <span className="text-[#64748B]">Euler Check</span>
                      <span>{stationaryReport.euler_check?.note ?? 'n/a'}</span>
                    </div>
                  </div>
                ) : (
                  <p className="text-[#64748B]">Run Stationary Verification to inspect stop channel &amp; Euler check residuals.</p>
                )}
              </div>
            )}

            {detailsTab === 'tcp' && <TcpPosePanel />}
            {detailsTab === 'force' && <ForceSensorPanel />}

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
                          <td className="py-1.5 pr-2 font-semibold text-[#172B43]">{describeCommand(item)}</td>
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
