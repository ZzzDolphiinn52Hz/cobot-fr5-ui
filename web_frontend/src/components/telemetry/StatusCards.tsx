import React from 'react';
import { Activity, AlertCircle, CheckCircle2, Compass, Cpu } from 'lucide-react';
import { useRobotStore } from '../../stores/robotStore';

interface CardItemProps {
  icon: React.ReactNode;
  label: string;
  value: string;
  tone?: 'default' | 'good' | 'warn' | 'error';
}

const CardItem: React.FC<CardItemProps> = ({ icon, label, value, tone = 'default' }) => {
  const valueTone =
    tone === 'good'
      ? 'text-[#16A34A]'
      : tone === 'warn'
        ? 'text-[#D97706]'
        : tone === 'error'
          ? 'text-[#DC2626]'
          : 'text-[#172B43]';

  return (
    <div className="flex items-center gap-3 rounded-xl border border-[#E2E8F0] bg-white px-4 py-3 shadow-xs">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#F1F5F9] text-[#087FC1]">
        {icon}
      </div>
      <div className="min-w-0">
        <div className="truncate text-xs font-medium text-[#64748B]">{label}</div>
        <div className={`truncate text-sm font-bold tabular-nums ${valueTone}`}>{value}</div>
      </div>
    </div>
  );
};

export const StatusCards: React.FC = () => {
  const status = useRobotStore((s) => s.status);

  const mainErr = status.main_error_code ?? 0;
  const subErr = status.sub_error_code ?? 0;
  const hasFault = mainErr !== 0 || subErr !== 0 || Boolean(status.emergency_stop) || Boolean(status.collision_detected);

  const robotStateValue = !status.connected
    ? 'offline'
    : status.robot_state ?? status.program_state ?? 'unknown';

  const servoValue = !status.connected
    ? 'En: n/a • Done: n/a'
    : `En: ${status.enabled === null ? 'n/a' : status.enabled ? 'Yes' : 'No'} • Done: ${
        status.motion_complete === null ? 'n/a' : status.motion_complete ? 'Yes' : 'No'
      }`;

  const faultValue = !status.connected
    ? 'n/a'
    : status.emergency_stop
      ? `E-STOP (${mainErr}/${subErr})`
      : status.collision_detected
        ? `COLLISION (${mainErr}/${subErr})`
        : `${mainErr} / ${subErr}`;

  const frameValue =
    status.tool_id !== null || status.workobject_id !== null
      ? `T${status.tool_id ?? '?'} / W${status.workobject_id ?? '?'}`
      : 'n/a';

  return (
    <section aria-label="Robot Status Summary" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <CardItem
        icon={<Cpu className="h-4 w-4" />}
        label="Robot state"
        value={robotStateValue}
        tone={!status.connected ? 'default' : robotStateValue === 'running' ? 'good' : 'default'}
      />
      <CardItem
        icon={<CheckCircle2 className="h-4 w-4" />}
        label="Servo / motion"
        value={servoValue}
        tone={!status.connected ? 'default' : status.enabled ? 'good' : 'warn'}
      />
      <CardItem
        icon={hasFault ? <AlertCircle className="h-4 w-4 text-[#DC2626]" /> : <Activity className="h-4 w-4" />}
        label="Controller fault"
        value={faultValue}
        tone={hasFault ? 'error' : 'default'}
      />
      <CardItem
        icon={<Compass className="h-4 w-4" />}
        label="Active frame"
        value={frameValue}
      />
    </section>
  );
};
