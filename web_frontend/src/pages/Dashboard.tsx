import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Cpu,
  Grip,
  Layers,
  Search,
  Sparkles,
} from 'lucide-react';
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
  { label: 'Kiểm tra trạng thái robot', icon: Search },
  { label: 'Đọc cảm biến lực 6 trục', icon: Activity },
  { label: 'Mở kẹp gripper 0%', icon: Grip },
] as const;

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
  const faultLabels: string[] = [];
  if (status.emergency_stop) faultLabels.push('E-Stop');
  if (status.collision_detected) faultLabels.push('Collision');
  if (status.safety_stop0) faultLabels.push('SS0');
  if (status.safety_stop1) faultLabels.push('SS1');
  if (mainErr !== 0 || subErr !== 0) faultLabels.push(`Fault ${mainErr}/${subErr}`);
  const hasFault = faultLabels.length > 0;

  const telemetrySubtitle =
    activeTab === 'joints'
      ? 'Joint Position · Real-time · High Precision'
      : activeTab === 'tcp'
        ? 'TCP & Flange Coordinates · Controller Readback'
        : '6-Axis Force / Torque · CNDE Stream';

  return (
    <div className="flex h-full min-h-0 flex-col gap-2.5 overflow-hidden 2xl:gap-3.5">
      {/* Robot Status */}
      <section className="ks-panel shrink-0 overflow-hidden p-3 2xl:p-4">
        {/* Subtle atmospheric robotic arm silhouette in upper-right corner (non-interactive) */}
        <svg
          aria-hidden="true"
          viewBox="0 0 180 96"
          fill="none"
          className="pointer-events-none absolute -right-2 -top-2 h-24 w-44 select-none opacity-30"
        >
          <defs>
            <linearGradient id="rs-arm" x1="16" y1="12" x2="164" y2="88" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#00C9B7" stopOpacity="0.85" />
              <stop offset="65%" stopColor="#3284FF" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#101E2D" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            d="M28 66 L54 24 L132 42 L158 84"
            stroke="url(#rs-arm)"
            strokeWidth="12"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="54" cy="24" r="9" fill="#0B1E30" stroke="#00C9B7" strokeWidth="2" />
          <circle cx="132" cy="42" r="8" fill="#0B1E30" stroke="#3284FF" strokeWidth="2" />
        </svg>

        <div className="relative z-10 mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#00C9B7]/35 bg-[#0A2233] text-[#00C9B7]">
              <Cpu className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-brand text-[15px] font-bold leading-tight text-[#F1F5F9]">
                Robot Status
              </h2>
              <p className="text-[11px] text-[#849AAF]">State · Mode · Controller</p>
            </div>
          </div>

          {hasFault && (
            <span
              role="status"
              className="inline-flex items-center gap-1.5 rounded-full border border-red-500/50 bg-red-950/75 px-2.5 py-1 text-[11px] font-semibold text-red-200"
            >
              <AlertTriangle className="h-3.5 w-3.5 text-[#F87171]" />
              {faultLabels.join(' · ')}
            </span>
          )}
        </div>

        <div className="relative z-10 grid grid-cols-2 gap-3">
          <div className="ks-subcard flex items-center gap-3 px-3.5 py-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#3284FF]/35 bg-[#0B1E33] text-[#93C5FD]">
              <Cpu className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#849AAF]">Robot state</div>
              <div className="truncate text-sm font-bold text-[#F1F5F9]">{robotStateLabel}</div>
            </div>
          </div>

          <div className="ks-subcard flex items-center gap-3 px-3.5 py-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#00C9B7]/40 bg-[#0A2535] text-[#00C9B7]">
              <Layers className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-[#849AAF]">Robot mode</div>
              <div className="truncate text-sm font-bold text-[#00C9B7]">{robotModeLabel}</div>
            </div>
          </div>
        </div>
      </section>

      {/* Live Telemetry (fills middle height cleanly) */}
      <section className="ks-panel flex min-h-0 flex-1 flex-col p-3 2xl:p-4">
        <div className="mb-2 flex shrink-0 items-center justify-between gap-2 2xl:mb-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#00C9B7]/35 bg-[#0A2233] text-[#00C9B7]">
              <Activity className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-brand whitespace-nowrap text-[15px] font-bold leading-tight text-[#F1F5F9]">
                Live Telemetry
              </h2>
              <p className="hidden truncate text-[11px] text-[#849AAF] xl:block">{telemetrySubtitle}</p>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Live telemetry tabs"
            className="inline-flex shrink-0 rounded-full border border-[#25465D] bg-[#081624] p-0.5"
          >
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
                className={`rounded-full px-3 py-1 text-xs font-semibold transition-all ${
                  activeTab === tab.id
                    ? 'bg-gradient-to-r from-[#2563EB]/85 to-[#00C9B7]/85 text-white shadow-[0_0_14px_rgba(0,201,183,0.3)]'
                    : 'text-[#A5BACB] hover:text-[#F1F5F9]'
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

      {/* AI Copilot / Teach Action (signature intelligence handoff card) */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          navigate(quickPrompt.trim() ? `/ai-mcp?q=${encodeURIComponent(quickPrompt.trim())}` : '/ai-mcp');
        }}
        className="ks-panel-ai flex shrink-0 flex-col gap-2.5 overflow-hidden p-3 2xl:gap-3 2xl:p-4"
      >
        {/* Subtle decorative digital wave along top-right */}
        <svg
          aria-hidden="true"
          viewBox="0 0 360 80"
          fill="none"
          className="pointer-events-none absolute right-0 top-0 h-20 w-72 select-none opacity-55"
        >
          <defs>
            <linearGradient id="ai-wave-g" x1="20" y1="40" x2="350" y2="20" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#3284FF" stopOpacity="0" />
              <stop offset="50%" stopColor="#00C9B7" stopOpacity="0.6" />
              <stop offset="100%" stopColor="#3284FF" stopOpacity="0.15" />
            </linearGradient>
          </defs>
          <path d="M10 62 C95 16, 175 68, 265 24 C305 6, 335 28, 360 18" stroke="url(#ai-wave-g)" strokeWidth="1.4" />
          <path d="M20 72 C105 26, 185 74, 275 34 C315 16, 340 36, 360 28" stroke="url(#ai-wave-g)" strokeWidth="1" strokeDasharray="3 4" />
        </svg>

        <div className="relative z-10 flex items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-3">
            {/* Geometric AI Intelligence Emblem */}
            <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#3284FF]/55 bg-gradient-to-br from-[#1B3F73] via-[#0F2744] to-[#0B3544] shadow-[0_0_20px_rgba(50,132,255,0.4)]">
              <Sparkles className="h-5 w-5 text-[#E0F7FA]" />
            </div>
            <div className="min-w-0">
              <div className="font-brand text-[15px] font-bold leading-tight text-[#F1F5F9]">
                AI Copilot / Teach Action
              </div>
              <p className="mt-0.5 truncate text-[11px] text-[#A5BACB]">
                Gửi lệnh nhanh cho trợ lý AI MCP hoặc mở trình dạy chuỗi hành động.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => navigate('/teach-action')}
            className="ks-btn-secondary inline-flex h-8 shrink-0 items-center rounded-lg px-3 text-xs font-semibold text-[#F1F5F9] hover:border-[#00C9B7]/60 hover:text-[#5EEAD4]"
          >
            Teach Action
          </button>
        </div>

        <div className="relative z-10 flex items-center gap-2">
          <div className="relative flex min-w-0 flex-1 items-center">
            <Sparkles
              aria-hidden="true"
              className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#00C9B7]/80"
            />
            <input
              type="text"
              value={quickPrompt}
              onChange={(e) => setQuickPrompt(e.target.value)}
              placeholder="Ask AI or open Teach Action..."
              aria-label="Ask AI or open Teach Action"
              className="ks-input h-10 w-full pl-9 pr-3.5 text-xs"
            />
          </div>
          <button
            type="submit"
            className="ks-btn-primary inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg px-4 text-xs font-semibold"
          >
            Open AI
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="relative z-10 flex flex-wrap items-center gap-2">
          {QUICK_PROMPTS.map(({ label, icon: Icon }) => (
            <button
              key={label}
              type="button"
              onClick={() => navigate(`/ai-mcp?q=${encodeURIComponent(label)}`)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#25465D] bg-[#081728]/90 px-3 py-1.5 text-[11px] font-medium text-[#CBD5E1] transition-all hover:border-[#00C9B7]/60 hover:bg-[#112A42] hover:text-[#F1F5F9]"
            >
              <Icon className="h-3 w-3 text-[#00C9B7]" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </form>
    </div>
  );
};
