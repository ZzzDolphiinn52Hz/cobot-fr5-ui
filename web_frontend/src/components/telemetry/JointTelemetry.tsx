import React from 'react';
import { useRobotStore } from '../../stores/robotStore';

const DEFAULT_LIMITS: Array<[number, number]> = [
  [-175, 175],
  [-265, 85],
  [-162, 162],
  [-265, 85],
  [-175, 175],
  [-175, 175],
];

export const JointTelemetry: React.FC = () => {
  const status = useRobotStore((s) => s.status);
  const description = useRobotStore((s) => s.description);

  const validLive = status.connected && !status.stale && Array.isArray(status.joints_deg) && status.joints_deg.length === 6;

  return (
    <div className="space-y-3">
      {[0, 1, 2, 3, 4, 5].map((idx) => {
        const jDesc = description?.joints?.[idx];
        const low = jDesc?.limit_lower_deg ?? DEFAULT_LIMITS[idx][0];
        const high = jDesc?.limit_upper_deg ?? DEFAULT_LIMITS[idx][1];
        const rawVal = validLive && status.joints_deg ? status.joints_deg[idx] : null;
        const pct =
          rawVal !== null && Number.isFinite(rawVal) && high > low
            ? Math.max(0, Math.min(100, ((rawVal - low) / (high - low)) * 100))
            : 0;
        const nearLimit = rawVal !== null && (rawVal - low < 8 || high - rawVal < 8);

        return (
          <div key={idx} className="space-y-1">
            <div className="flex items-baseline justify-between text-xs">
              <div className="flex items-baseline gap-2">
                <span className="w-6 font-bold text-[#172B43]">J{idx + 1}</span>
                <span className="text-[11px] text-[#64748B]">
                  URDF [{low > 0 ? `+${low}` : low}°, {high > 0 ? `+${high}` : high}°]
                </span>
              </div>
              <span
                className={`font-mono text-xs font-semibold tabular-nums ${
                  rawVal === null ? 'text-[#94A3B8]' : nearLimit ? 'text-[#D97706]' : 'text-[#087FC1]'
                }`}
              >
                {rawVal !== null && Number.isFinite(rawVal) ? `${rawVal.toFixed(3)} deg` : '-- deg'}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
              <div
                className={`h-full rounded-full transition-[width] duration-75 ${
                  rawVal === null ? 'bg-transparent' : nearLimit ? 'bg-[#D97706]' : 'bg-[#087FC1]'
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })}
      <p className="pt-1 text-[11px] text-[#64748B]">Raw sample values (never interpolated) • URDF joint limits</p>
    </div>
  );
};
