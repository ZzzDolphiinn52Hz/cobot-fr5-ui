import React from 'react';
import { Activity } from 'lucide-react';
import { useConnectionStore } from '../../stores/connectionStore';
import { useRobotStore } from '../../stores/robotStore';
import type { PerformanceResponse } from '../../types/robot';

interface StatusBarProps {
  performance: PerformanceResponse | null;
}

export const StatusBar: React.FC<StatusBarProps> = ({ performance }) => {
  const backendReachable = useConnectionStore((s) => s.backendReachable);
  const wsState = useConnectionStore((s) => s.wsState);
  const status = useRobotStore((s) => s.status);
  const sampleHz = performance?.sample_rate_hz ?? status.sample_rate_hz ?? 0;

  return (
    <footer
      aria-label="Telemetry Status Bar"
      className="relative flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 overflow-hidden border-t border-[#25465D]/70 bg-[#071421] px-5 py-2 text-xs text-[#A5BACB] lg:px-6"
    >
      {/* Subtle Kinetic Spectrum horizon highlight along bottom edge */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 left-1/2 h-[2px] w-72 -translate-x-1/2 bg-gradient-to-r from-transparent via-[#00C9B7]/75 to-transparent"
      />

      <div className="relative z-10 flex flex-wrap items-center gap-4">
        <span className="inline-flex items-center gap-2 font-medium text-[#E2E8F0]">
          <span
            className={`h-2 w-2 rounded-full ${
              backendReachable
                ? 'bg-[#22C55E] shadow-[0_0_8px_rgba(34,197,94,0.7)]'
                : 'bg-[#DC2626]'
            }`}
          />
          Backend {backendReachable ? 'online' : 'offline'}
        </span>

        <span className="inline-flex items-center gap-2 font-medium text-[#E2E8F0]">
          <span
            className={`h-2 w-2 rounded-full ${
              wsState === 'connected'
                ? 'bg-[#22C55E] shadow-[0_0_8px_rgba(34,197,94,0.7)]'
                : wsState === 'connecting' || wsState === 'reconnecting'
                  ? 'bg-[#F59E0B]'
                  : 'bg-[#DC2626]'
            }`}
          />
          WebSocket {wsState}
        </span>

        {sampleHz > 0 && (
          <>
            <span aria-hidden="true" className="hidden h-3.5 w-px bg-[#25465D] sm:inline-block" />
            <span className="telekin-data hidden items-center gap-1.5 text-[11px] font-medium text-[#A5BACB] sm:inline-flex">
              <Activity className="h-3.5 w-3.5 text-[#00C9B7]" />
              {sampleHz.toFixed(1)} Hz
            </span>
          </>
        )}
      </div>

      <span className="relative z-10 inline-flex items-center gap-2 text-[11px] italic text-[#A5BACB]">
        <span
          aria-hidden="true"
          className="inline-block h-3 w-1 -skew-x-12 rounded-xs bg-gradient-to-b from-[#00C9B7] to-[#3284FF]"
        />
        Visualization is not safety-rated
      </span>
    </footer>
  );
};
