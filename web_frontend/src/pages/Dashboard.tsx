import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, ArrowRight, Cpu, Layers, Sparkles } from 'lucide-react';
import type { TelemetryConnectionControls } from '../hooks/useTelemetryConnection';
import { JointTelemetry } from '../components/telemetry/JointTelemetry';
import { TcpPosePanel } from '../components/telemetry/TcpPosePanel';
import { ForceSensorPanel } from '../components/telemetry/ForceSensorPanel';
import { useRobotStore } from '../stores/robotStore';

type TelemetryTab = 'joints' | 'tcp' | 'force';

function formatTitle(val: string | null | undefined, fallback: string): string {
  if (!val) return fallback;
  return val.charAt(0).toUpperCase() + val.slice(1);
}

const QUICK_PROMPTS = [
  'Kiểm tra trạng thái robot',
  'Đọc cảm biến lực 6 trục',
  'Mở kẹp gripper 0%',
];

export const Dashboard: React.FC<{ telemetry: TelemetryConnectionControls }> = () => {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<TelemetryTab>('joints');
  const [quickPrompt, setQuickPrompt] = useState('');
  const status = useRobotStore((s) => s.status);

  const robotStateLabel = !status.connected
    ? 'Offline'
    : formatTitle(status.robot_state ?? status.program_state, 'Unknown');
  const robotModeLabel = !status.connected ? '—' : formatTitle(status.robot_mode, 'Unknown');
  const mainErr = status.main_error_code ?? 0;
  const subErr = status.sub_error_code ?? 0;
  const hasFault = mainErr !== 0 || subErr !== 0 || Boolean(status.emergency_stop) || Boolean(status.collision_detected);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3.5 overflow-hidden">
      {/* Robot Status */}
      <section className="shrink-0 rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#0F172A]">Robot Status</h2>
          {hasFault && (
            <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#DC2626]">
              <Activity className="h-3 w-3" />
              Fault {mainErr}/{subErr}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="flex items-center gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-[#0F172A] shadow-2xs ring-1 ring-[#E2E8F0]">
              <Cpu className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#64748B]">Robot state</div>
              <div className="truncate text-sm font-bold text-[#0F172A]">{robotStateLabel}</div>
            </div>
          </div>

          <div className="flex items-center gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-[#0D9488] shadow-2xs ring-1 ring-[#E2E8F0]">
              <Layers className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#64748B]">Robot mode</div>
              <div className="truncate text-sm font-bold text-[#0D9488]">{robotModeLabel}</div>
            </div>
          </div>
        </div>
      </section>

      {/* Live Telemetry (fills remaining equal height cleanly) */}
      <section className="flex min-h-0 flex-1 flex-col rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
        <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#0F172A]">Live Telemetry</h2>

          <div role="tablist" aria-label="Live telemetry tabs" className="inline-flex rounded-lg bg-[#F1F5F9] p-1">
            {(
              [
                { id: 'joints', label: 'Joints' },
                { id: 'tcp', label: 'TCP Pose' },
                { id: 'force', label: 'Force' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeTab === tab.id
                    ? 'bg-teal-50 text-[#0D9488] shadow-2xs ring-1 ring-teal-200/80'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pr-0.5">
          {activeTab === 'joints' && <JointTelemetry />}
          {activeTab === 'tcp' && <TcpPosePanel />}
          {activeTab === 'force' && <ForceSensorPanel />}
        </div>
      </section>

      {/* Quick AI Copilot / Teach Action Card */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          navigate(quickPrompt.trim() ? `/ai-mcp?q=${encodeURIComponent(quickPrompt.trim())}` : '/ai-mcp');
        }}
        className="flex shrink-0 flex-col gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#06B6D4] text-white shadow-xs">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-bold text-[#0F172A]">AI Copilot / Teach Action</div>
              <p className="text-[11px] text-[#64748B]">
                Gửi lệnh nhanh cho trợ lý AI MCP hoặc mở trình dạy chuỗi hành động.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => navigate('/teach-action')}
            className="inline-flex h-8 shrink-0 items-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-semibold text-[#0F172A] transition-colors hover:border-[#0D9488] hover:bg-teal-50 hover:text-[#0D9488]"
          >
            Teach Action
          </button>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={quickPrompt}
            onChange={(e) => setQuickPrompt(e.target.value)}
            placeholder="Ask AI or open Teach Action..."
            className="h-10 min-w-0 flex-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0D9488] focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-[#0D9488] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#0F766E]"
          >
            Open AI
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {QUICK_PROMPTS.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => navigate(`/ai-mcp?q=${encodeURIComponent(chip)}`)}
              className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-[11px] font-medium text-[#475569] transition-colors hover:border-teal-300 hover:bg-teal-50 hover:text-[#0D9488]"
            >
              {chip}
            </button>
          ))}
        </div>
      </form>
    </div>
  );
};
