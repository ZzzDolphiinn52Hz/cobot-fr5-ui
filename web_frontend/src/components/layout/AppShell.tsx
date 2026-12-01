import React, { useEffect, useRef } from "react";
import { AlertTriangle, X } from "lucide-react";
import type { TelemetryConnectionControls } from "../../hooks/useTelemetryConnection";
import { RobotScene } from "../../digital_twin/RobotScene";
import { useRobotStore } from "../../stores/robotStore";
import { useUiStore } from "../../stores/uiStore";
import { Sidebar } from "./Sidebar";
import { Header } from "./Header";
import { StatusBar } from "./StatusBar";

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

  // Forward connection/refresh errors to the floating 3D-view alert popup
  useEffect(() => {
    if (telemetry.actionError) {
      showErrorAlert(telemetry.actionError);
    }
  }, [telemetry.actionError, showErrorAlert]);

  // Surface new hardware controller faults / stops as a floating alert popup
  const lastFaultKeyRef = useRef<string>("");
  useEffect(() => {
    if (!status.connected) {
      lastFaultKeyRef.current = "";
      return;
    }
    const parts: string[] = [];
    if (status.emergency_stop) parts.push("Emergency Stop active");
    if (status.collision_detected) parts.push("Collision detected");
    if (status.safety_stop0) parts.push("Safety Stop SS0 active");
    if (status.safety_stop1) parts.push("Safety Stop SS1 active");
    const mainErr = status.main_error_code ?? 0;
    const subErr = status.sub_error_code ?? 0;
    if (mainErr !== 0 || subErr !== 0)
      parts.push(`Controller fault ${mainErr}/${subErr}`);
    const key = parts.join(" · ");
    if (key && key !== lastFaultKeyRef.current) {
      lastFaultKeyRef.current = key;
      showErrorAlert(key);
    } else if (!key) {
      lastFaultKeyRef.current = "";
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

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#F8FAFC] text-[#0F172A]">
      {/* TeleKin Signature Supergraphic Top Bar */}
      <div
        aria-hidden="true"
        className="h-1 w-full shrink-0 bg-gradient-to-r from-[#0F172A] via-[#0D9488] to-[#06B6D4]"
      />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <Header
            pageTitle={pageTitle}
            onConnect={telemetry.connectRobot}
            onDisconnect={telemetry.disconnectRobot}
            onRefresh={telemetry.refreshStatus}
            actionBusy={telemetry.actionBusy}
            actionError={null}
          />

          {/* Persistent 50/50 equal-height 2-pane workspace: Left fixed 3D Digital Twin, Right equal-size workspace */}
          <main className="relative flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 lg:flex-row lg:overflow-hidden lg:p-5">
            {!showDigitalTwin && errorAlert && (
              <div
                role="alert"
                className="pointer-events-auto absolute right-6 top-5 z-30 flex max-w-md items-start gap-2.5 rounded-xl border border-red-200/90 bg-red-50/95 px-3.5 py-2.5 text-xs font-medium text-[#B91C1C] shadow-md backdrop-blur-sm"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" />
                <span className="min-w-0 flex-1 break-words leading-relaxed">
                  {errorAlert.message}
                </span>
                <button
                  type="button"
                  onClick={clearErrorAlert}
                  aria-label="Dismiss error alert"
                  className="rounded-md p-0.5 text-[#DC2626]/70 transition-colors hover:bg-red-100 hover:text-[#B91C1C]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <div
              className={
                !showDigitalTwin
                  ? "hidden"
                  : twinFullscreen
                    ? "min-h-[440px] w-full flex-1 lg:h-full"
                    : "min-h-[360px] w-full shrink-0 lg:h-full lg:w-1/2"
              }
            >
              <RobotScene
                ghostJointsDeg={ghostJointsDeg}
                onConnect={() => void telemetry.connectRobot()}
                connectBusy={telemetry.actionBusy}
                minHeightClass="min-h-[300px]"
              />
            </div>

            {!twinFullscreen && (
              <div
                className={
                  showDigitalTwin
                    ? "min-h-0 min-w-0 flex-1 lg:h-full lg:w-1/2 lg:overflow-hidden"
                    : "min-h-0 min-w-0 flex-1 lg:h-full lg:overflow-y-auto"
                }
              >
                {children}
              </div>
            )}
          </main>

          <StatusBar performance={telemetry.performance} />
        </div>
      </div>
    </div>
  );
};
