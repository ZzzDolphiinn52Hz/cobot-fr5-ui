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
          <main className="min-h-0 flex-1 overflow-y-auto p-4 lg:p-6">{children}</main>
          <StatusBar performance={telemetry.performance} />
        </div>
      </div>
    </div>
  );
};
