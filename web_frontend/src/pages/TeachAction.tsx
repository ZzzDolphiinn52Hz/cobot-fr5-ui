import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Eye,
  FolderOpen,
  Grip,
  Hand,
  MapPin,
  Play,
  Plus,
  Save,
  Square,
  Trash2,
} from 'lucide-react';
import { robotApi } from '../services/robotApi';
import { stopFeedback } from '../services/stopFeedback';
import { useRobotStore } from '../stores/robotStore';
import { useUiStore } from '../stores/uiStore';
import type { ActionStep, TeachActionItem } from '../types/robot';

const makeStepId = () => `step_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const formatGripperLabel = (posPct: number) => {
  if (posPct <= 5) return `Open (${posPct}%)`;
  if (posPct >= 95) return `Close (${posPct}%)`;
  return `Grip ${posPct}%`;
};

export const TeachAction: React.FC = () => {
  const queryClient = useQueryClient();
  const status = useRobotStore((s) => s.status);

  // Sequence builder state
  const [actionName, setActionName] = useState('pick_and_place');
  const [steps, setSteps] = useState<ActionStep[]>([]);
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [loopCount, setLoopCount] = useState<number>(1);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Inline Gripper step drawer state (ELGPS40-100: ID 2, 0% = Open, 100% = Close)
  const [showGripperPicker, setShowGripperPicker] = useState(false);
  const [gripIndex, setGripIndex] = useState(2);
  const [gripPosPct, setGripPosPct] = useState(100);
  const [gripForcePct, setGripForcePct] = useState(50);
  const [gripperTesting, setGripperTesting] = useState(false);

  // 3D Simulation state (pure client-side visual preview, zero physical commands)
  const [simRunning, setSimRunning] = useState(false);
  const [simStepIndex, setSimStepIndex] = useState<number | null>(null);
  const [simGhostJoints, setSimGhostJoints] = useState<number[] | null>(null);
  const [simGripperPct, setSimGripperPct] = useState<number | null>(null);
  const [simStatusText, setSimStatusText] = useState<string>('');
  const simCancelRef = useRef<boolean>(false);
  const simRafRef = useRef<number | null>(null);

  const motionStatusQuery = useQuery({
    queryKey: ['motion-status'],
    queryFn: robotApi.getMotionStatus,
    refetchInterval: 2000,
  });

  const actionsQuery = useQuery({
    queryKey: ['teach-actions'],
    queryFn: () => robotApi.listActions(),
    refetchInterval: 5000,
  });

  const runnerQuery = useQuery({
    queryKey: ['action-runner-status'],
    queryFn: robotApi.getActionRunnerStatus,
    refetchInterval: 500,
  });

  const capabilities = motionStatusQuery.data?.capabilities;
  const runner = runnerQuery.data?.runner;
  const isMock = capabilities?.driver === 'mock';
  const canMutate = isMock || capabilities?.read_only === false;
  const canRun = isMock || Boolean(capabilities?.physical_motion_enabled);
  const canDragTeach = isMock || Boolean(capabilities?.physical_service_controls_enabled);
  const connected = Boolean(status?.connected);

  const savedActions = useMemo(() => actionsQuery.data?.actions ?? [], [actionsQuery.data]);

  // Stop simulation cleanly
  const stopSimulation = useCallback(() => {
    simCancelRef.current = true;
    if (simRafRef.current !== null) {
      cancelAnimationFrame(simRafRef.current);
      simRafRef.current = null;
    }
    setSimRunning(false);
    setSimStepIndex(null);
    setSimGhostJoints(null);
    setSimGripperPct(null);
    setSimStatusText('');
  }, []);

  useEffect(() => {
    return () => {
      simCancelRef.current = true;
      if (simRafRef.current !== null) cancelAnimationFrame(simRafRef.current);
    };
  }, []);

  // Run 3D visual simulation through the given steps list
  const startSimulation = useCallback(
    (stepsToSim: ActionStep[]) => {
      if (stepsToSim.length === 0) {
        setFeedback({ type: 'err', text: 'Chưa có bước nào để chạy Simulation.' });
        return;
      }
      stopSimulation();
      simCancelRef.current = false;
      setSimRunning(true);
      setFeedback(null);

      // Start from live robot joints (or first move_j step)
      const firstPose = stepsToSim.find((s) => s.type === 'move_j' && s.joints_deg?.length === 6)?.joints_deg;
      let currentPose = connected && status?.joints_deg?.length === 6
        ? [...status.joints_deg]
        : firstPose
          ? [...firstPose]
          : [0, -90, 0, -90, 0, 0];

      setSimGhostJoints([...currentPose]);

      let stepIdx = 0;

      const runNextStep = () => {
        if (simCancelRef.current) return;
        if (stepIdx >= stepsToSim.length) {
          setSimStatusText('Đã phát xong preview 3D. Preview chưa đánh giá va chạm, vùng làm việc hoặc quỹ đạo thực.');
          setSimRunning(false);
          setSimStepIndex(null);
          return;
        }

        const step = stepsToSim[stepIdx];
        setSimStepIndex(stepIdx);

        if (step.type === 'move_j' && step.joints_deg && step.joints_deg.length === 6) {
          const fromJoints = [...currentPose];
          const toJoints = [...step.joints_deg];
          const maxDelta = Math.max(...fromJoints.map((v, i) => Math.abs(toJoints[i] - v)), 1);
          const speed = Math.max(5, Math.min(100, step.speed_pct ?? 30));
          const durationMs = Math.max(500, Math.min(3500, (maxDelta / (speed * 1.4)) * 1000));
          const t0 = performance.now();
          setSimStatusText(`Bước ${stepIdx + 1}/${stepsToSim.length}: MoveJ → ${step.label} (${speed}%)`);

          const tick = (now: number) => {
            if (simCancelRef.current) return;
            const raw = Math.min(1, (now - t0) / durationMs);
            const eased = easeInOutCubic(raw);
            const interp = fromJoints.map((v, i) => v + (toJoints[i] - v) * eased);
            setSimGhostJoints(interp);
            if (raw < 1) {
              simRafRef.current = requestAnimationFrame(tick);
            } else {
              currentPose = toJoints;
              stepIdx += 1;
              runNextStep();
            }
          };
          simRafRef.current = requestAnimationFrame(tick);
          return;
        }

        if (step.type === 'gripper') {
          const pos = step.gripper_pos_pct ?? 0;
          setSimGripperPct(pos);
          setSimStatusText(
            `Bước ${stepIdx + 1}/${stepsToSim.length}: Gripper ID ${step.gripper_index ?? 2} → ${formatGripperLabel(pos)}`,
          );
          const t0 = performance.now();
          const durationMs = 900;
          const tick = (now: number) => {
            if (simCancelRef.current) return;
            if (now - t0 < durationMs) {
              simRafRef.current = requestAnimationFrame(tick);
            } else {
              stepIdx += 1;
              runNextStep();
            }
          };
          simRafRef.current = requestAnimationFrame(tick);
          return;
        }

        // Wait step
        const waitSec = Math.max(0.1, step.wait_sec ?? 0.5);
        setSimStatusText(`Bước ${stepIdx + 1}/${stepsToSim.length}: Chờ ${waitSec.toFixed(1)}s`);
        const t0 = performance.now();
        const durationMs = Math.min(waitSec * 1000, 4000);
        const tick = (now: number) => {
          if (simCancelRef.current) return;
          if (now - t0 < durationMs) {
            simRafRef.current = requestAnimationFrame(tick);
          } else {
            stepIdx += 1;
            runNextStep();
          }
        };
        simRafRef.current = requestAnimationFrame(tick);
      };

      runNextStep();
    },
    [connected, status?.joints_deg, stopSimulation],
  );

  // Determine ghost joints to display on 3D scene
  const activeGhostJoints = useMemo(() => {
    if (simGhostJoints) return simGhostJoints;
    if (selectedStepId) {
      const found = steps.find((s) => s.id === selectedStepId);
      if (found?.type === 'move_j' && found.joints_deg?.length === 6) {
        return found.joints_deg;
      }
    }
    return null;
  }, [simGhostJoints, selectedStepId, steps]);

  // Mutations
  const dragTeachMutation = useMutation({
    mutationFn: (enabled: boolean) => robotApi.setDragTeach(enabled),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['action-runner-status'] });
      setFeedback({
        type: 'ok',
        text: res.runner.drag_teach
          ? 'Hand-Guide (Drag Teach) ĐANG BẬT — Bạn có thể cầm tay kéo robot đến vị trí mong muốn.'
          : 'Hand-Guide đã TẮT — Khóa khớp robot.',
      });
    },
    onError: (err: unknown) => {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Không thể bật/tắt Hand-Guide.' });
    },
  });

  const saveActionMutation = useMutation({
    mutationFn: () => robotApi.saveAction(actionName.trim(), steps, true),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['teach-actions'] });
      setFeedback({ type: 'ok', text: `Đã lưu chuỗi hành động "${res.action.name}" (${res.action.steps.length} bước).` });
    },
    onError: (err: unknown) => {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Lưu chuỗi hành động thất bại.' });
    },
  });

  const deleteActionMutation = useMutation({
    mutationFn: (name: string) => robotApi.deleteAction(name),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['teach-actions'] });
      setFeedback({ type: 'ok', text: `Đã xóa "${res.deleted}".` });
    },
    onError: (err: unknown) => {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Xóa thất bại.' });
    },
  });

  const runActionMutation = useMutation({
    mutationFn: () => robotApi.runAction(actionName.trim() || 'untitled', steps, loopCount),
    onSuccess: () => {
      stopSimulation();
      queryClient.invalidateQueries({ queryKey: ['action-runner-status'] });
      setFeedback({ type: 'ok', text: `Đang chạy chuỗi "${actionName.trim() || 'untitled'}" trên robot...` });
    },
    onError: (err: unknown) => {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Không thể bắt đầu chạy.' });
    },
  });

  const stopActionMutation = useMutation({
    mutationFn: () => robotApi.stopAction(),
    onSuccess: ({ runner }) => {
      stopSimulation();
      queryClient.invalidateQueries({ queryKey: ['action-runner-status'] });
      setFeedback({ type: runner.stop_outcome === 'unknown' ? 'err' : 'ok', text: stopFeedback[runner.stop_outcome] });
    },
    onError: (err: unknown) => {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gửi lệnh STOP thất bại.' });
    },
  });

  // Record handlers
  const handleAddPose = () => {
    if (!connected || !status?.joints_deg || status.joints_deg.length !== 6) {
      setFeedback({ type: 'err', text: 'Cần kết nối robot để ghi lại góc khớp hiện tại.' });
      return;
    }
    const poseNum = steps.filter((s) => s.type === 'move_j').length + 1;
    const newStep: ActionStep = {
      id: makeStepId(),
      type: 'move_j',
      label: `Pose ${poseNum}`,
      joints_deg: status.joints_deg.map((v) => Number(v.toFixed(2))),
      tcp_mm_deg: status.tcp_mm_deg ? status.tcp_mm_deg.map((v) => Number(v.toFixed(2))) : null,
      speed_pct: 30,
    };
    setSteps((prev) => [...prev, newStep]);
    setSelectedStepId(newStep.id);
    setFeedback({ type: 'ok', text: `Đã ghi ${newStep.label} (MoveJ).` });
  };

  const handleAddGripper = async (executeLive: boolean) => {
    if (executeLive) {
      setGripperTesting(true);
      setFeedback(null);
      try {
        const created = await robotApi.createMotionRequest({
          command_type: 'set_gripper',
          requested_speed_pct: 50,
          target: {
            gripper_index: gripIndex,
            gripper_pos_pct: gripPosPct,
            gripper_force_pct: gripForcePct,
          },
          note: `Teach Action live gripper ${gripPosPct}%`,
        });
        await robotApi.approveMotionRequest(created.command.command_id);
      } catch (err: unknown) {
        setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Điều khiển gripper thất bại.' });
        setGripperTesting(false);
        return;
      }
      setGripperTesting(false);
    }

    const newStep: ActionStep = {
      id: makeStepId(),
      type: 'gripper',
      label: formatGripperLabel(gripPosPct),
      gripper_index: gripIndex,
      gripper_pos_pct: gripPosPct,
      gripper_force_pct: gripForcePct,
    };
    setSteps((prev) => [...prev, newStep]);
    setSelectedStepId(newStep.id);
    setShowGripperPicker(false);
    setFeedback({
      type: 'ok',
      text: executeLive
        ? `Đã chạy gripper ${gripPosPct}% & thêm bước vào chuỗi.`
        : `Đã thêm bước Gripper ${gripPosPct}% vào chuỗi.`,
    });
  };

  const handleAddWait = () => {
    const newStep: ActionStep = {
      id: makeStepId(),
      type: 'wait',
      label: 'Wait 0.5s',
      wait_sec: 0.5,
    };
    setSteps((prev) => [...prev, newStep]);
    setSelectedStepId(newStep.id);
  };

  const updateStep = (id: string, patch: Partial<ActionStep>) => {
    setSteps((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const moveStep = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= steps.length) return;
    setSteps((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const removeStep = (id: string) => {
    setSteps((prev) => prev.filter((s) => s.id !== id));
    if (selectedStepId === id) setSelectedStepId(null);
  };

  const loadSavedAction = (item: TeachActionItem, autoSimulate = false) => {
    stopSimulation();
    setActionName(item.name);
    setSteps(item.steps.map((s) => ({ ...s })));
    setSelectedStepId(item.steps[0]?.id ?? null);
    setFeedback({ type: 'ok', text: `Đã tải "${item.name}" (${item.steps.length} bước).` });
    if (autoSimulate) {
      setTimeout(() => startSimulation(item.steps), 50);
    }
  };

  const isHardwareRunning = Boolean(runner?.running);

  const setGhostJointsDeg = useUiStore((s) => s.setGhostJointsDeg);
  const showErrorAlert = useUiStore((s) => s.showErrorAlert);
  const lastRunnerFailRef = useRef<string | null>(null);
  useEffect(() => {
    setGhostJointsDeg(activeGhostJoints);
  }, [activeGhostJoints, setGhostJointsDeg]);
  useEffect(() => () => setGhostJointsDeg(null), [setGhostJointsDeg]);
  useEffect(() => {
    if (feedback?.type === 'err') showErrorAlert(feedback.text);
  }, [feedback, showErrorAlert]);
  useEffect(() => {
    if (runner?.state === 'failed' && runner.message) {
      if (runner.message !== lastRunnerFailRef.current) {
        lastRunnerFailRef.current = runner.message;
        showErrorAlert(runner.message);
      }
    } else if (runner?.state && runner.state !== 'failed') {
      lastRunnerFailRef.current = null;
    }
  }, [runner?.state, runner?.message, showErrorAlert]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-hidden">
      {/* Simulation Banner + Saved Teach Actions (internal scroll list) */}
      <div className="shrink-0 space-y-2.5">
        <div className="space-y-2">
          {/* 3D Simulation live status strip */}
          {(simRunning || simStatusText) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#00C9B7]/40 bg-[#00C9B7]/12 px-4 py-2.5 text-xs">
              <div className="flex items-center gap-2 font-semibold text-[#00C9B7]">
                <Eye className={`h-4 w-4 ${simRunning ? 'animate-pulse' : ''}`} />
                <span>{simStatusText}</span>
              </div>
              <div className="flex items-center gap-2">
                {simGripperPct !== null && (
                  <span className="rounded-full border border-[#00C9B7]/50 bg-[#0D2032] px-2.5 py-0.5 font-semibold text-[#F1F5F9]">
                    Gripper: {formatGripperLabel(simGripperPct)}
                  </span>
                )}
                {simRunning ? (
                  <button
                    type="button"
                    onClick={stopSimulation}
                    className="rounded-md bg-rose-600 px-2.5 py-1 font-semibold text-white hover:bg-rose-700"
                  >
                    Stop Sim
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopSimulation}
                    className="rounded-md border border-[#365C78] bg-[#0D2032] px-2 py-0.5 font-medium text-[#A5BACB] hover:bg-[#091827]"
                  >
                    Clear Preview
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Saved Teach Actions list */}
        <div className="rounded-xl border border-[#25465D] bg-[#0D2032] p-5 shadow-xs">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FolderOpen className="h-4 w-4 text-[#00C9B7]" />
              <h2 className="text-[15px] font-bold text-[#F1F5F9]">
                Saved Teach Actions ({savedActions.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => {
                stopSimulation();
                setActionName(`action_${savedActions.length + 1}`);
                setSteps([]);
                setSelectedStepId(null);
              }}
              className="rounded-lg border border-[#25465D] px-2.5 py-1 text-xs font-semibold text-[#A5BACB] hover:bg-[#19374D]"
            >
              + New Sequence
            </button>
          </div>

          {savedActions.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#365C78] bg-[#091827] p-5 text-center text-xs text-[#849AAF]">
              Chưa có chuỗi hành động nào được lưu. Hãy bật Hand-Guide hoặc kéo robot, bấm{' '}
              <strong className="text-[#F1F5F9]">+ Pose (MoveJ)</strong> và{' '}
              <strong className="text-[#F1F5F9]">+ Gripper</strong> rồi bấm <strong className="text-[#F1F5F9]">Save</strong>.
            </div>
          ) : (
            <div className="max-h-[118px] divide-y divide-[#25465D]/60 overflow-y-auto pr-1">
              {savedActions.map((item) => (
                <div
                  key={item.name}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 hover:bg-[#19374D] px-2 rounded-lg transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => loadSavedAction(item, false)}
                    className="flex flex-1 flex-col text-left"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-[#F1F5F9]">{item.name}</span>
                      <span className="rounded-full bg-[#132B40] px-2 py-0.5 text-[11px] font-semibold text-[#A5BACB]">
                        {item.steps.length} steps
                      </span>
                      <span className="rounded-full bg-[#00C9B7]/12 px-2 py-0.5 text-[11px] font-semibold text-[#00C9B7]">
                        {item.driver}
                      </span>
                    </div>
                    <span className="text-[11px] text-[#94A3B8]">
                      Updated {new Date(item.updated_at_utc).toLocaleString()}
                    </span>
                  </button>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => loadSavedAction(item, true)}
                      title="Load & Run 3D Simulation"
                      className="inline-flex items-center gap-1 rounded-lg border border-[#00C9B7]/40 bg-[#00C9B7]/12 px-2.5 py-1.5 text-xs font-semibold text-[#00C9B7] hover:bg-[#00C9B7]/20"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Sim
                    </button>
                    <button
                      type="button"
                      disabled={!canMutate || deleteActionMutation.isPending}
                      onClick={() => deleteActionMutation.mutate(item.name)}
                      title="Delete Action"
                      className="rounded-lg border border-transparent p-1.5 text-[#94A3B8] hover:border-rose-500/45 hover:bg-rose-950/60 hover:text-rose-600 disabled:opacity-40"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Record Controls + Action Timeline + Simulation & Run */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
        {/* Card 1: No-Code Teach / Record Bar */}
        <div className="shrink-0 rounded-xl border border-[#25465D] bg-[#0D2032] p-4 shadow-xs">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-[15px] font-bold text-[#F1F5F9]">Teach by Demonstration</h2>
              <p className="text-xs text-[#849AAF]">
                Ghi Pose (MoveJ) và Gripper, rồi xem trước chuỗi bằng Simulation 3D.
              </p>
            </div>
            {runner?.drag_teach && (
              <span className="rounded-full bg-amber-900/45 px-2.5 py-1 text-xs font-bold text-amber-200">
                Hand-Guide ON
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <button
              type="button"
              disabled={!connected || !canDragTeach || isHardwareRunning || dragTeachMutation.isPending}
              onClick={() => dragTeachMutation.mutate(!runner?.drag_teach)}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2.5 text-xs font-bold transition-colors disabled:opacity-45 ${
                runner?.drag_teach
                  ? 'border-amber-400 bg-amber-950/550 text-white hover:bg-amber-600'
                  : 'border-[#365C78] bg-[#0D2032] text-[#F1F5F9] hover:border-[#0D9488] hover:text-[#00C9B7]'
              }`}
            >
              <Hand className="h-4 w-4" />
              {runner?.drag_teach ? 'Stop Guide' : 'Hand-Guide'}
            </button>

            <button
              type="button"
              disabled={!connected || isHardwareRunning}
              onClick={handleAddPose}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#00A89A] px-3 py-2.5 text-xs font-bold text-white hover:bg-[#00C9B7] disabled:opacity-45"
            >
              <MapPin className="h-4 w-4" />
              + Pose (MoveJ)
            </button>

            <button
              type="button"
              disabled={isHardwareRunning}
              onClick={() => setShowGripperPicker((v) => !v)}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2.5 text-xs font-bold transition-colors disabled:opacity-45 ${
                showGripperPicker
                  ? 'border-[#0D9488] bg-[#00C9B7]/12 text-[#00C9B7]'
                  : 'border-[#365C78] bg-[#0D2032] text-[#F1F5F9] hover:border-[#0D9488] hover:text-[#00C9B7]'
              }`}
            >
              <Grip className="h-4 w-4" />
              + Gripper
            </button>

            <button
              type="button"
              disabled={isHardwareRunning}
              onClick={handleAddWait}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#365C78] bg-[#0D2032] px-3 py-2.5 text-xs font-bold text-[#F1F5F9] hover:border-[#0D9488] hover:text-[#00C9B7] disabled:opacity-45"
            >
              <Clock className="h-4 w-4" />
              + Wait
            </button>
          </div>

          {/* Inline Gripper Picker (ELGPS40-100: 0% Open, 100% Close, ID 2) */}
          {showGripperPicker && (
            <div className="mt-3 rounded-xl border border-[#00C9B7]/40 bg-[#00C9B7]/12/60 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#F1F5F9]">Add Gripper Step (ELGPS40-100)</span>
                <div className="flex items-center gap-2 text-xs">
                  <label className="font-semibold text-[#A5BACB]">ID</label>
                  <select
                    value={gripIndex}
                    onChange={(e) => setGripIndex(Number(e.target.value))}
                    className="rounded-md border border-[#365C78] bg-[#0D2032] px-2 py-1 text-xs font-semibold text-[#F1F5F9]"
                  >
                    {[1, 2, 3, 4].map((id) => (
                      <option key={id} value={id}>
                        {id}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setGripPosPct(0)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${
                      gripPosPct === 0
                        ? 'border-[#0D9488] bg-[#00A89A] text-white'
                        : 'border-[#365C78] bg-[#0D2032] text-[#F1F5F9]'
                    }`}
                  >
                    Open (0%)
                  </button>
                  <button
                    type="button"
                    onClick={() => setGripPosPct(100)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${
                      gripPosPct === 100
                        ? 'border-[#0D9488] bg-[#00A89A] text-white'
                        : 'border-[#365C78] bg-[#0D2032] text-[#F1F5F9]'
                    }`}
                  >
                    Close (100%)
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <span className="text-[11px] font-semibold text-[#849AAF]">Open 0%</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={gripPosPct}
                  onChange={(e) => setGripPosPct(Number(e.target.value))}
                  className="flex-1 accent-[#00C9B7]"
                />
                <span className="w-20 text-right text-xs font-bold text-[#F1F5F9]">Close {gripPosPct}%</span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-[#A5BACB]">Force:</span>
                  <input
                    type="number"
                    min={10}
                    max={100}
                    value={gripForcePct}
                    onChange={(e) => setGripForcePct(Math.max(10, Math.min(100, Number(e.target.value) || 50)))}
                    className="w-16 rounded-md border border-[#365C78] bg-[#0D2032] px-2 py-1 text-xs font-semibold text-[#F1F5F9]"
                  />
                  <span className="text-[#849AAF]">%</span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleAddGripper(false)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#365C78] bg-[#0D2032] px-3 py-1.5 text-xs font-semibold text-[#F1F5F9] hover:bg-[#091827]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Only
                  </button>
                  <button
                    type="button"
                    disabled={!connected || !canRun || gripperTesting}
                    onClick={() => handleAddGripper(true)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#00A89A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#00C9B7] disabled:opacity-45"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {gripperTesting ? 'Moving...' : 'Test & Add'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Card 2: Action Sequence Timeline & Save */}
        <div className="flex min-h-0 flex-1 flex-col gap-3 rounded-xl border border-[#25465D] bg-[#0D2032] p-4 shadow-xs">
          {/* Save bar */}
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={actionName}
              onChange={(e) => setActionName(e.target.value)}
              placeholder="Tên chuỗi hành động (vd: pick_and_place)"
              className="min-w-[180px] flex-1 rounded-lg border border-[#365C78] bg-[#091827] px-3 py-2 text-sm font-semibold text-[#F1F5F9] placeholder:text-[#849AAF] focus:border-[#00C9B7] focus:outline-none"
            />
            <button
              type="button"
              disabled={!canMutate || !actionName.trim() || steps.length === 0 || saveActionMutation.isPending}
              onClick={() => saveActionMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#0D9488] bg-[#0D2032] px-3.5 py-2 text-xs font-bold text-[#00C9B7] hover:bg-[#00C9B7]/12 disabled:opacity-45"
            >
              <Save className="h-4 w-4" />
              {saveActionMutation.isPending ? 'Saving...' : 'Save Action'}
            </button>
          </div>

          {/* Step timeline */}
          {steps.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#365C78] bg-[#091827] p-8 text-center text-xs text-[#849AAF]">
              Danh sách bước đang trống. Nhấn <strong className="text-[#F1F5F9]">+ Pose (MoveJ)</strong>,{' '}
              <strong className="text-[#F1F5F9]">+ Gripper</strong> hoặc <strong className="text-[#F1F5F9]">+ Wait</strong> để tạo chuỗi hành động.
            </div>
          ) : (
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
              {steps.map((step, idx) => {
                const isSimActive = simRunning && simStepIndex === idx;
                const isRunActive = isHardwareRunning && runner?.current_step_index === idx;
                const isSelected = selectedStepId === step.id;

                return (
                  <div
                    key={step.id}
                    onClick={() => setSelectedStepId(step.id)}
                    className={`cursor-pointer rounded-xl border p-3 transition-all ${
                      isRunActive
                        ? 'border-emerald-500 bg-emerald-950/60/70 ring-2 ring-emerald-400/40'
                        : isSimActive
                          ? 'border-[#0D9488] bg-[#00C9B7]/12/80 ring-2 ring-teal-400/40'
                          : isSelected
                            ? 'border-[#0D9488]/60 bg-[#091827]'
                            : 'border-[#25465D] bg-[#0D2032] hover:border-[#365C78]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                            isRunActive
                              ? 'bg-emerald-600 text-white'
                              : isSimActive
                                ? 'bg-[#00A89A] text-white'
                                : 'bg-[#132B40] text-[#A5BACB]'
                          }`}
                        >
                          {idx + 1}
                        </span>

                        <span
                          className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-bold ${
                            step.type === 'move_j'
                              ? 'bg-[#00C9B7]/20 text-[#00C9B7]'
                              : step.type === 'gripper'
                                ? 'bg-indigo-900/50 text-indigo-200'
                                : 'bg-amber-900/45 text-amber-200'
                          }`}
                        >
                          {step.type === 'move_j' ? 'MoveJ' : step.type === 'gripper' ? 'Gripper' : 'Wait'}
                        </span>

                        <input
                          type="text"
                          value={step.label}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => updateStep(step.id, { label: e.target.value })}
                          className="min-w-0 flex-1 truncate bg-transparent text-xs font-bold text-[#F1F5F9] focus:outline-none focus:underline"
                        />
                      </div>

                      <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          disabled={idx === 0 || isHardwareRunning}
                          onClick={() => moveStep(idx, -1)}
                          className="rounded p-1 text-[#849AAF] hover:bg-[#132B40] disabled:opacity-30"
                          title="Move up"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === steps.length - 1 || isHardwareRunning}
                          onClick={() => moveStep(idx, 1)}
                          className="rounded p-1 text-[#849AAF] hover:bg-[#132B40] disabled:opacity-30"
                          title="Move down"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isHardwareRunning}
                          onClick={() => removeStep(step.id)}
                          className="rounded p-1 text-[#94A3B8] hover:bg-rose-950/60 hover:text-rose-600 disabled:opacity-30"
                          title="Delete step"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Step details & inline parameters */}
                    <div
                      className="mt-2 flex flex-wrap items-center justify-between gap-2 pl-8 text-[11px] text-[#849AAF]"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {step.type === 'move_j' && (
                        <>
                          <span className="font-mono text-[10px] text-[#849AAF]">
                            J: [{(step.joints_deg ?? []).map((v) => v.toFixed(1)).join(', ')}]°
                          </span>
                          <label className="flex items-center gap-1 font-semibold text-[#A5BACB]">
                            Speed
                            <input
                              type="number"
                              min={5}
                              max={100}
                              value={step.speed_pct ?? 30}
                              onChange={(e) =>
                                updateStep(step.id, {
                                  speed_pct: Math.max(5, Math.min(100, Number(e.target.value) || 30)),
                                })
                              }
                              className="w-14 rounded border border-[#365C78] bg-[#0D2032] px-1.5 py-0.5 text-center text-xs font-bold text-[#F1F5F9]"
                            />
                            %
                          </label>
                        </>
                      )}

                      {step.type === 'gripper' && (
                        <div className="flex flex-wrap items-center gap-3">
                          <span>ID {step.gripper_index ?? 2}</span>
                          <label className="flex items-center gap-1 font-semibold text-[#A5BACB]">
                            Pos
                            <input
                              type="number"
                              min={0}
                              max={100}
                              value={step.gripper_pos_pct ?? 0}
                              onChange={(e) => {
                                const val = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                                updateStep(step.id, { gripper_pos_pct: val, label: formatGripperLabel(val) });
                              }}
                              className="w-14 rounded border border-[#365C78] bg-[#0D2032] px-1.5 py-0.5 text-center text-xs font-bold text-[#F1F5F9]"
                            />
                            % (0=Open, 100=Close)
                          </label>
                          <label className="flex items-center gap-1 font-semibold text-[#A5BACB]">
                            Force
                            <input
                              type="number"
                              min={10}
                              max={100}
                              value={step.gripper_force_pct ?? 50}
                              onChange={(e) =>
                                updateStep(step.id, {
                                  gripper_force_pct: Math.max(10, Math.min(100, Number(e.target.value) || 50)),
                                })
                              }
                              className="w-12 rounded border border-[#365C78] bg-[#0D2032] px-1.5 py-0.5 text-center text-xs font-bold text-[#F1F5F9]"
                            />
                            %
                          </label>
                        </div>
                      )}

                      {step.type === 'wait' && (
                        <label className="flex items-center gap-1.5 font-semibold text-[#A5BACB]">
                          Duration
                          <input
                            type="number"
                            min={0.1}
                            max={60}
                            step={0.1}
                            value={step.wait_sec ?? 0.5}
                            onChange={(e) => {
                              const sec = Math.max(0.1, Math.min(60, Number(e.target.value) || 0.5));
                              updateStep(step.id, { wait_sec: sec, label: `Wait ${sec.toFixed(1)}s` });
                            }}
                            className="w-16 rounded border border-[#365C78] bg-[#0D2032] px-1.5 py-0.5 text-center text-xs font-bold text-[#F1F5F9]"
                          />
                          sec
                        </label>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Execution & Simulation Footer */}
          <div className="border-t border-[#25465D]/60 pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs">
                <span className="font-semibold text-[#849AAF]">Loop:</span>
                {[
                  { label: '1×', val: 1 },
                  { label: '3×', val: 3 },
                  { label: '5×', val: 5 },
                  { label: 'Loop ∞', val: 0 },
                ].map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => setLoopCount(opt.val)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors ${
                      loopCount === opt.val
                        ? 'border-[#0D9488] bg-[#00A89A] text-white'
                        : 'border-[#25465D] bg-[#0D2032] text-[#A5BACB] hover:bg-[#19374D]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {runner && runner.state !== 'idle' && (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    runner.state === 'running'
                      ? 'bg-emerald-900/50 text-emerald-200'
                      : runner.state === 'failed'
                        ? 'bg-rose-900/50 text-rose-300'
                        : runner.state === 'stopped'
                          ? 'bg-amber-900/45 text-amber-200'
                          : 'bg-[#00C9B7]/20 text-[#00C9B7]'
                  }`}
                >
                  {runner.message}
                </span>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              {/* 3D Simulation Button */}
              <button
                type="button"
                disabled={steps.length === 0 || isHardwareRunning}
                onClick={() => (simRunning ? stopSimulation() : startSimulation(steps))}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2.5 text-xs font-bold transition-colors disabled:opacity-45 ${
                  simRunning
                    ? 'border-teal-500 bg-[#00C9B7]/20 text-[#00C9B7] hover:bg-teal-200'
                    : 'border-[#0D9488] bg-[#00C9B7]/12 text-[#00C9B7] hover:bg-[#00C9B7]/20'
                }`}
              >
                <Eye className="h-4 w-4" />
                {simRunning ? 'Stop Sim' : 'Simulation'}
              </button>

              {/* Hardware RUN Button */}
              <button
                type="button"
                disabled={!connected || !canRun || steps.length === 0 || isHardwareRunning || runActionMutation.isPending}
                onClick={() => runActionMutation.mutate()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-45"
              >
                <Play className="h-4 w-4" />
                {isHardwareRunning ? 'Running...' : 'RUN'}
              </button>

              {/* Emergency STOP Button */}
              <button
                type="button"
                disabled={stopActionMutation.isPending}
                onClick={() => stopActionMutation.mutate()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2.5 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-45"
              >
                <Square className="h-4 w-4" />
                STOP
              </button>
            </div>

            {feedback && feedback.type === 'ok' && (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/60 px-3 py-2 text-xs font-medium text-emerald-200">
                {feedback.text}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
