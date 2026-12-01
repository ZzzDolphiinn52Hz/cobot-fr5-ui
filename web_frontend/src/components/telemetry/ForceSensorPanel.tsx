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
    <div className="space-y-2.5 text-xs">
      <div className="flex items-center justify-between rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
        <span className="font-semibold text-[#475569]">Resultant |F| / |T|</span>
        <span className="font-mono font-bold tabular-nums text-[#0D9488]">
          {forceMag !== null && torqueMag !== null
            ? `${forceMag.toFixed(2)} N · ${torqueMag.toFixed(2)} Nm`
            : '-- N · -- Nm'}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {AXES.map((axis, idx) => (
          <div key={axis.label} className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-2">
            <div className="text-[10px] font-semibold text-[#64748B]">
              {axis.label} ({axis.unit})
            </div>
            <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-[#0F172A]">
              {ft ? ft[idx].toFixed(2) : '--'}
            </div>
          </div>
        ))}
      </div>

      <p className="text-[11px] text-[#64748B]">
        {ft
          ? 'Live 6-axis force/torque telemetry from controller CNDE stream (ft_sensor_data).'
          : 'Waiting for controller force/torque sensor stream (requires FT sensor configured on FR5).'}
      </p>
    </div>
  );
};
