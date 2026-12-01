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
    <div className="flex h-full min-h-[260px] flex-col justify-between gap-2.5">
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
          <div
            key={idx}
            className="flex flex-1 flex-col justify-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-[#0F172A]">J{idx + 1}</span>
                <span className="font-mono text-[10px] text-[#94A3B8]">
                  [{low}°, {high}°]
                </span>
              </div>
              <span
                className={`font-mono text-xs font-bold tabular-nums ${
                  rawVal === null ? 'text-[#94A3B8]' : nearLimit ? 'text-[#D97706]' : 'text-[#0F172A]'
                }`}
              >
                {rawVal !== null && Number.isFinite(rawVal) ? `${rawVal.toFixed(3)} deg` : '-- deg'}
              </span>
            </div>
            <div
              className="h-2.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]"
              title={`URDF [${low}°, ${high}°]`}
            >
              <div
                className={`h-full rounded-full transition-[width] duration-75 ${
                  rawVal === null ? 'bg-transparent' : nearLimit ? 'bg-[#D97706]' : 'bg-[#0D9488]'
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};
