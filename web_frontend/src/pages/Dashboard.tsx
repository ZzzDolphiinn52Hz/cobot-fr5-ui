import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronDown, ChevronRight, Info, Plug, ServerOff } from 'lucide-react';
import { RobotScene } from '../digital_twin/RobotScene';
import type { TelemetryConnectionControls } from '../hooks/useTelemetryConnection';
import { StatusCards } from '../components/telemetry/StatusCards';
import { JointTelemetry } from '../components/telemetry/JointTelemetry';
import { TcpPosePanel } from '../components/telemetry/TcpPosePanel';
import { SystemStatePanel } from '../components/telemetry/SystemStatePanel';
import { JointHistoryChart } from '../components/telemetry/JointHistoryChart';
import { DiagnosticsPanel } from '../components/diagnostics/DiagnosticsPanel';
import { Segmented } from '../components/ui/Card';
import { useConnectionStore } from '../stores/connectionStore';
import { useRobotStore } from '../stores/robotStore';
import { useUiStore } from '../stores/uiStore';

type TelemetryTab = 'joints' | 'tcp' | 'state';

type Tone = 'info' | 'ok' | 'warn' | 'err';

const BANNER_TONE: Record<Tone, string> = {
  info: 'border-sky-200 bg-sky-50 text-[#0C4A6E]',
  ok: 'border-emerald-200 bg-emerald-50 text-[#14532D]',
  warn: 'border-amber-200 bg-amber-50 text-[#78350F]',
  err: 'border-red-200 bg-red-50 text-[#7F1D1D]',
};

const BANNER_ICON_TONE: Record<Tone, string> = {
  info: 'text-[#087FC1]',
  ok: 'text-[#16A34A]',
  warn: 'text-[#D97706]',
  err: 'text-[#DC2626]',
};

const primaryBtn =
  'inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#087FC1] px-3.5 text-xs font-semibold text-white hover:bg-[#076EA8] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B]';
const secondaryBtn =
  'inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 text-xs font-semibold text-[#172B43] hover:bg-[#F8FAFC]';

/** Tells the operator what state the system is in and what to do next. */
const NextStepBanner: React.FC<{ telemetry: TelemetryConnectionControls }> = ({ telemetry }) => {
  const status = useRobotStore((s) => s.status);
  const systemInfo = useRobotStore((s) => s.systemInfo);
  const backendReachable = useConnectionStore((s) => s.backendReachable);

  const isMock = status.driver === 'mock';
  const physicalUnlocked = Boolean(systemInfo?.physical_motion_enabled);

  let tone: Tone = 'info';
  let icon: React.ReactNode = <Info className="h-5 w-5" />;
  let title = '';
  let body = '';
  let actions: React.ReactNode = null;

  if (!backendReachable) {
    tone = 'err';
    icon = <ServerOff className="h-5 w-5" />;
    title = 'Cannot reach the backend';
    body = 'Start it with "python -m scripts.run_web_dev", then this page reconnects automatically.';
  } else if (!status.connected) {
    tone = 'info';
    icon = <Plug className="h-5 w-5" />;
    title = 'Robot is disconnected';
    body = isMock
      ? 'Press Connect to start the simulated robot and see live data.'
      : 'Press Connect to open a read-only link to the controller and show live data.';
    actions = (
      <button type="button" onClick={() => void telemetry.connectRobot()} disabled={telemetry.actionBusy} className={primaryBtn}>
        <Plug className="h-3.5 w-3.5" />
        {telemetry.actionBusy ? 'Connecting…' : 'Connect robot'}
      </button>
    );
  } else if (status.stale) {
    tone = 'warn';
    icon = <AlertTriangle className="h-5 w-5" />;
    title = 'Telemetry is stale';
    body = 'No fresh data has arrived recently. Values below may be out of date; do not rely on them.';
  } else if (isMock) {
    tone = 'ok';
    icon = <CheckCircle2 className="h-5 w-5" />;
    title = 'Simulation is running';
    body = 'Nothing here moves a real robot. Open Motion Control to try moves, or Teach Points to save and replay poses.';
    actions = (
      <>
        <Link to="/motion" className={primaryBtn}>
          Open Motion Control <ArrowRight className="h-3.5 w-3.5" />
        </Link>
        <Link to="/positions" className={secondaryBtn}>
          Teach Points
        </Link>
      </>
    );
  } else if (!physicalUnlocked) {
    tone = 'info';
    icon = <Info className="h-5 w-5" />;
    title = 'Monitoring only';
    body = 'Connected to the real robot in read-only mode. Physical motion is locked in the configuration.';
    actions = (
      <Link to="/motion" className={secondaryBtn}>
        Run pre-flight check <ArrowRight className="h-3.5 w-3.5" />
      </Link>
    );
  } else {
    tone = 'warn';
    icon = <AlertTriangle className="h-5 w-5" />;
    title = 'Supervised motion is unlocked';
    body = 'Run the pre-flight check on the Motion page before any move, and keep the physical E-Stop within reach.';
    actions = (
      <Link to="/motion" className={primaryBtn}>
        Open Motion Control <ArrowRight className="h-3.5 w-3.5" />
      </Link>
    );
  }

  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${BANNER_TONE[tone]}`}>
      <div className="flex min-w-0 items-start gap-3">
        <span className={`mt-0.5 shrink-0 ${BANNER_ICON_TONE[tone]}`}>{icon}</span>
        <div className="min-w-0">
          <h2 className="text-sm font-bold">{title}</h2>
          <p className="mt-0.5 text-xs leading-relaxed opacity-90">{body}</p>
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
};

export const Dashboard: React.FC<{ telemetry: TelemetryConnectionControls }> = ({ telemetry }) => {
  const [activeTab, setActiveTab] = useState<TelemetryTab>('joints');
  const [historyOpen, setHistoryOpen] = useState(false);
  const status = useRobotStore((s) => s.status);
  const fullscreen = useUiStore((s) => s.fullscreenViewport);

  return (
    <div className="space-y-4">
      {!fullscreen && <NextStepBanner telemetry={telemetry} />}
      {!fullscreen && <StatusCards />}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: 3D Digital Twin */}
        <div className={fullscreen ? 'min-w-0 lg:col-span-12' : 'min-w-0 lg:col-span-8'}>
          <RobotScene
            onConnect={() => void telemetry.connectRobot()}
            connectBusy={telemetry.actionBusy}
            minHeightClass={fullscreen ? 'h-[620px]' : 'h-[460px]'}
          />
        </div>

        {/* Right: Live values (one tabbed panel) */}
        {!fullscreen && (
          <section className="min-w-0 rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs lg:col-span-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#172B43]">Live values</h2>
              <span className="text-xs font-medium text-[#64748B]">
                {status.driver} · {status.connected ? (status.stale ? 'Stale' : 'Connected') : 'Disconnected'}
              </span>
            </div>
            <Segmented
              ariaLabel="Live value category"
              value={activeTab}
              onChange={setActiveTab}
              options={[
                { id: 'joints', label: 'Joints' },
                { id: 'tcp', label: 'TCP Pose' },
                { id: 'state', label: 'System State' },
              ]}
            />
            <div className="mt-3">
              {activeTab === 'joints' && <JointTelemetry />}
              {activeTab === 'tcp' && <TcpPosePanel />}
              {activeTab === 'state' && <SystemStatePanel />}
            </div>
          </section>
        )}
      </div>

      {/* Secondary information: collapsed by default to keep the page calm. */}
      {!fullscreen && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="min-w-0">
            <button
              type="button"
              onClick={() => setHistoryOpen((v) => !v)}
              aria-expanded={historyOpen}
              className="flex w-full items-center justify-between rounded-xl border border-[#E2E8F0] bg-white px-4 py-3 text-left shadow-xs hover:bg-[#F8FAFC]"
            >
              <span>
                <span className="block text-sm font-bold text-[#172B43]">Joint angle history</span>
                <span className="block text-xs text-[#64748B]">Trend of the last 120 samples</span>
              </span>
              {historyOpen ? <ChevronDown className="h-4 w-4 text-[#64748B]" /> : <ChevronRight className="h-4 w-4 text-[#64748B]" />}
            </button>
            {historyOpen && (
              <div className="mt-3">
                <JointHistoryChart />
              </div>
            )}
          </div>
          <div className="min-w-0">
            <DiagnosticsPanel />
          </div>
        </div>
      )}
    </div>
  );
};
