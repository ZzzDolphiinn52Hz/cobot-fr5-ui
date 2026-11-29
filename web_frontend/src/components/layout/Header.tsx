import React from 'react';
import { AlertTriangle, Loader2, Power, PowerOff, RefreshCw, ShieldAlert } from 'lucide-react';
import { useRobotStore } from '../../stores/robotStore';
import { useConnectionStore } from '../../stores/connectionStore';

interface HeaderProps {
  pageTitle: string;
  onConnect: () => Promise<void>;
  onDisconnect: () => Promise<void>;
  onRefresh: () => Promise<void>;
  actionBusy: boolean;
  actionError: string | null;
}

export const Header: React.FC<HeaderProps> = ({
  pageTitle,
  onConnect,
  onDisconnect,
  onRefresh,
  actionBusy,
  actionError,
}) => {
  const status = useRobotStore((s) => s.status);
  const systemInfo = useRobotStore((s) => s.systemInfo);
  const description = useRobotStore((s) => s.description);
  const backendReachable = useConnectionStore((s) => s.backendReachable);

  const isMock = status.driver === 'mock';
  const supervisedUnlocked = !isMock && Boolean(systemInfo?.physical_motion_enabled && !systemInfo?.read_only);
  const modePillLabel = isMock
    ? 'MOCK — NO PHYSICAL MOTION'
    : supervisedUnlocked
      ? 'FAIRINO — SUPERVISED MOVEJ (CAPPED)'
      : 'FAIRINO — READ ONLY';
  const connectionBadgeClass = !backendReachable
    ? 'border-red-200 bg-red-50 text-[#DC2626]'
    : status.connected
      ? status.stale
        ? 'border-amber-200 bg-amber-50 text-[#D97706]'
        : 'border-emerald-200 bg-emerald-50 text-[#16A34A]'
      : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]';

  const connectionLabel = !backendReachable
    ? 'Backend Offline'
    : status.connected
      ? status.stale
        ? 'Connected (Stale)'
        : 'Connected'
      : 'Disconnected';

  return (
    <header className="shrink-0 border-b border-[#E2E8F0] bg-white">
      {/* Main Unified Control Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 lg:px-6">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-lg font-bold tracking-tight text-[#172B43]">{pageTitle}</h1>

          <span className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-xs font-semibold text-[#172B43]">
            {description?.robot_name ?? 'FR5'}
          </span>

          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-xs font-semibold ${
              isMock
                ? 'border-sky-200 bg-sky-50 text-[#087FC1]'
                : supervisedUnlocked
                  ? 'border-red-300 bg-red-50 text-[#DC2626]'
                  : 'border-amber-300 bg-amber-50 text-[#B45309]'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            {modePillLabel}
          </span>

          <span className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-xs font-semibold ${connectionBadgeClass}`}>
            <span
              className={`h-2 w-2 rounded-full ${
                !backendReachable
                  ? 'bg-[#DC2626]'
                  : status.connected
                    ? status.stale
                      ? 'bg-[#D97706]'
                      : 'bg-[#16A34A]'
                    : 'bg-[#94A3B8]'
              }`}
            />
            {connectionLabel}
          </span>

          <span className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 font-mono text-xs text-[#64748B]">
            IP: {status.controller_ip ?? 'n/a'}
          </span>

          <span className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-xs text-[#64748B]">
            Mode: <span className="font-semibold text-[#172B43]">{status.robot_mode ?? 'unknown'}</span>
          </span>

          <span className="hidden rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-xs text-[#64748B] xl:inline-flex">
            Driver: <span className="ml-1 font-semibold text-[#172B43]">{status.driver}</span>
          </span>
        </div>

        {/* Action controls */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void onConnect()}
            disabled={actionBusy || !backendReachable || status.connected}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#087FC1] px-3 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-[#076EA8] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B]"
          >
            {actionBusy && !status.connected ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Power className="h-3.5 w-3.5" />
            )}
            Connect
          </button>

          <button
            type="button"
            onClick={() => void onDisconnect()}
            disabled={actionBusy || !backendReachable || !status.connected}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#172B43] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:bg-[#F8FAFC] disabled:text-[#94A3B8]"
          >
            <PowerOff className="h-3.5 w-3.5" />
            Disconnect
          </button>

          <button
            type="button"
            onClick={() => void onRefresh()}
            disabled={actionBusy || !backendReachable}
            title="Refresh telemetry snapshot from backend"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#172B43] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:text-[#94A3B8]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${actionBusy ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Mandatory Industrial Non-Safety Disclaimer Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-200 bg-amber-50/90 px-4 py-1.5 text-xs text-[#92400E] lg:px-6">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#D97706]" />
          <span>
            <strong className="font-semibold">
              {systemInfo?.read_only === false ? 'CONTROL MODE' : 'READ-ONLY HMI'}
            </strong>
            {' • '}
            Software diagnostics and 3D visualization are not safety-rated. Physical emergency stop and safety systems are independent.
          </span>
        </div>
        {actionError && (
          <span className="font-medium text-[#DC2626]" role="alert">
            Last error: {actionError}
          </span>
        )}
      </div>
    </header>
  );
};
