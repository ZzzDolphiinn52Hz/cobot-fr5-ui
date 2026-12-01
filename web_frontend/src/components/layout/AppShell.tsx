import React from 'react';
import type { TelemetryConnectionControls } from '../../hooks/useTelemetryConnection';
import { RobotScene } from '../../digital_twin/RobotScene';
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
  const twinFullscreen = showDigitalTwin && fullscreen;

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
            actionError={telemetry.actionError}
          />

          {/* Persistent 2-pane workspace: Left fixed 3D Digital Twin (mounted once, never reloads), Right per-page controls */}
          <main className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 lg:flex-row lg:overflow-hidden lg:p-5">
            <div
              className={
                !showDigitalTwin
                  ? 'hidden'
                  : twinFullscreen
                    ? 'min-h-[440px] w-full flex-1 lg:h-full'
                    : 'min-h-[360px] w-full shrink-0 lg:h-full lg:w-[44%] xl:w-[46%]'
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
              <div className="min-w-0 flex-1 lg:h-full lg:overflow-y-auto lg:pr-1">{children}</div>
            )}
          </main>

          <StatusBar performance={telemetry.performance} />
        </div>
      </div>
    </div>
  );
};
