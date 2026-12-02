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
    ? 'border-red-500/45 bg-red-950/60 text-red-300'
    : status.connected
      ? status.stale
        ? 'border-amber-500/45 bg-amber-950/55 text-amber-300'
        : 'border-emerald-500/40 bg-emerald-950/55 text-emerald-300'
      : 'border-[#25465D] bg-[#0D2032] text-[#A5BACB]';

  const connectionDotClass = !backendReachable
    ? 'bg-[#DC2626]'
    : status.connected
      ? status.stale
        ? 'bg-[#F59E0B]'
        : 'bg-[#22C55E] shadow-[0_0_8px_rgba(34,197,94,0.8)]'
      : 'bg-[#94A3B8]';

  const connectionLabel = !backendReachable
    ? 'Backend Offline'
    : status.connected
      ? status.stale
        ? 'Stale'
        : 'Connected'
      : 'Disconnected';

  return (
    <header className="shrink-0 border-b border-[#25465D]/70 bg-[#081724]/95">
      <div className="flex h-16 items-center justify-between gap-3 px-5 lg:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="font-brand truncate text-[22px] font-bold tracking-tight text-[#F1F5F9]">
            {pageTitle}
          </h1>

          <span
            className={`inline-flex shrink-0 items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${connectionBadgeClass}`}
          >
            <span className={`h-2 w-2 rounded-full ${connectionDotClass}`} />
            {connectionLabel}
          </span>

          <span aria-hidden="true" className="hidden h-4 w-px bg-[#25465D]/80 md:inline-block" />

          <span
            className={`hidden shrink-0 rounded-full border px-3 py-1 text-[11px] font-semibold tracking-wide md:inline-flex ${
              isMock
                ? 'border-[#3284FF]/55 bg-[#0F2A52]/80 text-[#93C5FD] shadow-[0_0_16px_rgba(50,132,255,0.22)]'
                : supervisedUnlocked
                  ? 'border-red-500/55 bg-red-950/65 text-red-200'
                  : 'border-amber-500/45 bg-amber-950/55 text-amber-300'
            }`}
          >
            {modePillLabel}
          </span>
        </div>

        {/* Restrained Kinetic Spectrum brand signature line on wide viewports */}
        <div
          aria-hidden="true"
          className="pointer-events-none hidden select-none items-center gap-3 xl:flex"
        >
          <span className="h-[2px] w-24 rounded-full bg-gradient-to-r from-transparent via-[#00C9B7]/75 to-[#3284FF]/30" />
          <span className="font-brand text-xs font-medium italic tracking-wide text-[#A5BACB]/80">
            Kinetic Spectrum
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          <span className="hidden text-[11px] font-medium text-[#849AAF] lg:inline">
            Not safety-rated
          </span>

          <button
            type="button"
            onClick={() => void onRefresh()}
            disabled={actionBusy || !backendReachable}
            title="Refresh telemetry"
            aria-label="Refresh"
            className="ks-btn-secondary inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#A5BACB] hover:text-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <RefreshCw className={`h-4 w-4 ${actionBusy ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => void onConnect()}
            disabled={actionBusy || !backendReachable || status.connected}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold ${
              status.connected
                ? 'hidden'
                : 'ks-btn-primary disabled:cursor-not-allowed disabled:opacity-45'
            }`}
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
            className={`ks-btn-secondary inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold text-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-45 ${
              !status.connected ? 'hidden' : ''
            }`}
          >
            {actionBusy && status.connected ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <PowerOff className="h-3.5 w-3.5 text-[#A5BACB]" />
            )}
            Disconnect
          </button>
        </div>
      </div>

      {actionError && (
        <div className="border-t border-red-500/40 bg-red-950/70 px-6 py-1.5 text-xs font-medium text-red-200">
          {actionError}
        </div>
      )}
    </header>
  );
};
