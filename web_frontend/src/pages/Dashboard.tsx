import React, { useState } from 'react';
import { Activity, ChevronDown, ChevronRight, Cpu, Layers, TrendingUp } from 'lucide-react';
import { RobotScene } from '../digital_twin/RobotScene';
import type { TelemetryConnectionControls } from '../hooks/useTelemetryConnection';
import { JointTelemetry } from '../components/telemetry/JointTelemetry';
import { TcpPosePanel } from '../components/telemetry/TcpPosePanel';
import { ForceSensorPanel } from '../components/telemetry/ForceSensorPanel';
import { SystemStatePanel } from '../components/telemetry/SystemStatePanel';
import { JointHistoryChart } from '../components/telemetry/JointHistoryChart';
import { DiagnosticsPanel } from '../components/diagnostics/DiagnosticsPanel';
import { useRobotStore } from '../stores/robotStore';
import { useUiStore } from '../stores/uiStore';

type TelemetryTab = 'joints' | 'tcp' | 'force' | 'state';

function formatTitle(val: string | null | undefined, fallback: string): string {
  if (!val) return fallback;
  return val.charAt(0).toUpperCase() + val.slice(1);
}

export const Dashboard: React.FC<{ telemetry: TelemetryConnectionControls }> = ({ telemetry }) => {
  const [activeTab, setActiveTab] = useState<TelemetryTab>('joints');
  const [historyOpen, setHistoryOpen] = useState(false);
  const status = useRobotStore((s) => s.status);
  const fullscreen = useUiStore((s) => s.fullscreenViewport);

  const robotStateLabel = !status.connected
    ? 'Offline'
    : formatTitle(status.robot_state ?? status.program_state, 'Unknown');
  const robotModeLabel = !status.connected ? '—' : formatTitle(status.robot_mode, 'Unknown');
  const mainErr = status.main_error_code ?? 0;
  const subErr = status.sub_error_code ?? 0;
  const hasFault = mainErr !== 0 || subErr !== 0 || Boolean(status.emergency_stop) || Boolean(status.collision_detected);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: Digital Twin */}
        <div className={fullscreen ? 'min-w-0 lg:col-span-12' : 'min-w-0 lg:col-span-7'}>
          <RobotScene
            onConnect={() => void telemetry.connectRobot()}
            connectBusy={telemetry.actionBusy}
            minHeightClass={fullscreen ? 'h-[640px]' : 'h-[470px]'}
          />
        </div>

        {/* Right: Robot Status + Live Telemetry */}
        {!fullscreen && (
          <div className="min-w-0 space-y-4 lg:col-span-5">
            {/* Robot Status (2 clean tiles matching mockup) */}
            <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#172B43]">Robot Status</h2>
                {hasFault && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#DC2626]">
                    <Activity className="h-3 w-3" />
                    Fault {mainErr}/{subErr}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="flex items-center gap-3 rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] px-3.5 py-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-[#172B43] shadow-2xs ring-1 ring-[#E2E8F0]">
                    <Cpu className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-[#64748B]">Robot state</div>
                    <div className="truncate text-sm font-bold text-[#172B43]">{robotStateLabel}</div>
                  </div>
                </div>

                <div className="flex items-center gap-3 rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] px-3.5 py-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-[#172B43] shadow-2xs ring-1 ring-[#E2E8F0]">
                    <Layers className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-[#64748B]">Robot mode</div>
                    <div className="truncate text-sm font-bold text-[#087FC1]">{robotModeLabel}</div>
                  </div>
                </div>
              </div>
            </section>

            {/* Live Telemetry */}
            <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
              <h2 className="mb-3 text-sm font-bold text-[#172B43]">Live Telemetry</h2>

              <div role="tablist" aria-label="Live telemetry tabs" className="mb-4 inline-flex rounded-lg bg-[#F1F5F9] p-1">
                {(
                  [
                    { id: 'joints', label: 'Joints' },
                    { id: 'tcp', label: 'TCP Pose' },
                    { id: 'force', label: 'Force' },
                    { id: 'state', label: 'System' },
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
                        ? 'bg-sky-50 text-[#087FC1] shadow-2xs ring-1 ring-sky-200/70'
                        : 'text-[#64748B] hover:text-[#172B43]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {activeTab === 'joints' && <JointTelemetry />}
              {activeTab === 'tcp' && <TcpPosePanel />}
              {activeTab === 'force' && <ForceSensorPanel />}
              {activeTab === 'state' && <SystemStatePanel />}
            </section>
          </div>
        )}
      </div>

      {/* Bottom 2-column collapsible accordions (Joint history | Diagnostics) */}
      {!fullscreen && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-7">
            <button
              type="button"
              onClick={() => setHistoryOpen((v) => !v)}
              aria-expanded={historyOpen}
              className="flex w-full items-center justify-between rounded-xl border border-[#E2E8F0] bg-white px-4 py-3 text-left shadow-xs hover:bg-[#F8FAFC]"
            >
              <span className="flex items-center gap-2.5 text-sm font-semibold text-[#172B43]">
                <TrendingUp className="h-4 w-4 text-[#64748B]" />
                Joint history
              </span>
              {historyOpen ? <ChevronDown className="h-4 w-4 text-[#64748B]" /> : <ChevronRight className="h-4 w-4 text-[#64748B]" />}
            </button>
            {historyOpen && (
              <div className="mt-3">
                <JointHistoryChart />
              </div>
            )}
          </div>

          <div className="min-w-0 lg:col-span-5">
            <DiagnosticsPanel />
          </div>
        </div>
      )}
    </div>
  );
};
