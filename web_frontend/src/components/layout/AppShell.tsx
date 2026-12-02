import React, { useEffect, useRef } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import type { TelemetryConnectionControls } from '../../hooks/useTelemetryConnection';
import { RobotScene } from '../../digital_twin/RobotScene';
import { useRobotStore } from '../../stores/robotStore';
import { useUiStore } from '../../stores/uiStore';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { StatusBar } from './StatusBar';

interface AppShellProps {
  pageTitle: string;
  telemetry: TelemetryConnectionControls;
  showDigitalTwin?: boolean;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  pageTitle,
  telemetry,
  showDigitalTwin = true,
  children,
}) => {
  const fullscreen = useUiStore((s) => s.fullscreenViewport);
  const ghostJointsDeg = useUiStore((s) => s.ghostJointsDeg);
  const errorAlert = useUiStore((s) => s.errorAlert);
  const showErrorAlert = useUiStore((s) => s.showErrorAlert);
  const clearErrorAlert = useUiStore((s) => s.clearErrorAlert);
  const status = useRobotStore((s) => s.status);
  const twinFullscreen = showDigitalTwin && fullscreen;
  const isDashboard = pageTitle === 'Dashboard';

  // Forward connection/refresh errors to the floating 3D-view alert popup
  useEffect(() => {
    if (telemetry.actionError) {
      showErrorAlert(telemetry.actionError);
    }
  }, [telemetry.actionError, showErrorAlert]);

  // Surface new hardware controller faults / stops as a floating alert popup
  const lastFaultKeyRef = useRef<string>('');
  useEffect(() => {
    if (!status.connected) {
      lastFaultKeyRef.current = '';
      return;
    }
    const parts: string[] = [];
    if (status.emergency_stop) parts.push('Emergency Stop active');
    if (status.collision_detected) parts.push('Collision detected');
    if (status.safety_stop0) parts.push('Safety Stop SS0 active');
    if (status.safety_stop1) parts.push('Safety Stop SS1 active');
    const mainErr = status.main_error_code ?? 0;
    const subErr = status.sub_error_code ?? 0;
    if (mainErr !== 0 || subErr !== 0) {
      parts.push(`Controller fault ${mainErr}/${subErr}`);
    }
    const key = parts.join(' · ');
    if (key && key !== lastFaultKeyRef.current) {
      lastFaultKeyRef.current = key;
      showErrorAlert(key);
    } else if (!key) {
      lastFaultKeyRef.current = '';
    }
  }, [
    status.connected,
    status.emergency_stop,
    status.collision_detected,
    status.safety_stop0,
    status.safety_stop1,
    status.main_error_code,
    status.sub_error_code,
    showErrorAlert,
  ]);

  const leftPaneClass = !showDigitalTwin
    ? 'hidden'
    : twinFullscreen
      ? 'min-h-[440px] w-full flex-1 lg:h-full'
      : isDashboard
        ? 'min-h-[360px] w-full shrink-0 lg:h-full lg:w-[54%]'
        : 'min-h-[360px] w-full shrink-0 lg:h-full lg:w-1/2';

  const rightPaneClass = showDigitalTwin
    ? isDashboard
      ? 'min-h-0 min-w-0 flex-1 lg:h-full lg:w-[46%] lg:overflow-hidden'
      : 'min-h-0 min-w-0 flex-1 lg:h-full lg:w-1/2 lg:overflow-hidden'
    : 'min-h-0 min-w-0 flex-1 lg:h-full lg:overflow-y-auto';

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#06111D] text-[#F1F5F9]">
      {/* Kinetic Spectrum 4px Signature Top Bar (#101E2D -> #3284FF -> #00C9B7) */}
      <div aria-hidden="true" className="telekin-signature" />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />
        <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[radial-gradient(ellipse_at_top_right,rgba(50,132,255,0.08),transparent_48%),radial-gradient(ellipse_at_bottom_left,rgba(0,201,183,0.06),transparent_45%),#06111D]">
          <Header
            pageTitle={pageTitle}
            onConnect={telemetry.connectRobot}
            onDisconnect={telemetry.disconnectRobot}
            onRefresh={telemetry.refreshStatus}
            actionBusy={telemetry.actionBusy}
            actionError={null}
          />

          {/* Persistent 2-pane workspace: Left persistent 3D Digital Twin, Right active workspace */}
          <main className="relative flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3.5 lg:flex-row lg:overflow-hidden lg:p-4">
            {!showDigitalTwin && errorAlert && (
              <div
                role="alert"
                className="pointer-events-auto absolute right-6 top-5 z-30 flex max-w-md items-start gap-2.5 rounded-xl border border-red-500/50 bg-[#2A0E16]/95 px-3.5 py-2.5 text-xs font-medium text-red-100 shadow-lg backdrop-blur-sm"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F87171]" />
                <span className="min-w-0 flex-1 break-words leading-relaxed">
                  {errorAlert.message}
                </span>
                <button
                  type="button"
                  onClick={clearErrorAlert}
                  aria-label="Dismiss error alert"
                  className="rounded-md p-0.5 text-red-300/80 transition-colors hover:bg-red-500/20 hover:text-red-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <div className={leftPaneClass}>
              <RobotScene
                ghostJointsDeg={ghostJointsDeg}
                onConnect={() => void telemetry.connectRobot()}
                connectBusy={telemetry.actionBusy}
                minHeightClass="min-h-[300px]"
              />
            </div>

            {!twinFullscreen && <div className={rightPaneClass}>{children}</div>}
          </main>

          <StatusBar performance={telemetry.performance} />
        </div>
      </div>
    </div>
  );
};
