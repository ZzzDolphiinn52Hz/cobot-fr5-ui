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

const MAJOR_TICKS = [0, 25, 50, 75, 100];

export const JointTelemetry: React.FC = () => {
  const status = useRobotStore((s) => s.status);
  const description = useRobotStore((s) => s.description);

  const validLive =
    status.connected &&
    !status.stale &&
    Array.isArray(status.joints_deg) &&
    status.joints_deg.length === 6;

  return (
    <div className="flex h-full min-h-0 flex-col justify-between gap-1.5 2xl:gap-2">
      {[0, 1, 2, 3, 4, 5].map((idx) => {
        const jDesc = description?.joints?.[idx];
        const low = jDesc?.limit_lower_deg ?? DEFAULT_LIMITS[idx][0];
        const high = jDesc?.limit_upper_deg ?? DEFAULT_LIMITS[idx][1];
        const rawVal = validLive && status.joints_deg ? status.joints_deg[idx] : null;
        const hasValidRange = Number.isFinite(low) && Number.isFinite(high) && high > low;
        const hasValidValue = rawVal !== null && Number.isFinite(rawVal) && hasValidRange;
        const markerPercent = hasValidValue
          ? Math.max(0, Math.min(100, ((rawVal - low) / (high - low)) * 100))
          : null;
        const nearLimit = hasValidValue && (rawVal - low < 8 || high - rawVal < 8);

        return (
          <div
            key={idx}
            className="flex min-h-[34px] flex-1 items-center gap-2.5 rounded-xl border border-[#25465D]/75 bg-[#081726]/85 px-3 py-1 2xl:gap-3 2xl:py-1.5"
          >
            {/* Joint identifier + real limit range */}
            <div className="flex w-[112px] shrink-0 items-baseline gap-2">
              <span className="font-brand w-6 text-xs font-bold text-[#F1F5F9]">J{idx + 1}</span>
              <span className="telekin-data text-[10px] text-[#849AAF]">
                [{low}°, {high}°]
              </span>
            </div>

            {/* Read-only precision technical ruler */}
            <div
              className="relative flex h-6 flex-1 select-none items-center"
              aria-hidden="true"
              title={`URDF [${low}°, ${high}°]`}
            >
              {/* Tick grid layer */}
              <div className="ks-ruler-track absolute inset-x-0 top-1/2 h-3 -translate-y-1/2 opacity-75" />

              {/* Major ticks */}
              {MAJOR_TICKS.map((tick) => (
                <span
                  key={tick}
                  className="absolute top-1/2 h-3.5 w-px -translate-y-1/2 bg-[#365C78]"
                  style={{ left: `${tick}%` }}
                />
              ))}

              {/* Base rail */}
              <div className="relative h-[3px] w-full rounded-full bg-[#173247]">
                {markerPercent !== null && (
                  <div
                    className={`h-full rounded-full transition-[width] duration-75 ${
                      nearLimit
                        ? 'bg-gradient-to-r from-[#F59E0B] to-[#FBBF24]'
                        : 'bg-gradient-to-r from-[#00C9B7] via-[#0EA5E9] to-[#3284FF]'
                    }`}
                    style={{ width: `${markerPercent}%` }}
                  />
                )}
              </div>

              {/* Position marker (rendered only for valid live telemetry) */}
              {markerPercent !== null && (
                <span
                  className={`absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border transition-[left] duration-75 ${
                    nearLimit
                      ? 'border-amber-200 bg-[#FBBF24] shadow-[0_0_10px_rgba(245,158,11,0.9)]'
                      : 'border-[#E0F7FA] bg-white shadow-[0_0_10px_rgba(0,201,183,0.95)]'
                  }`}
                  style={{ left: `${markerPercent}%` }}
                />
              )}
            </div>

            {/* Live tabular joint angle */}
            <span
              className={`telekin-data w-[104px] shrink-0 whitespace-nowrap text-right text-xs font-semibold tabular-nums ${
                !hasValidValue
                  ? 'text-[#849AAF]'
                  : nearLimit
                    ? 'text-[#FBBF24]'
                    : 'text-[#F1F5F9]'
              }`}
            >
              {hasValidValue ? `${rawVal.toFixed(3)} deg` : '-- deg'}
            </span>
          </div>
        );
      })}
    </div>
  );
};
