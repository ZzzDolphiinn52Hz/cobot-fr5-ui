import React from 'react';
import type { TelemetryConnectionControls } from '../../hooks/useTelemetryConnection';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { StatusBar } from './StatusBar';

interface AppShellProps {
  pageTitle: string;
  telemetry: TelemetryConnectionControls;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({ pageTitle, telemetry, children }) => {
  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#F1F5F9] text-[#172B43]">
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
        <main className="min-h-0 flex-1 overflow-y-auto p-4 lg:p-6">{children}</main>
        <StatusBar performance={telemetry.performance} />
      </div>
    </div>
  );
};
