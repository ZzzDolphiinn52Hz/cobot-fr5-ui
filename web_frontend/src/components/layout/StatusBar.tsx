import React from 'react';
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
      className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-[#E2E8F0] bg-white px-5 py-2 text-xs text-[#64748B] lg:px-6"
    >
      <div className="flex flex-wrap items-center gap-4">
        <span className="inline-flex items-center gap-1.5 font-medium text-[#0F172A]">
          <span className={`h-2 w-2 rounded-full ${backendReachable ? 'bg-[#16A34A]' : 'bg-[#DC2626]'}`} />
          Backend {backendReachable ? 'online' : 'offline'}
        </span>
        <span className="inline-flex items-center gap-1.5 font-medium text-[#0F172A]">
          <span
            className={`h-2 w-2 rounded-full ${
              wsState === 'connected'
                ? 'bg-[#16A34A]'
                : wsState === 'connecting' || wsState === 'reconnecting'
                  ? 'bg-[#D97706]'
                  : 'bg-[#DC2626]'
            }`}
          />
          WebSocket {wsState}
        </span>
        {sampleHz > 0 && (
          <span className="hidden font-mono text-[11px] text-[#94A3B8] sm:inline">{sampleHz.toFixed(1)} Hz</span>
        )}
      </div>

      <span className="text-[11px] text-[#64748B]">Visualization is not safety-rated</span>
    </footer>
  );
};
