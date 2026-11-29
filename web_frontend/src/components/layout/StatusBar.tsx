import React from 'react';
import { useConnectionStore } from '../../stores/connectionStore';
import { useRobotStore } from '../../stores/robotStore';
import { useUiStore } from '../../stores/uiStore';
import type { PerformanceResponse } from '../../types/robot';

interface StatusBarProps {
  performance: PerformanceResponse | null;
}

export const StatusBar: React.FC<StatusBarProps> = ({ performance }) => {
  const backendReachable = useConnectionStore((s) => s.backendReachable);
  const wsState = useConnectionStore((s) => s.wsState);
  const status = useRobotStore((s) => s.status);
  const renderFps = useUiStore((s) => s.renderFps);

  const sampleHz = performance?.sample_rate_hz ?? status.sample_rate_hz ?? 0;
  const readMs = performance?.read_duration_ms ?? status.read_duration_ms ?? 0;
  const skipped = performance?.skipped_polls ?? status.skipped_polls ?? 0;
  const source = performance?.telemetry_source ?? status.telemetry_source ?? 'none';
  const freshness = performance?.controller_freshness ?? status.controller_freshness ?? 'unknown';

  return (
    <footer
      aria-label="Telemetry Status Bar"
      className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-[#E2E8F0] bg-white px-4 py-1.5 text-[11px] text-[#64748B] lg:px-6"
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="inline-flex items-center gap-1.5 font-medium text-[#172B43]">
          <span className={`h-2 w-2 rounded-full ${backendReachable ? 'bg-[#16A34A]' : 'bg-[#DC2626]'}`} />
          Backend: {backendReachable ? 'Reachable' : 'Unreachable'}
        </span>
        <span className="inline-flex items-center gap-1.5 font-medium text-[#172B43]">
          <span
            className={`h-2 w-2 rounded-full ${
              wsState === 'connected'
                ? 'bg-[#16A34A]'
                : wsState === 'connecting' || wsState === 'reconnecting'
                  ? 'bg-[#D97706]'
                  : 'bg-[#DC2626]'
            }`}
          />
          WebSocket: {wsState}
        </span>
        <span className="hidden md:inline">
          Host freshness: <strong className="text-[#172B43]">{status.host_freshness}</strong>
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
        <span>Sample: {sampleHz.toFixed(1)} Hz</span>
        <span>Render: {renderFps.toFixed(1)} FPS</span>
        <span>Read: {readMs.toFixed(1)} ms</span>
        <span className={skipped > 0 ? 'font-semibold text-[#D97706]' : ''}>Skipped: {skipped}</span>
        <span>Source: {source}</span>
        <span>Freshness: {freshness}</span>
      </div>
    </footer>
  );
};
