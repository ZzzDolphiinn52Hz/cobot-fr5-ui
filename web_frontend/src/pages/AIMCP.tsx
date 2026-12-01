import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  CheckCircle2,
  Cpu,
  Eye,
  KeyRound,
  Play,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  User,
  Wrench,
} from 'lucide-react';
import { RobotScene } from '../digital_twin/RobotScene';
import { robotApi } from '../services/robotApi';
import { stopFeedback } from '../services/stopFeedback';
import { useRobotStore } from '../stores/robotStore';
import type { AIProposedPlan, AIProviderType, AIToolCallLog, ActionStep } from '../types/robot';

interface ChatBubble {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: AIToolCallLog[];
  proposedPlan?: AIProposedPlan | null;
  error?: boolean;
}

const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const formatGripperLabel = (posPct: number) => {
  if (posPct <= 5) return `Open (${posPct}%)`;
  if (posPct >= 95) return `Close (${posPct}%)`;
  return `Grip ${posPct}%`;
};

const QUICK_PROMPTS = [
  'Kiểm tra trạng thái robot',
  'Đọc cảm biến lực 6 trục',
  'Liệt kê Teach Points & Teach Actions',
  'Mở kẹp gripper 0%',
  'Đóng kẹp gripper 100%',
];

export const AIMCP: React.FC = () => {
  const queryClient = useQueryClient();
  const status = useRobotStore((s) => s.status);
  const connected = Boolean(status?.connected);

  // Provider setup state
  const [provider, setProvider] = useState<AIProviderType>('gemini');
  const [model, setModel] = useState('gemini-3.5-flash-lite');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [operatorToken, setOperatorToken] = useState('');
  const [configOpen, setConfigOpen] = useState(true);
  const [configMsg, setConfigMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Chat state
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatBubble[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Xin chào! Tôi là trợ lý AI MCP cho robot FAIRINO FR5. Bạn có thể hỏi trạng thái robot, đọc cảm biến lực 6 trục, hoặc yêu cầu ghép chuỗi từ Teach Points / Teach Actions.\nXem kế hoạch bằng **Simulate 3D** trước khi quyết định **Approve & Run**.',
    },
  ]);
  const [execFeedback, setExecFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // 3D Simulation state (pure visual ghost preview, zero robot commands)
  const [simRunning, setSimRunning] = useState(false);
  const [simGhostJoints, setSimGhostJoints] = useState<number[] | null>(null);
  const [simGripperPct, setSimGripperPct] = useState<number | null>(null);
  const [simStatusText, setSimStatusText] = useState('');
  const simCancelRef = useRef(false);
  const simRafRef = useRef<number | null>(null);

  const aiConfigQuery = useQuery({
    queryKey: ['ai-config'],
    queryFn: robotApi.getAiConfig,
  });

  const motionStatusQuery = useQuery({
    queryKey: ['motion-status'],
    queryFn: robotApi.getMotionStatus,
    refetchInterval: 2500,
  });

  const runnerQuery = useQuery({
    queryKey: ['action-runner-status'],
    queryFn: robotApi.getActionRunnerStatus,
    refetchInterval: 600,
  });

  const mcpPlansQuery = useQuery({
    queryKey: ['mcp-pending-plans'],
    queryFn: robotApi.listMcpPlans,
    refetchInterval: 2500,
  });
  const mcpMessages: ChatBubble[] = (mcpPlansQuery.data?.plans ?? []).map((plan) => ({
    id: plan.plan_id,
    role: 'assistant',
    content: 'External MCP đang chờ người vận hành phê duyệt.',
    proposedPlan: plan,
  }));

  useEffect(() => {
    const cfg = aiConfigQuery.data?.config;
    if (!cfg) return;
    setProvider(cfg.provider);
    setModel(cfg.model);
    setBaseUrl(cfg.base_url);
    if (cfg.ready) setConfigOpen(false);
  }, [aiConfigQuery.data]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [messages]);

  const stopSimulation = useCallback(() => {
    simCancelRef.current = true;
    if (simRafRef.current !== null) {
      cancelAnimationFrame(simRafRef.current);
      simRafRef.current = null;
    }
    setSimRunning(false);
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

  const startSimulation = useCallback(
    (stepsToSim: ActionStep[]) => {
      if (!stepsToSim.length) return;
      stopSimulation();
      simCancelRef.current = false;
      setSimRunning(true);

      const firstPose = stepsToSim.find((s) => s.type === 'move_j' && s.joints_deg?.length === 6)?.joints_deg;
      let currentPose =
        connected && status?.joints_deg?.length === 6
          ? [...status.joints_deg]
          : firstPose
            ? [...firstPose]
            : [0, -90, 0, -90, 0, 0];

      setSimGhostJoints([...currentPose]);
      let stepIdx = 0;

      const runNext = () => {
        if (simCancelRef.current) return;
        if (stepIdx >= stepsToSim.length) {
          setSimStatusText('Đã phát xong preview 3D. Preview chưa đánh giá va chạm, vùng làm việc hoặc quỹ đạo thực.');
          setSimRunning(false);
          return;
        }
        const step = stepsToSim[stepIdx];
        if (step.type === 'move_j' && step.joints_deg?.length === 6) {
          const fromJ = [...currentPose];
          const toJ = [...step.joints_deg];
          const maxDelta = Math.max(...fromJ.map((v, i) => Math.abs(toJ[i] - v)), 1);
          const spd = Math.max(5, Math.min(100, step.speed_pct ?? 30));
          const durMs = Math.max(500, Math.min(3200, (maxDelta / (spd * 1.4)) * 1000));
          const t0 = performance.now();
          setSimStatusText(`Sim ${stepIdx + 1}/${stepsToSim.length}: MoveJ → ${step.label} (${spd}%)`);
          const tick = (now: number) => {
            if (simCancelRef.current) return;
            const raw = Math.min(1, (now - t0) / durMs);
            const eased = easeInOutCubic(raw);
            setSimGhostJoints(fromJ.map((v, i) => v + (toJ[i] - v) * eased));
            if (raw < 1) {
              simRafRef.current = requestAnimationFrame(tick);
            } else {
              currentPose = toJ;
              stepIdx += 1;
              runNext();
            }
          };
          simRafRef.current = requestAnimationFrame(tick);
          return;
        }

        if (step.type === 'gripper') {
          const pos = step.gripper_pos_pct ?? 0;
          setSimGripperPct(pos);
          setSimStatusText(`Sim ${stepIdx + 1}/${stepsToSim.length}: Gripper ID ${step.gripper_index ?? 2} → ${formatGripperLabel(pos)}`);
          const t0 = performance.now();
          const tick = (now: number) => {
            if (simCancelRef.current) return;
            if (now - t0 < 850) {
              simRafRef.current = requestAnimationFrame(tick);
            } else {
              stepIdx += 1;
              runNext();
            }
          };
          simRafRef.current = requestAnimationFrame(tick);
          return;
        }

        const waitSec = Math.max(0.1, step.wait_sec ?? 0.5);
        setSimStatusText(`Sim ${stepIdx + 1}/${stepsToSim.length}: Wait ${waitSec.toFixed(1)}s`);
        const t0 = performance.now();
        const durMs = Math.min(waitSec * 1000, 3500);
        const tick = (now: number) => {
          if (simCancelRef.current) return;
          if (now - t0 < durMs) {
            simRafRef.current = requestAnimationFrame(tick);
          } else {
            stepIdx += 1;
            runNext();
          }
        };
        simRafRef.current = requestAnimationFrame(tick);
      };

      runNext();
    },
    [connected, status?.joints_deg, stopSimulation],
  );

  // Mutations
  const saveConfigMutation = useMutation({
    mutationFn: () =>
      robotApi.updateAiConfig({
        provider,
        model: model.trim() || 'gemini-3.5-flash-lite',
        base_url: baseUrl.trim(),
        api_key: apiKeyInput.trim() ? apiKeyInput.trim() : null,
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['ai-config'] });
      setApiKeyInput('');
      setConfigMsg({
        ok: true,
        text: `Đã lưu cấu hình (${res.config.provider} · ${res.config.model}).`,
      });
      if (res.config.ready) setConfigOpen(false);
    },
    onError: (err: unknown) => {
      setConfigMsg({ ok: false, text: err instanceof Error ? err.message : 'Lưu cấu hình thất bại.' });
    },
  });

  const chatMutation = useMutation({
    mutationFn: (text: string) => {
      // Only send completed user->assistant pairs (drop unanswered/failed turns so an old error never poisons new prompts)
      const validMsgs = messages.filter((m) => m.id !== 'welcome');
      const pairs: Array<{ role: 'user' | 'assistant'; content: string }> = [];
      for (let i = 0; i < validMsgs.length - 1; i += 1) {
        const cur = validMsgs[i];
        const nxt = validMsgs[i + 1];
        if (cur.role === 'user' && nxt.role === 'assistant' && !nxt.error) {
          pairs.push({ role: 'user', content: cur.content });
          pairs.push({ role: 'assistant', content: nxt.content });
          i += 1;
        }
      }
      return robotApi.aiChat(text, pairs.slice(-10));
    },
    onSuccess: (res) => {
      setMessages((prev) => [
        ...prev,
        {
          id: `ai_${Date.now()}`,
          role: 'assistant',
          content: res.reply,
          toolCalls: res.tool_calls,
          proposedPlan: res.proposed_plan,
        },
      ]);
    },
    onError: (err: unknown) => {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'assistant',
          content: err instanceof Error ? err.message : 'Gọi AI thất bại.',
          error: true,
        },
      ]);
    },
  });

  const executePlanMutation = useMutation({
    mutationFn: (plan: AIProposedPlan) => robotApi.executeAiPlan(plan.plan_id, operatorToken),
    onSuccess: (_, plan) => {
      stopSimulation();
      queryClient.invalidateQueries({ queryKey: ['action-runner-status'] });
      queryClient.invalidateQueries({ queryKey: ['mcp-pending-plans'] });
      setExecFeedback({ ok: true, text: `Đã duyệt & đang chạy "${plan.name}" trên robot!` });
    },
    onError: (err: unknown) => {
      setExecFeedback({ ok: false, text: err instanceof Error ? err.message : 'Không thể thực thi kế hoạch.' });
    },
  });

  const stopMutation = useMutation({
    mutationFn: () => robotApi.stopAction(),
    onSuccess: ({ runner }) => {
      stopSimulation();
      queryClient.invalidateQueries({ queryKey: ['action-runner-status'] });
      queryClient.invalidateQueries({ queryKey: ['mcp-pending-plans'] });
      setExecFeedback({ ok: runner.stop_outcome !== 'unknown', text: stopFeedback[runner.stop_outcome] });
    },
    onError: (err) => setExecFeedback({ ok: false, text: err.message }),
  });

  const handleSend = (textOverride?: string) => {
    const clean = (textOverride ?? input).trim();
    if (!clean || chatMutation.isPending) return;
    setMessages((prev) => [...prev, { id: `u_${Date.now()}`, role: 'user', content: clean }]);
    setInput('');
    chatMutation.mutate(clean);
  };

  const applyProviderPreset = (next: AIProviderType) => {
    setProvider(next);
    if (next === 'gemini') {
      setModel('gemini-3.5-flash-lite');
      setBaseUrl('');
    } else if (next === 'openai_compatible') {
      setModel('qwen2.5:7b');
      setBaseUrl('http://localhost:11434/v1');
    } else {
      setModel('offline-demo');
      setBaseUrl('');
    }
  };

  const capabilities = motionStatusQuery.data?.capabilities;
  const isMock = capabilities?.driver === 'mock';
  const canExecute = isMock || Boolean(capabilities?.physical_motion_enabled);
  const runner = runnerQuery.data?.runner;
  const aiCfg = aiConfigQuery.data?.config;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* LEFT COLUMN: 3D Digital Twin Preview + AI Provider Setup */}
      <div className="space-y-4 lg:col-span-5">
        <div className="space-y-2.5">
          <RobotScene ghostJointsDeg={simGhostJoints} minHeightClass="h-[360px]" />

          {(simRunning || simStatusText) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-[#087FC1]">
                <Eye className={`h-4 w-4 ${simRunning ? 'animate-pulse' : ''}`} />
                <span>{simStatusText}</span>
              </div>
              <div className="flex items-center gap-2">
                {simGripperPct !== null && (
                  <span className="rounded-full border border-sky-300 bg-white px-2 py-0.5 text-[11px] font-bold text-[#172B43]">
                    Gripper: {formatGripperLabel(simGripperPct)}
                  </span>
                )}
                <button
                  type="button"
                  onClick={stopSimulation}
                  className="rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-[#475569] hover:bg-slate-50"
                >
                  {simRunning ? 'Stop Sim' : 'Clear'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* AI Provider & API Key Setup Card */}
        <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <button
            type="button"
            onClick={() => setConfigOpen((v) => !v)}
            className="flex w-full items-center justify-between text-left"
          >
            <div className="flex items-center gap-2">
              <Settings2 className="h-4 w-4 text-[#087FC1]" />
              <span className="text-sm font-bold text-[#172B43]">AI Provider &amp; API Key Setup</span>
            </div>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                aiCfg?.ready ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
              }`}
            >
              {aiCfg?.ready ? <CheckCircle2 className="h-3 w-3" /> : <KeyRound className="h-3 w-3" />}
              {aiCfg?.ready ? `${aiCfg.provider} · Ready` : 'Cần API Key'}
            </span>
          </button>

          {configOpen && (
            <div className="mt-3.5 space-y-3 border-t border-[#F1F5F9] pt-3.5 text-xs">
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: 'gemini' as const, label: 'Gemini (Free)' },
                  { id: 'openai_compatible' as const, label: 'Ollama / OpenAI' },
                  { id: 'local_demo' as const, label: 'Offline Demo' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => applyProviderPreset(opt.id)}
                    className={`rounded-lg border px-2 py-2 text-[11px] font-bold transition-colors ${
                      provider === opt.id
                        ? 'border-[#087FC1] bg-[#087FC1] text-white'
                        : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {provider !== 'local_demo' && (
                <>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="space-y-1">
                      <span className="font-semibold text-[#475569]">Model</span>
                      <input
                        type="text"
                        value={model}
                        onChange={(e) => setModel(e.target.value)}
                        className="w-full rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-medium text-[#172B43] focus:border-[#087FC1] focus:outline-none"
                      />
                    </label>
                    {provider === 'openai_compatible' && (
                      <label className="space-y-1">
                        <span className="font-semibold text-[#475569]">Base URL</span>
                        <input
                          type="text"
                          value={baseUrl}
                          onChange={(e) => setBaseUrl(e.target.value)}
                          placeholder="http://localhost:11434/v1"
                          className="w-full rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-medium text-[#172B43] focus:border-[#087FC1] focus:outline-none"
                        />
                      </label>
                    )}
                  </div>

                  <label className="block space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#475569]">
                        API Key {aiCfg?.has_api_key ? `(đã lưu: ${aiCfg.masked_api_key})` : ''}
                      </span>
                      {provider === 'gemini' && (
                        <a
                          href="https://aistudio.google.com/apikey"
                          target="_blank"
                          rel="noreferrer"
                          className="font-semibold text-[#087FC1] hover:underline"
                        >
                          Lấy key miễn phí →
                        </a>
                      )}
                    </div>
                    <input
                      type="password"
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder={
                        aiCfg?.has_api_key
                          ? 'Để trống để giữ key hiện tại, hoặc dán key mới...'
                          : provider === 'gemini'
                            ? 'Dán Gemini API Key (AIza...) — lưu local, không push GitHub'
                            : 'Để trống nếu dùng Ollama local, hoặc dán OpenAI key (sk-...)'
                      }
                      className="w-full rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 text-xs text-[#172B43] focus:border-[#087FC1] focus:outline-none"
                    />
                  </label>
                </>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-[#64748B]">
                  Lưu tại <code>config/ai_settings.local.yaml</code> (đã gitignore).
                </span>
                <button
                  type="button"
                  disabled={saveConfigMutation.isPending}
                  onClick={() => saveConfigMutation.mutate()}
                  className="rounded-lg bg-[#087FC1] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#076EA8] disabled:opacity-50"
                >
                  {saveConfigMutation.isPending ? 'Đang lưu...' : 'Save Config'}
                </button>
              </div>

              {configMsg && (
                <div
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                    configMsg.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-700'
                  }`}
                >
                  {configMsg.text}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Active MCP Tools summary */}
        <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-[#087FC1]" />
              <span className="text-xs font-bold text-[#172B43]">MCP Tools Connected</span>
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
              <ShieldCheck className="h-3.5 w-3.5" />
              Human-in-the-loop
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(aiCfg?.tools ?? []).map((t) => (
              <span
                key={t}
                className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#475569]"
              >
                {t}
              </span>
            ))}
          </div>
        </section>
      </div>

      {/* RIGHT COLUMN: AI Copilot Chat + Proposed Action Plan Cards */}
      <div className="flex h-[680px] flex-col rounded-xl border border-[#E2E8F0] bg-white shadow-xs lg:col-span-7">
        {/* Chat Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-[#087FC1]">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#172B43]">FR5 AI / MCP Copilot</h2>
              <p className="text-[11px] text-[#64748B]">
                Xem kế hoạch AI hoặc MCP và quyết định có chạy hay không.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                stopSimulation();
                setExecFeedback(null);
                setMessages((prev) => prev.slice(0, 1));
              }}
              className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#475569] hover:bg-[#F8FAFC]"
            >
              Clear Chat
            </button>
            <button
              type="button"
              disabled={stopMutation.isPending}
              onClick={() => stopMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              <Square className="h-3.5 w-3.5" />
              STOP
            </button>
          </div>
        </div>

        <label className="flex items-center gap-2 border-b border-[#F1F5F9] px-4 py-2 text-xs text-[#475569]">
          Khóa phê duyệt
          <input
            className="rounded border border-[#E2E8F0] px-2 py-1"
            type="password"
            autoComplete="off"
            value={operatorToken}
            onChange={(event) => setOperatorToken(event.target.value)}
          />
        </label>

        {/* Quick prompts */}
        <div className="flex flex-wrap gap-1.5 border-b border-[#F1F5F9] bg-[#FAFBFD] px-4 py-2.5">
          {QUICK_PROMPTS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={chatMutation.isPending}
              onClick={() => handleSend(q)}
              className="rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#334155] hover:border-[#087FC1] hover:text-[#087FC1] disabled:opacity-45"
            >
              {q}
            </button>
          ))}
        </div>

        {/* Execution feedback banner */}
        {(execFeedback || (runner && runner.running)) && (
          <div
            className={`mx-4 mt-3 flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-semibold ${
              runner?.running
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : execFeedback?.ok
                  ? 'border-sky-200 bg-sky-50 text-[#087FC1]'
                  : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            <span>{runner?.running ? runner.message : execFeedback?.text}</span>
          </div>
        )}

        {/* Chat Messages */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {[...messages, ...mcpMessages].map((msg) => (
            <div key={msg.id} className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              {msg.role === 'assistant' && (
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-sky-100 text-[#087FC1]">
                  <Bot className="h-4 w-4" />
                </div>
              )}

              <div className={`max-w-[85%] space-y-2 ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
                <div
                  className={`whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-xs leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-[#087FC1] text-white'
                      : msg.error
                        ? 'border border-rose-200 bg-rose-50 text-rose-800'
                        : 'border border-[#E2E8F0] bg-[#F8FAFC] text-[#172B43]'
                  }`}
                >
                  {msg.content}
                </div>

                {/* Read-only MCP tool call chips */}
                {msg.toolCalls && msg.toolCalls.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {msg.toolCalls.map((tc, i) => (
                      <span
                        key={`${msg.id}_tc_${i}`}
                        className="inline-flex items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2 py-0.5 font-mono text-[10px] text-[#64748B]"
                      >
                        <Wrench className="h-2.5 w-2.5 text-[#087FC1]" />
                        {tc.tool}
                      </span>
                    ))}
                  </div>
                )}

                {/* Proposed Action Plan Card (Simulate 3D + Approve & Run) */}
                {msg.proposedPlan && (
                  <div className="rounded-xl border border-sky-200 bg-white p-3.5 shadow-xs space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-[#172B43]">
                          Proposed Plan: {msg.proposedPlan.name}
                        </div>
                        <div className="text-[11px] text-[#64748B]">{msg.proposedPlan.summary}</div>
                      </div>
                      <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-[#087FC1]">
                        {msg.proposedPlan.steps.length} steps · {msg.proposedPlan.loop_count || '∞'} vòng
                      </span>
                    </div>

                    <div className="space-y-1 rounded-lg bg-[#F8FAFC] p-2 text-[11px]">
                      {msg.proposedPlan.steps.map((st, idx) => (
                        <div key={`${msg.id}_st_${idx}`} className="flex items-center justify-between text-[#334155]">
                          <span>
                            <strong className="text-[#087FC1]">{idx + 1}.</strong>{' '}
                            <span className="font-semibold uppercase text-[10px] text-[#64748B]">{st.type}</span> —{' '}
                            {st.label}
                          </span>
                          {st.type === 'move_j' && <span className="text-[#64748B]">{st.joints_deg?.join(', ')}° · {st.speed_pct}%</span>}
                          {st.type === 'gripper' && <span className="text-[#64748B]">ID {st.gripper_index} · Vị trí {st.gripper_pos_pct}% · Lực {st.gripper_force_pct}%</span>}
                          {st.type === 'wait' && <span className="text-[#64748B]">{st.wait_sec}s</span>}
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => startSimulation(msg.proposedPlan!.steps)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#087FC1] bg-sky-50 px-3 py-1.5 text-xs font-bold text-[#087FC1] hover:bg-sky-100"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Simulate 3D
                      </button>

                      <button
                        type="button"
                        disabled={!connected || !canExecute || Boolean(runner?.running) || executePlanMutation.isPending}
                        onClick={() => executePlanMutation.mutate(msg.proposedPlan!)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-45"
                      >
                        <Play className="h-3.5 w-3.5" />
                        Approve &amp; Run
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {msg.role === 'user' && (
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-200 text-[#172B43]">
                  <User className="h-4 w-4" />
                </div>
              )}
            </div>
          ))}

          {chatMutation.isPending && (
            <div className="flex items-center gap-2 text-xs text-[#64748B]">
              <Bot className="h-4 w-4 animate-pulse text-[#087FC1]" />
              <span>AI đang phân tích &amp; gọi MCP tools...</span>
            </div>
          )}
          <div ref={chatEndRef} />
        </div>

        {/* Chat Input Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="flex items-center gap-2 border-t border-[#E2E8F0] p-3.5"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Nhập yêu cầu cho FR5 (vd: 'Lấy vật ở p1 rồi thả sang p2', 'Đóng kẹp 100%')..."
            className="flex-1 rounded-lg border border-[#CBD5E1] px-3.5 py-2.5 text-xs text-[#172B43] focus:border-[#087FC1] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!input.trim() || chatMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#087FC1] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#076EA8] disabled:opacity-45"
          >
            <Send className="h-4 w-4" />
            Gửi
          </button>
        </form>
      </div>
    </div>
  );
};
