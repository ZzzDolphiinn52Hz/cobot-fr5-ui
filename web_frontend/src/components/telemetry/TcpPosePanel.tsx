import React from 'react';
import { useRobotStore } from '../../stores/robotStore';

const AXIS_LABELS = ['X', 'Y', 'Z', 'Rx', 'Ry', 'Rz'] as const;

export const TcpPosePanel: React.FC = () => {
  const status = useRobotStore((s) => s.status);

  const validLive = status.connected && !status.stale;
  const tcp = validLive && Array.isArray(status.tcp_mm_deg) && status.tcp_mm_deg.length === 6 ? status.tcp_mm_deg : null;
  const flange =
    validLive && Array.isArray(status.flange_pose_mm_deg) && status.flange_pose_mm_deg.length === 6
      ? status.flange_pose_mm_deg
      : null;

  return (
    <div className="flex h-full min-h-[260px] flex-col gap-3.5">
      <div className="flex flex-1 flex-col">
        <div className="mb-2 flex shrink-0 items-center justify-between text-xs font-semibold text-[#0F172A]">
          <span>TCP Pose</span>
          <span className="font-mono text-[11px] font-normal text-[#64748B]">
            Tool {status.tool_id ?? 'n/a'} • Wobj {status.workobject_id ?? 'n/a'}
          </span>
        </div>
        <div className="grid flex-1 grid-cols-3 gap-2.5">
          {AXIS_LABELS.map((label, idx) => (
            <div
              key={label}
              className="flex flex-col justify-center rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5"
            >
              <div className="text-[11px] font-medium text-[#64748B]">
                {label} ({idx < 3 ? 'mm' : 'deg'})
              </div>
              <div className="mt-1 font-mono text-sm font-bold tabular-nums text-[#0F172A]">
                {tcp ? tcp[idx].toFixed(2) : '--'}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-1 flex-col">
        <div className="mb-2 shrink-0 text-xs font-semibold text-[#0F172A]">Flange Pose</div>
        <div className="grid flex-1 grid-cols-3 gap-2.5">
          {AXIS_LABELS.map((label, idx) => (
            <div
              key={label}
              className="flex flex-col justify-center rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5"
            >
              <div className="text-[11px] font-medium text-[#64748B]">
                {label} ({idx < 3 ? 'mm' : 'deg'})
              </div>
              <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-[#0F172A]">
                {flange ? flange[idx].toFixed(2) : '--'}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
