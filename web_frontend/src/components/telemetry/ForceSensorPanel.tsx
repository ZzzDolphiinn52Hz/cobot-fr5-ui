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
    <div className="flex h-full min-h-[250px] flex-col gap-2.5 text-xs">
      <div className="ks-subcard flex shrink-0 items-center justify-between px-3.5 py-2.5">
        <span className="font-semibold text-[#A5BACB]">Force / Torque Magnitude</span>
        <span className="telekin-data text-sm font-semibold tabular-nums text-[#00C9B7]">
          {forceMag !== null && torqueMag !== null
            ? `${forceMag.toFixed(2)} N · ${torqueMag.toFixed(2)} Nm`
            : '-- N · -- Nm'}
        </span>
      </div>

      <div className="grid flex-1 grid-cols-3 gap-2">
        {AXES.map((axis, idx) => {
          const val = ft ? ft[idx] : null;
          const maxScale = idx < 3 ? 50 : 10;
          const pct = val !== null ? Math.min(100, (Math.abs(val) / maxScale) * 100) : 0;
          return (
            <div
              key={axis.label}
              className="ks-subcard flex flex-col justify-between px-3 py-2.5"
            >
              <div className="text-[10.5px] font-semibold text-[#849AAF]">
                {axis.label} ({axis.unit})
              </div>
              <div className="telekin-data my-1.5 text-base font-semibold tabular-nums text-[#F1F5F9]">
                {val !== null ? val.toFixed(2) : '--'}
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#173247]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#00C9B7] to-[#3284FF] transition-[width] duration-75"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      <p className="shrink-0 rounded-lg border border-[#25465D]/60 bg-[#081726]/80 px-3 py-2 text-[11px] text-[#849AAF]">
        {ft
          ? 'Live 6-axis force/torque telemetry from controller CNDE stream (ft_sensor_data).'
          : 'Waiting for controller force/torque sensor stream (requires FT sensor configured on FR5).'}
      </p>
    </div>
  );
};
