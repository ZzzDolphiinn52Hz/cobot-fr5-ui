import React from 'react';
import { Loader2, Power, PowerOff, RefreshCw } from 'lucide-react';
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
  const backendReachable = useConnectionStore((s) => s.backendReachable);

  const isMock = status.driver === 'mock';
  const supervisedUnlocked = !isMock && Boolean(systemInfo?.physical_motion_enabled && !systemInfo?.read_only);
  const modePillLabel = isMock
    ? 'MOCK — NO PHYSICAL MOTION'
    : supervisedUnlocked
      ? 'FAIRINO — LIVE'
      : 'FAIRINO — READ ONLY';

  const connectionBadgeClass = !backendReachable
    ? 'bg-red-50 text-[#DC2626]'
    : status.connected
      ? status.stale
        ? 'bg-amber-50 text-[#D97706]'
        : 'bg-emerald-50 text-[#15803D]'
      : 'bg-[#F1F5F9] text-[#64748B]';

  const connectionLabel = !backendReachable
    ? 'Backend Offline'
    : status.connected
      ? status.stale
        ? 'Stale'
        : 'Connected'
      : 'Disconnected';

  return (
    <header className="shrink-0 border-b border-[#E2E8F0] bg-white">
      <div className="flex h-16 items-center justify-between gap-3 px-5 lg:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="truncate text-lg font-extrabold tracking-tight text-[#0F172A]">{pageTitle}</h1>

          <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${connectionBadgeClass}`}>
            <span
              className={`h-2 w-2 rounded-full ${
                !backendReachable
                  ? 'bg-[#DC2626]'
                  : status.connected
                    ? status.stale
                      ? 'bg-[#D97706]'
                      : 'bg-[#10B981]'
                    : 'bg-[#94A3B8]'
              }`}
            />
            {connectionLabel}
          </span>

          <span
            className={`hidden shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold md:inline-flex ${
              isMock
                ? 'bg-teal-50 text-[#0D9488]'
                : supervisedUnlocked
                  ? 'bg-red-50 text-[#DC2626]'
                  : 'bg-amber-50 text-[#B45309]'
            }`}
          >
            {modePillLabel}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="hidden text-[11px] text-[#94A3B8] xl:inline">Not safety-rated</span>

          <button
            type="button"
            onClick={() => void onRefresh()}
            disabled={actionBusy || !backendReachable}
            title="Refresh telemetry"
            aria-label="Refresh"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#E2E8F0] bg-white text-[#475569] transition-colors hover:bg-[#F8FAFC] hover:text-[#0F172A] disabled:cursor-not-allowed disabled:text-[#CBD5E1]"
          >
            <RefreshCw className={`h-4 w-4 ${actionBusy ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => void onConnect()}
            disabled={actionBusy || !backendReachable || status.connected}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors ${
              status.connected
                ? 'hidden'
                : 'bg-[#0D9488] text-white shadow-xs hover:bg-[#0F766E] disabled:cursor-not-allowed disabled:bg-[#CBD5E1] disabled:text-[#64748B]'
            }`}
          >
            {actionBusy && !status.connected ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Power className="h-3.5 w-3.5" />}
            Connect
          </button>

          <button
            type="button"
            onClick={() => void onDisconnect()}
            disabled={actionBusy || !backendReachable || !status.connected}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3.5 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:text-[#94A3B8] ${
              !status.connected ? 'hidden' : ''
            }`}
          >
            {actionBusy && status.connected ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PowerOff className="h-3.5 w-3.5" />}
            Disconnect
          </button>
        </div>
      </div>

      {actionError && (
        <div className="border-t border-red-200 bg-red-50 px-6 py-1.5 text-xs font-medium text-[#DC2626]">
          {actionError}
        </div>
      )}
    </header>
  );
};
