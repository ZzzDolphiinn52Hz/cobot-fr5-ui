import React from 'react';
import { useRobotStore } from '../../stores/robotStore';

interface RowProps {
  label: string;
  value: string;
  tone?: 'default' | 'warn' | 'error';
}

const StateRow: React.FC<RowProps> = ({ label, value, tone = 'default' }) => {
  const cls =
    tone === 'error'
      ? 'text-[#F87171] font-semibold'
      : tone === 'warn'
        ? 'text-[#FBBF24] font-semibold'
        : 'text-[#F1F5F9] font-medium';
  return (
    <div className="flex items-center justify-between gap-2 border-b border-[#25465D]/55 py-1.5 text-xs last:border-b-0">
      <span className="text-[#849AAF]">{label}</span>
      <span className={`telekin-data text-right tabular-nums ${cls}`}>{value}</span>
    </div>
  );
};

export const SystemStatePanel: React.FC = () => {
  const status = useRobotStore((s) => s.status);

  const fmtBool = (val: boolean | null) => (val === null ? 'unknown' : val ? 'Yes' : 'No');

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-[#25465D]/75 bg-[#091827] px-3.5 py-1">
        <StateRow label="Driver" value={status.driver} />
        <StateRow label="Controller IP" value={status.controller_ip ?? 'n/a'} />
        <StateRow label="SDK version" value={status.sdk_version ?? 'n/a'} />
        <StateRow label="Controller version" value={status.controller_version ?? 'n/a'} />
        <StateRow label="Robot mode" value={status.robot_mode ?? 'unknown'} />
        <StateRow label="Robot state" value={status.robot_state ?? 'unknown'} />
        <StateRow label="Program state" value={status.program_state ?? 'unknown'} />
        <StateRow label="Motion complete" value={fmtBool(status.motion_complete)} />
        <StateRow
          label="E-Stop (telemetry)"
          value={fmtBool(status.emergency_stop)}
          tone={status.emergency_stop ? 'error' : 'default'}
        />
        <StateRow
          label="Collision (telemetry)"
          value={fmtBool(status.collision_detected)}
          tone={status.collision_detected ? 'error' : 'default'}
        />
        <StateRow
          label="Safety stop 0 / 1"
          value={`${fmtBool(status.safety_stop0)} / ${fmtBool(status.safety_stop1)}`}
          tone={status.safety_stop0 || status.safety_stop1 ? 'warn' : 'default'}
        />
        <StateRow label="Host freshness" value={status.host_freshness} tone={status.stale ? 'warn' : 'default'} />
        <StateRow label="Controller freshness" value={status.controller_freshness} />
        <StateRow
          label="Sample age"
          value={status.data_age_sec !== null ? `${status.data_age_sec.toFixed(2)} s` : 'n/a'}
        />
      </div>
      <p className="text-[11px] text-[#849AAF]">
        Safety flags above reflect software telemetry cache only and do not verify physical safety relays.
      </p>
    </div>
  );
};
