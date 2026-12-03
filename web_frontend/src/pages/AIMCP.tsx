import React, { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  CheckCircle2,
  ChevronDown,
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
  X,
} from "lucide-react";
import { robotApi } from "../services/robotApi";
import { stopFeedback } from "../services/stopFeedback";
import { useRobotStore } from "../stores/robotStore";
import { useUiStore } from "../stores/uiStore";
import type {
  AIProposedPlan,
  AIProviderType,
  AIToolCallLog,
  ActionStep,
} from "../types/robot";

interface ChatBubble {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: AIToolCallLog[];
  proposedPlan?: AIProposedPlan | null;
  error?: boolean;
}

function renderChatInline(text: string) {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).map((part, index) => {
    if (index % 2 === 0) return part;
    if (part.startsWith("`")) {
      return (
        <code key={index} className="rounded bg-[#0D2032] px-1 text-[0.95em]">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <strong key={index}>{part.slice(2, -2)}</strong>;
  });
}

function AssistantMessage({ content }: { content: string }) {
  const blocks = content.replace(/\r\n/g, "\n").split(
    /(^[\t ]*[-+*][\t ]+.+(?:\n[\t ]*[-+*][\t ]+.+)*|^[\t ]*\d+[.)][\t ]+.+(?:\n[\t ]*\d+[.)][\t ]+.+)*)/m,
  );

  return (
    <div className="space-y-2 break-words">
      {blocks.map((block, index) => {
        if (!block.trim()) return null;
        if (index % 2 === 0) {
          return <p key={index}>{renderChatInline(block.trim())}</p>;
        }
        const ordered = /^\s*\d/.test(block);
        const List = ordered ? "ol" : "ul";
        return (
          <List key={index} className={`space-y-1 pl-5 ${ordered ? "list-decimal" : "list-disc"}`}>
            {block.split("\n").map((line, lineIndex) => (
              <li key={lineIndex}>
                {renderChatInline(line.replace(/^\s*(?:[-+*]|\d+[.)])\s+/, ""))}
              </li>
            ))}
          </List>
        );
      })}
    </div>
  );
}

const easeInOutCubic = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

const formatGripperLabel = (posPct: number) => {
  if (posPct <= 5) return `Open (${posPct}%)`;
  if (posPct >= 95) return `Close (${posPct}%)`;
  return `Grip ${posPct}%`;
};

const QUICK_PROMPTS = [
  "Kiểm tra trạng thái robot",
  "Đọc cảm biến lực 6 trục",
  "Liệt kê Teach Points & Teach Actions",
  "Mở kẹp gripper 0%",
  "Đóng kẹp gripper 100%",
];

export const AIMCP: React.FC = () => {
  const queryClient = useQueryClient();
  const status = useRobotStore((s) => s.status);
  const connected = Boolean(status?.connected);

  // Provider setup state
  const [provider, setProvider] = useState<AIProviderType>("gemini");
  const [model, setModel] = useState("gemini-3.5-flash-lite");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [proxyUrl, setProxyUrl] = useState("");
  const [useOsTrust, setUseOsTrust] = useState(true);
  const [activeDrawer, setActiveDrawer] = useState<"provider" | "mcp" | null>(
    null,
  );
  const [configMsg, setConfigMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // Chat state
  const [input, setInput] = useState(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("q") ?? "";
  });
  const [messages, setMessages] = useState<ChatBubble[]>([
    {
      id: "welcome",
      role: "assistant",
      content:
        "TeleKin xin chào, tôi có thể giúp gì cho bạn!",
    },
  ]);
  const [execFeedback, setExecFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // 3D Simulation state (pure visual ghost preview, zero robot commands)
  const [simRunning, setSimRunning] = useState(false);
  const [simGhostJoints, setSimGhostJoints] = useState<number[] | null>(null);
  const [simGripperPct, setSimGripperPct] = useState<number | null>(null);
  const [simStatusText, setSimStatusText] = useState("");
  const simCancelRef = useRef(false);
  const simRafRef = useRef<number | null>(null);

  const aiConfigQuery = useQuery({
    queryKey: ["ai-config"],
    queryFn: robotApi.getAiConfig,
    refetchOnWindowFocus: false,
  });

  const motionStatusQuery = useQuery({
    queryKey: ["motion-status"],
    queryFn: robotApi.getMotionStatus,
    refetchInterval: 2500,
  });

  const runnerQuery = useQuery({
    queryKey: ["action-runner-status"],
    queryFn: robotApi.getActionRunnerStatus,
    refetchInterval: 600,
  });

  const mcpPlansQuery = useQuery({
    queryKey: ["mcp-pending-plans"],
    queryFn: robotApi.listMcpPlans,
    refetchInterval: 2500,
  });
  const mcpMessages: ChatBubble[] = (mcpPlansQuery.data?.plans ?? []).map(
    (plan) => ({
      id: plan.plan_id,
      role: "assistant",
      content: "External MCP đang chờ người vận hành phê duyệt.",
      proposedPlan: plan,
    }),
  );

  useEffect(() => {
    const cfg = aiConfigQuery.data?.config;
    if (!cfg) return;
    setProvider(cfg.provider);
    setModel(cfg.model);
    setBaseUrl(cfg.base_url);
    setProxyUrl(cfg.proxy_url);
    setUseOsTrust(cfg.use_os_trust);
    if (cfg.provider === "devmate" && !cfg.connection?.verified) {
      setActiveDrawer("provider");
    } else if (cfg.ready && cfg.provider !== "devmate") {
      setActiveDrawer((cur) => (cur === "provider" ? null : cur));
    }
  }, [aiConfigQuery.data]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView?.({ behavior: "smooth" });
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
    setSimStatusText("");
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

      const firstPose = stepsToSim.find(
        (s) => s.type === "move_j" && s.joints_deg?.length === 6,
      )?.joints_deg;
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
          setSimStatusText(
            "Đã phát xong preview 3D. Preview chưa đánh giá va chạm, vùng làm việc hoặc quỹ đạo thực.",
          );
          setSimRunning(false);
          return;
        }
        const step = stepsToSim[stepIdx];
        if (step.type === "move_j" && step.joints_deg?.length === 6) {
          const fromJ = [...currentPose];
          const toJ = [...step.joints_deg];
          const maxDelta = Math.max(
            ...fromJ.map((v, i) => Math.abs(toJ[i] - v)),
            1,
          );
          const spd = Math.max(5, Math.min(100, step.speed_pct ?? 30));
          const durMs = Math.max(
            500,
            Math.min(3200, (maxDelta / (spd * 1.4)) * 1000),
          );
          const t0 = performance.now();
          setSimStatusText(
            `Sim ${stepIdx + 1}/${stepsToSim.length}: MoveJ → ${step.label} (${spd}%)`,
          );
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

        if (step.type === "gripper") {
          const pos = step.gripper_pos_pct ?? 0;
          setSimGripperPct(pos);
          setSimStatusText(
            `Sim ${stepIdx + 1}/${stepsToSim.length}: Gripper ID ${step.gripper_index ?? 2} → ${formatGripperLabel(pos)}`,
          );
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
        setSimStatusText(
          `Sim ${stepIdx + 1}/${stepsToSim.length}: Wait ${waitSec.toFixed(1)}s`,
        );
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
        model: model.trim(),
        base_url: baseUrl.trim(),
        api_key: apiKeyInput.trim() || null,
        proxy_url: proxyUrl.trim(),
        use_os_trust: useOsTrust,
      }),
    onSuccess: (res) => {
      queryClient.setQueryData(["ai-config"], res);
      setApiKeyInput("");
      setConfigMsg({
        ok: true,
        text: `Đã lưu cấu hình (${res.config.provider} · ${res.config.model}).`,
      });
      if (res.config.ready && res.config.provider !== "devmate")
        setActiveDrawer(null);
    },
    onError: (err: unknown) => {
      setConfigMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Lưu cấu hình thất bại.",
      });
    },
  });

  const testConnectionMutation = useMutation({
    mutationFn: robotApi.testAiConnection,
    onMutate: () => setConfigMsg(null),
    onSuccess: (res) => queryClient.setQueryData(["ai-config"], res),
    onError: (err: Error) => setConfigMsg({ ok: false, text: err.message }),
  });

  const chatMutation = useMutation({
    mutationFn: (text: string) => {
      // Only send completed user->assistant pairs (drop unanswered/failed turns so an old error never poisons new prompts)
      const validMsgs = messages.filter((m) => m.id !== "welcome");
      const pairs: Array<{ role: "user" | "assistant"; content: string }> = [];
      for (let i = 0; i < validMsgs.length - 1; i += 1) {
        const cur = validMsgs[i];
        const nxt = validMsgs[i + 1];
        if (cur.role === "user" && nxt.role === "assistant" && !nxt.error) {
          pairs.push({ role: "user", content: cur.content });
          pairs.push({ role: "assistant", content: nxt.content });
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
          role: "assistant",
          content: res.reply,
          toolCalls: res.tool_calls,
          proposedPlan: res.proposed_plan,
        },
      ]);
    },
    onError: (err: unknown) => {
      const errMsg = err instanceof Error ? err.message : "Gọi AI thất bại.";
      useUiStore.getState().showErrorAlert(errMsg);
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: "assistant",
          content: errMsg,
          error: true,
        },
      ]);
    },
  });

  const executePlanMutation = useMutation({
    mutationFn: (plan: AIProposedPlan) => robotApi.executeAiPlan(plan.plan_id),
    onSuccess: (_, plan) => {
      stopSimulation();
      queryClient.invalidateQueries({ queryKey: ["action-runner-status"] });
      queryClient.invalidateQueries({ queryKey: ["mcp-pending-plans"] });
      setExecFeedback({
        ok: true,
        text: `Đã duyệt & đang chạy "${plan.name}" trên robot!`,
      });
    },
    onError: (err: unknown) => {
      setExecFeedback({
        ok: false,
        text:
          err instanceof Error ? err.message : "Không thể thực thi kế hoạch.",
      });
    },
  });

  const stopMutation = useMutation({
    mutationFn: () => robotApi.stopAction(),
    onSuccess: ({ runner }) => {
      stopSimulation();
      queryClient.invalidateQueries({ queryKey: ["action-runner-status"] });
      queryClient.invalidateQueries({ queryKey: ["mcp-pending-plans"] });
      setExecFeedback({
        ok: runner.stop_outcome !== "unknown",
        text: stopFeedback[runner.stop_outcome],
      });
    },
    onError: (err) => setExecFeedback({ ok: false, text: err.message }),
  });

  const handleSend = (textOverride?: string) => {
    const clean = (textOverride ?? input).trim();
    if (!clean || chatMutation.isPending) return;
    setMessages((prev) => [
      ...prev,
      { id: `u_${Date.now()}`, role: "user", content: clean },
    ]);
    setInput("");
    chatMutation.mutate(clean);
  };

  const applyProviderPreset = (next: AIProviderType) => {
    if (next === provider) return;
    setProvider(next);
    setApiKeyInput("");
    setConfigMsg(null);
    const saved = aiConfigQuery.data?.config;
    if (saved?.provider === next) {
      setModel(saved.model);
      setBaseUrl(saved.base_url);
    } else if (next === "devmate") {
      setModel("claude-haiku-5-5");
      setBaseUrl("https://devmate.bosch.com/api/v3");
    } else if (next === "gemini") {
      setModel("gemini-3.5-flash-lite");
      setBaseUrl("");
    } else if (next === "openai_compatible") {
      setModel("qwen2.5:7b");
      setBaseUrl("http://localhost:11434/v1");
    } else {
      setModel("offline-demo");
      setBaseUrl("");
    }
  };

  const capabilities = motionStatusQuery.data?.capabilities;
  const isMock = capabilities?.driver === "mock";
  const canExecute = isMock || Boolean(capabilities?.physical_motion_enabled);
  const runner = runnerQuery.data?.runner;
  const aiCfg = aiConfigQuery.data?.config;
  const isDevmate = provider === "devmate";
  const hasSavedKey =
    aiCfg?.provider === provider &&
    aiCfg.has_api_key &&
    (provider === "gemini" || aiCfg.base_url === baseUrl.trim());
  const configDirty =
    !aiCfg ||
    provider !== aiCfg.provider ||
    model.trim() !== aiCfg.model ||
    baseUrl.trim() !== aiCfg.base_url ||
    Boolean(apiKeyInput.trim()) ||
    (isDevmate &&
      (proxyUrl.trim() !== aiCfg.proxy_url ||
        useOsTrust !== aiCfg.use_os_trust));
  const connection = isDevmate && !configDirty ? aiCfg.connection : null;
  const configBusy =
    saveConfigMutation.isPending || testConnectionMutation.isPending;
  const providerReady = isDevmate
    ? connection?.verified
    : !configDirty && aiCfg?.ready;

  const setGhostJointsDeg = useUiStore((s) => s.setGhostJointsDeg);
  const showErrorAlert = useUiStore((s) => s.showErrorAlert);
  const lastRunnerFailRef = useRef<string | null>(null);
  useEffect(() => {
    setGhostJointsDeg(simGhostJoints);
  }, [simGhostJoints, setGhostJointsDeg]);
  useEffect(() => () => setGhostJointsDeg(null), [setGhostJointsDeg]);
  useEffect(() => {
    if (execFeedback && !execFeedback.ok) showErrorAlert(execFeedback.text);
  }, [execFeedback, showErrorAlert]);
  useEffect(() => {
    if (configMsg && !configMsg.ok) showErrorAlert(configMsg.text);
  }, [configMsg, showErrorAlert]);
  useEffect(() => {
    if (runner?.state === "failed" && runner.message) {
      if (runner.message !== lastRunnerFailRef.current) {
        lastRunnerFailRef.current = runner.message;
        showErrorAlert(runner.message);
      }
    } else if (runner?.state && runner.state !== "failed") {
      lastRunnerFailRef.current = null;
    }
  }, [runner?.state, runner?.message, showErrorAlert]);

  const providerLabel =
    provider === "devmate"
      ? "Bosch Devmate"
      : provider === "gemini"
        ? "Gemini"
        : provider === "openai_compatible"
          ? "Ollama / OpenAI"
          : "Offline Demo";

  const statusLabel = isDevmate
    ? connection?.verified
      ? "Devmate verified"
      : "Devmate unverified"
    : providerReady
      ? "Ready"
      : "API Setup";

  const toolList = aiCfg?.tools ?? [];

  return (
    <div className="flex h-full min-h-[560px] flex-col rounded-xl border border-[#25465D] bg-[#0D2032] shadow-xs">
      {/* Chat Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#25465D] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#06B6D4] text-white shadow-xs">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-[#F1F5F9]">
                TeleKin AI / MCP Copilot
              </h2>
              <span className="hidden items-center gap-1 rounded-full bg-emerald-950/60 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 sm:inline-flex">
                <ShieldCheck className="h-3 w-3" />
                Human-in-the-loop
              </span>
            </div>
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
            className="rounded-lg border border-[#25465D] bg-[#0D2032] px-2.5 py-1.5 text-xs font-semibold text-[#A5BACB] hover:bg-[#19374D]"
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

      {/* Quick prompts */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#25465D]/60 bg-[#091827] px-4 py-2">
        {QUICK_PROMPTS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={chatMutation.isPending}
            onClick={() => handleSend(q)}
            className="rounded-full border border-[#25465D] bg-[#0D2032] px-2.5 py-1 text-[11px] font-semibold text-[#CBD5E1] hover:border-[#0D9488] hover:text-[#00C9B7] disabled:opacity-45"
          >
            {q}
          </button>
        ))}
      </div>

      {/* 3D Simulation live status strip */}
      {(simRunning || simStatusText) && (
        <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#00C9B7]/40 bg-[#00C9B7]/12 px-3.5 py-2 text-xs">
          <div className="flex items-center gap-2 font-semibold text-[#00C9B7]">
            <Eye className={`h-4 w-4 ${simRunning ? "animate-pulse" : ""}`} />
            <span>{simStatusText}</span>
          </div>
          <div className="flex items-center gap-2">
            {simGripperPct !== null && (
              <span className="rounded-full border border-[#00C9B7]/50 bg-[#0D2032] px-2 py-0.5 text-[11px] font-bold text-[#F1F5F9]">
                Gripper: {formatGripperLabel(simGripperPct)}
              </span>
            )}
            <button
              type="button"
              onClick={stopSimulation}
              className="rounded-md border border-[#365C78] bg-[#0D2032] px-2 py-0.5 text-[11px] font-semibold text-[#A5BACB] hover:bg-[#091827]"
            >
              {simRunning ? "Stop Sim" : "Clear"}
            </button>
          </div>
        </div>
      )}

      {/* Execution feedback banner */}
      {(execFeedback || (runner && runner.running)) && (
        <div
          className={`mx-4 mt-3 flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-semibold ${runner?.running
            ? "border-emerald-500/40 bg-emerald-950/60 text-emerald-200"
            : execFeedback?.ok
              ? "border-[#00C9B7]/40 bg-[#00C9B7]/12 text-[#00C9B7]"
              : "border-rose-500/45 bg-rose-950/60 text-rose-300"
            }`}
        >
          <span>{runner?.running ? runner.message : execFeedback?.text}</span>
        </div>
      )}

      {/* Chat Messages */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {[...messages, ...mcpMessages].map((msg) => (
          <div
            key={msg.id}
            className={`flex gap-3 ${msg.role === "user" ? "justify-end" : "justify-start"}`}
          >
            {msg.role === "assistant" && (
              <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#00C9B7]/20 text-[#00C9B7]">
                <Bot className="h-4 w-4" />
              </div>
            )}

            <div
              className={`max-w-[88%] space-y-2 ${msg.role === "user" ? "items-end" : "items-start"}`}
            >
              <div
                className={`whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-xs leading-relaxed ${msg.role === "user"
                  ? "bg-[#00A89A] text-white"
                  : msg.error
                    ? "border border-rose-500/45 bg-rose-950/60 text-rose-200"
                    : "border border-[#25465D] bg-[#091827] text-[#F1F5F9]"
                  }`}
              >
                {msg.role === "assistant" && !msg.error
                  ? <AssistantMessage content={msg.content} />
                  : msg.content}
              </div>

              {/* Read-only MCP tool call chips */}
              {msg.toolCalls && msg.toolCalls.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {msg.toolCalls.map((tc, i) => (
                    <span
                      key={`${msg.id}_tc_${i}`}
                      className="inline-flex items-center gap-1 rounded-md border border-[#25465D] bg-[#0D2032] px-2 py-0.5 font-mono text-[10px] text-[#849AAF]"
                    >
                      <Wrench className="h-2.5 w-2.5 text-[#00C9B7]" />
                      {tc.tool}
                    </span>
                  ))}
                </div>
              )}

              {/* Proposed Action Plan Card (Simulate 3D + Approve & Run) */}
              {msg.proposedPlan && (
                <div className="space-y-2.5 rounded-xl border border-[#00C9B7]/40 bg-[#0D2032] p-3.5 shadow-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-[#F1F5F9]">
                        Proposed Plan: {msg.proposedPlan.name}
                      </div>
                      <div className="text-[11px] text-[#849AAF]">
                        {msg.proposedPlan.summary}
                      </div>
                    </div>
                    <span className="rounded-full bg-[#00C9B7]/12 px-2 py-0.5 text-[10px] font-bold text-[#00C9B7]">
                      {msg.proposedPlan.steps.length} steps ·{" "}
                      {msg.proposedPlan.loop_count || "∞"} vòng
                    </span>
                  </div>

                  <div className="space-y-1 rounded-lg bg-[#091827] p-2 text-[11px]">
                    {msg.proposedPlan.steps.map((st, idx) => (
                      <div
                        key={`${msg.id}_st_${idx}`}
                        className="flex items-center justify-between text-[#CBD5E1]"
                      >
                        <span>
                          <strong className="text-[#00C9B7]">{idx + 1}.</strong>{" "}
                          <span className="font-semibold uppercase text-[10px] text-[#849AAF]">
                            {st.type}
                          </span>{" "}
                          — {st.label}
                        </span>
                        {st.type === "move_j" && (
                          <span className="text-[#849AAF]">
                            {st.joints_deg?.join(", ")}° · {st.speed_pct}%
                          </span>
                        )}
                        {st.type === "gripper" && (
                          <span className="text-[#849AAF]">
                            ID {st.gripper_index} · Vị trí {st.gripper_pos_pct}%
                            · Lực {st.gripper_force_pct}%
                          </span>
                        )}
                        {st.type === "wait" && (
                          <span className="text-[#849AAF]">{st.wait_sec}s</span>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => startSimulation(msg.proposedPlan!.steps)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#0D9488] bg-[#00C9B7]/12 px-3 py-1.5 text-xs font-bold text-[#00C9B7] hover:bg-[#00C9B7]/20"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Simulate 3D
                    </button>

                    <button
                      type="button"
                      disabled={
                        !connected ||
                        !canExecute ||
                        Boolean(runner?.running) ||
                        executePlanMutation.isPending
                      }
                      onClick={() =>
                        executePlanMutation.mutate(msg.proposedPlan!)
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-45"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Approve &amp; Run
                    </button>
                  </div>
                </div>
              )}
            </div>

            {msg.role === "user" && (
              <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-200 text-[#F1F5F9]">
                <User className="h-4 w-4" />
              </div>
            )}
          </div>
        ))}

        {chatMutation.isPending && (
          <div className="flex items-center gap-2 text-xs text-[#849AAF]">
            <Bot className="h-4 w-4 animate-pulse text-[#00C9B7]" />
            <span>AI đang phân tích &amp; gọi MCP tools...</span>
          </div>
        )}
        <div ref={chatEndRef} />
      </div>

      {/* Codex / Claude Code Style Integrated Composer + Upward Popovers */}
      <div className="relative border-t border-[#25465D] bg-[#091827] p-3">
        {/* Popover 1: AI Provider & API Key Setup */}
        {activeDrawer === "provider" && (
          <div className="absolute bottom-full left-3 right-3 z-20 mb-2 max-h-[420px] overflow-y-auto rounded-xl border border-[#365C78] bg-[#0D2032] p-4 shadow-lg">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Settings2 className="h-4 w-4 text-[#00C9B7]" />
                <span className="text-xs font-bold text-[#F1F5F9]">
                  AI Provider &amp; API Key Setup
                </span>
              </div>
              <button
                type="button"
                aria-label="Close AI setup"
                onClick={() => setActiveDrawer(null)}
                className="rounded-md p-1 text-[#849AAF] hover:bg-[#19374D] hover:text-[#F1F5F9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {[
                  { id: "devmate" as const, label: "Bosch Devmate" },
                  { id: "gemini" as const, label: "Gemini" },
                  {
                    id: "openai_compatible" as const,
                    label: "Ollama / OpenAI",
                  },
                  { id: "local_demo" as const, label: "Offline Demo" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => applyProviderPreset(opt.id)}
                    disabled={configBusy}
                    aria-pressed={provider === opt.id}
                    className={`rounded-lg border px-2 py-2 text-[11px] font-bold transition-colors ${provider === opt.id
                      ? "border-[#0D9488] bg-[#00A89A] text-white"
                      : "border-[#25465D] bg-[#0D2032] text-[#A5BACB] hover:bg-[#19374D]"
                      }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {provider !== "local_demo" && (
                <>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="space-y-1">
                      <span className="font-semibold text-[#A5BACB]">
                        Model
                      </span>
                      <input
                        type="text"
                        disabled={configBusy}
                        value={model}
                        onChange={(e) => setModel(e.target.value)}
                        className="w-full rounded-lg border border-[#365C78] bg-[#091827] px-2.5 py-1.5 text-xs font-medium text-[#F1F5F9] placeholder:text-[#849AAF] focus:border-[#00C9B7] focus:outline-none"
                      />
                    </label>
                    {(isDevmate || provider === "openai_compatible") && (
                      <label className="space-y-1">
                        <span className="font-semibold text-[#A5BACB]">
                          Base URL
                        </span>
                        <input
                          type="text"
                          disabled={configBusy}
                          value={baseUrl}
                          onChange={(e) => setBaseUrl(e.target.value)}
                          placeholder={
                            isDevmate
                              ? "https://devmate.bosch.com/api/v3"
                              : "http://localhost:11434/v1"
                          }
                          className="w-full rounded-lg border border-[#365C78] bg-[#091827] px-2.5 py-1.5 text-xs font-medium text-[#F1F5F9] placeholder:text-[#849AAF] focus:border-[#00C9B7] focus:outline-none"
                        />
                      </label>
                    )}
                  </div>

                  {isDevmate && (
                    <div className="space-y-2.5">
                      <label className="block space-y-1">
                        <span className="font-semibold text-[#A5BACB]">
                          Corporate proxy URL
                        </span>
                        <input
                          type="text"
                          disabled={configBusy}
                          value={proxyUrl}
                          onChange={(e) => setProxyUrl(e.target.value)}
                          placeholder="Optional HTTP or HTTPS proxy URL"
                          className="w-full rounded-lg border border-[#365C78] bg-[#091827] px-2.5 py-1.5 text-xs text-[#F1F5F9] placeholder:text-[#849AAF] focus:border-[#00C9B7] focus:outline-none"
                        />
                      </label>
                      <label className="flex items-center gap-2 font-semibold text-[#A5BACB]">
                        <input
                          type="checkbox"
                          checked={useOsTrust}
                          disabled={configBusy}
                          onChange={(e) => setUseOsTrust(e.target.checked)}
                          className="accent-[#00C9B7]"
                        />
                        Use OS certificate trust
                      </label>
                    </div>
                  )}

                  <label className="block space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#A5BACB]">
                        {isDevmate ? "Personal Access Token" : "API Key"}
                        {hasSavedKey ? " (saved)" : ""}
                      </span>
                      {provider === "gemini" && (
                        <a
                          href="https://aistudio.google.com/apikey"
                          target="_blank"
                          rel="noreferrer"
                          className="font-semibold text-[#00C9B7] hover:underline"
                        >
                          Lấy key miễn phí →
                        </a>
                      )}
                    </div>
                    <input
                      type="password"
                      autoComplete="new-password"
                      disabled={configBusy}
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder={
                        hasSavedKey
                          ? "Leave blank to keep the saved credential"
                          : isDevmate
                            ? "Devmate PAT"
                            : provider === "gemini"
                              ? "Gemini API Key"
                              : "Optional for Ollama local"
                      }
                      className="w-full rounded-lg border border-[#365C78] bg-[#091827] px-2.5 py-1.5 text-xs text-[#F1F5F9] placeholder:text-[#849AAF] focus:border-[#00C9B7] focus:outline-none"
                    />
                  </label>
                </>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-[#849AAF]">
                  Lưu tại <code>config/ai_settings.local.yaml</code> (đã
                  gitignore).
                </span>
                <div className="flex items-center gap-2">
                  {isDevmate && (
                    <button
                      type="button"
                      disabled={configDirty || !hasSavedKey || configBusy}
                      onClick={() => testConnectionMutation.mutate()}
                      className="rounded-lg border border-[#0D9488] px-3 py-1.5 text-xs font-bold text-[#00C9B7] disabled:opacity-50"
                    >
                      {testConnectionMutation.isPending
                        ? "Testing..."
                        : "Test Connection"}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={configBusy}
                    onClick={() => saveConfigMutation.mutate()}
                    className="rounded-lg bg-[#00A89A] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#00C9B7] disabled:opacity-50"
                  >
                    {saveConfigMutation.isPending
                      ? "Đang lưu..."
                      : "Save Config"}
                  </button>
                </div>
              </div>

              {isDevmate && configDirty && (
                <p className="text-[11px] text-[#849AAF]">
                  Save Config to test these settings.
                </p>
              )}
              {connection && (
                <div
                  role="status"
                  className="rounded-lg border border-[#25465D] px-2.5 py-1.5 text-[11px] text-[#A5BACB]"
                >
                  <p>{connection.message}</p>
                  {connection.tool_message && <p>{connection.tool_message}</p>}
                </div>
              )}

              {configMsg && (
                <div
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${configMsg.ok
                    ? "border-emerald-500/40 bg-emerald-950/60 text-emerald-200"
                    : "border-rose-500/45 bg-rose-950/60 text-rose-300"
                    }`}
                >
                  {configMsg.text}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Popover 2: MCP Tools Connected */}
        {activeDrawer === "mcp" && (
          <div className="absolute bottom-full left-3 right-3 z-20 mb-2 rounded-xl border border-[#365C78] bg-[#0D2032] p-4 shadow-lg">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-[#00C9B7]" />
                <span className="text-xs font-bold text-[#F1F5F9]">
                  MCP Tools Connected ({toolList.length})
                </span>
              </div>
              <button
                type="button"
                aria-label="Close MCP tools"
                onClick={() => setActiveDrawer(null)}
                className="rounded-md p-1 text-[#849AAF] hover:bg-[#19374D] hover:text-[#F1F5F9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {toolList.map((t) => (
                <span
                  key={t}
                  className="rounded-md border border-[#25465D] bg-[#091827] px-2 py-1 font-mono text-[11px] font-semibold text-[#CBD5E1]"
                >
                  {t}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Unified Composer Box (Input + Integrated Controls Toolbar) */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="rounded-xl border border-[#365C78] bg-[#0D2032] p-2.5 shadow-2xs transition-colors focus-within:border-[#0D9488]"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Nhập yêu cầu cho FR5 (vd: 'Lấy vật ở p1 rồi thả sang p2', 'Đóng kẹp 100%')..."
            className="w-full bg-transparent px-1.5 py-1 text-xs text-[#F1F5F9] placeholder:text-[#94A3B8] focus:outline-none"
          />

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#25465D]/60 pt-2">
            {/* Compact Codex/Claude-style dropdown pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setActiveDrawer((d) => (d === "provider" ? null : "provider"))
                }
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${activeDrawer === "provider"
                  ? "border-[#0D9488] bg-[#00C9B7]/12 text-[#00C9B7]"
                  : "border-[#25465D] bg-[#091827] text-[#CBD5E1] hover:border-[#0D9488] hover:text-[#00C9B7]"
                  }`}
              >
                <Settings2 className="h-3.5 w-3.5 text-[#00C9B7]" />
                <span className="max-w-[160px] truncate">
                  {providerLabel} · {model}
                </span>
                <ChevronDown className="h-3 w-3 opacity-70" />
              </button>

              <button
                type="button"
                onClick={() =>
                  setActiveDrawer((d) => (d === "provider" ? null : "provider"))
                }
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold transition-colors ${providerReady
                  ? "border-emerald-500/40 bg-emerald-950/60 text-emerald-300 hover:bg-emerald-900/50"
                  : "border-amber-500/40 bg-amber-950/55 text-amber-200 hover:bg-amber-900/45"
                  }`}
              >
                {providerReady ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : (
                  <KeyRound className="h-3 w-3" />
                )}
                {statusLabel}
              </button>

              <button
                type="button"
                onClick={() =>
                  setActiveDrawer((d) => (d === "mcp" ? null : "mcp"))
                }
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors ${activeDrawer === "mcp"
                  ? "border-[#0D9488] bg-[#00C9B7]/12 text-[#00C9B7]"
                  : "border-[#25465D] bg-[#091827] text-[#A5BACB] hover:border-[#0D9488] hover:text-[#00C9B7]"
                  }`}
              >
                <Cpu className="h-3 w-3 text-[#00C9B7]" />
                MCP Tools ({toolList.length})
                <ChevronDown className="h-3 w-3 opacity-70" />
              </button>
            </div>

            <button
              type="submit"
              disabled={!input.trim() || chatMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#00A89A] px-3.5 py-1.5 text-xs font-bold text-white transition-colors hover:bg-[#00C9B7] disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5" />
              Gửi
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
