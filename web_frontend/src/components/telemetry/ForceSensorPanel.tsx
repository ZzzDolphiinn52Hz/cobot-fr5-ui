import React from 'react';
import { useRobotStore } from '../../stores/robotStore';

const AXES = [
  { label: 'Fx', unit: 'N' },
  { label: 'Fy', unit: 'N' },
  { label: 'Fz', unit: 'N' },
  { label: 'Tx', unit: 'Nm' },
  { label: 'Ty', unit: 'Nm' },
  { label: 'Tz', unit: 'Nm' },
];

export const ForceSensorPanel: React.FC = () => {
  const status = useRobotStore((s) => s.status);
  const live = status.connected && !status.stale;
  const ft = live && status.ft_sensor_data && status.ft_sensor_data.length === 6 ? status.ft_sensor_data : null;

  const forceMag = ft ? Math.hypot(ft[0], ft[1], ft[2]) : null;
  const torqueMag = ft ? Math.hypot(ft[3], ft[4], ft[5]) : null;

  return (
    <div className="flex h-full min-h-[260px] flex-col gap-3 text-xs">
      <div className="flex shrink-0 items-center justify-between rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-3">
        <span className="font-semibold text-[#475569]">Force / Torque Magnitude</span>
        <span className="font-mono text-sm font-bold tabular-nums text-[#0D9488]">
          {forceMag !== null && torqueMag !== null
            ? `${forceMag.toFixed(2)} N · ${torqueMag.toFixed(2)} Nm`
            : '-- N · -- Nm'}
        </span>
      </div>

      <div className="grid flex-1 grid-cols-3 gap-2.5">
        {AXES.map((axis, idx) => {
          const val = ft ? ft[idx] : null;
          const maxScale = idx < 3 ? 50 : 10;
          const pct = val !== null ? Math.min(100, (Math.abs(val) / maxScale) * 100) : 0;
          return (
            <div
              key={axis.label}
              className="flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-3"
            >
              <div className="text-[11px] font-semibold text-[#64748B]">
                {axis.label} ({axis.unit})
              </div>
              <div className="my-2 font-mono text-base font-bold tabular-nums text-[#0F172A]">
                {val !== null ? val.toFixed(2) : '--'}
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                <div
                  className="h-full rounded-full bg-[#0D9488] transition-[width] duration-75"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      <p className="shrink-0 rounded-lg bg-[#F8FAFC] px-3 py-2 text-[11px] text-[#64748B]">
        {ft
          ? 'Live 6-axis force/torque telemetry from controller CNDE stream (ft_sensor_data).'
          : 'Waiting for controller force/torque sensor stream (requires FT sensor configured on FR5).'}
      </p>
    </div>
  );
};
