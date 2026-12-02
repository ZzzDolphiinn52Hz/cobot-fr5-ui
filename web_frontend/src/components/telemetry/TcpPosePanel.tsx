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
    <div className="flex h-full min-h-[250px] flex-col gap-3">
      <div className="flex flex-1 flex-col">
        <div className="mb-1.5 flex shrink-0 items-center justify-between text-xs font-semibold text-[#E2E8F0]">
          <span>TCP Pose</span>
          <span className="telekin-data text-[11px] font-normal text-[#849AAF]">
            Tool {status.tool_id ?? 'n/a'} · Wobj {status.workobject_id ?? 'n/a'}
          </span>
        </div>
        <div className="grid flex-1 grid-cols-3 gap-2">
          {AXIS_LABELS.map((label, idx) => (
            <div
              key={label}
              className="ks-subcard flex flex-col justify-center px-3 py-2"
            >
              <div className="text-[10.5px] font-medium text-[#849AAF]">
                {label} ({idx < 3 ? 'mm' : 'deg'})
              </div>
              <div className="telekin-data mt-0.5 text-sm font-semibold tabular-nums text-[#F1F5F9]">
                {tcp ? tcp[idx].toFixed(2) : '--'}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-1 flex-col">
        <div className="mb-1.5 shrink-0 text-xs font-semibold text-[#E2E8F0]">Flange Pose</div>
        <div className="grid flex-1 grid-cols-3 gap-2">
          {AXIS_LABELS.map((label, idx) => (
            <div
              key={label}
              className="ks-subcard flex flex-col justify-center px-3 py-2"
            >
              <div className="text-[10.5px] font-medium text-[#849AAF]">
                {label} ({idx < 3 ? 'mm' : 'deg'})
              </div>
              <div className="telekin-data mt-0.5 text-sm font-semibold tabular-nums text-[#CBD5E1]">
                {flange ? flange[idx].toFixed(2) : '--'}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
