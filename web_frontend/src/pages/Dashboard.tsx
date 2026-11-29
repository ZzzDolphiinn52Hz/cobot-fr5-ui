import React, { useState } from 'react';
import { RobotScene } from '../digital_twin/RobotScene';
import type { TelemetryConnectionControls } from '../hooks/useTelemetryConnection';
import { StatusCards } from '../components/telemetry/StatusCards';
import { JointTelemetry } from '../components/telemetry/JointTelemetry';
import { TcpPosePanel } from '../components/telemetry/TcpPosePanel';
import { SystemStatePanel } from '../components/telemetry/SystemStatePanel';
import { JointHistoryChart } from '../components/telemetry/JointHistoryChart';
import { DiagnosticsPanel } from '../components/diagnostics/DiagnosticsPanel';
import { useRobotStore } from '../stores/robotStore';
import { useUiStore } from '../stores/uiStore';

type TelemetryTab = 'joints' | 'tcp' | 'state';

export const Dashboard: React.FC<{ telemetry: TelemetryConnectionControls }> = ({ telemetry }) => {
  const [activeTab, setActiveTab] = useState<TelemetryTab>('joints');
  const status = useRobotStore((s) => s.status);
  const fullscreen = useUiStore((s) => s.fullscreenViewport);

  return (
    <div className="space-y-4">
      {!fullscreen && <StatusCards />}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: 3D Digital Twin + Joint History Chart */}
        <div className={fullscreen ? 'lg:col-span-12 space-y-4' : 'lg:col-span-8 space-y-4 min-w-0'}>
          <RobotScene
            onConnect={() => void telemetry.connectRobot()}
            connectBusy={telemetry.actionBusy}
            minHeightClass={fullscreen ? 'h-[620px]' : 'h-[430px]'}
          />
          {!fullscreen && <JointHistoryChart />}
        </div>

        {/* Right: Tabbed Telemetry & Diagnostics */}
        {!fullscreen && (
          <div className="space-y-4 lg:col-span-4 min-w-0">
            <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#172B43]">Telemetry</h2>
                <span className="text-xs font-medium text-[#64748B]">
                  {status.driver} | {status.connected ? (status.stale ? 'Stale' : 'Connected') : 'Disconnected'}
                </span>
              </div>

              <div className="mb-3 flex rounded-lg border border-[#E2E8F0] bg-[#F1F5F9] p-1">
                {(
                  [
                    { id: 'joints', label: 'Joints' },
                    { id: 'tcp', label: 'TCP Pose' },
                    { id: 'state', label: 'System State' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`flex-1 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                      activeTab === tab.id
                        ? 'bg-[#087FC1] text-white shadow-xs'
                        : 'text-[#64748B] hover:text-[#172B43]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {activeTab === 'joints' && <JointTelemetry />}
              {activeTab === 'tcp' && <TcpPosePanel />}
              {activeTab === 'state' && <SystemStatePanel />}
            </section>

            <DiagnosticsPanel />
          </div>
        )}
      </div>
    </div>
  );
};
