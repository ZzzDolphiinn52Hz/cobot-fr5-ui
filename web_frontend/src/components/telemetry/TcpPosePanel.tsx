import React from 'react';
import { useRobotStore } from '../../stores/robotStore';

const AXIS_LABELS = ['X', 'Y', 'Z', 'Rx', 'Ry', 'Rz'] as const;

export const TcpPosePanel: React.FC = () => {
  const status = useRobotStore((s) => s.status);
  const description = useRobotStore((s) => s.description);

  const validLive = status.connected && !status.stale;
  const tcp = validLive && Array.isArray(status.tcp_mm_deg) && status.tcp_mm_deg.length === 6 ? status.tcp_mm_deg : null;
  const flange =
    validLive && Array.isArray(status.flange_pose_mm_deg) && status.flange_pose_mm_deg.length === 6
      ? status.flange_pose_mm_deg
      : null;

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-[#92400E]">
        {description?.euler_convention_verified
          ? 'TCP orientation verified against URDF convention.'
          : 'SDK TCP Rx/Ry/Rz orientation convention is unverified — 3D TCP crosshair renders position only.'}
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-[#172B43]">
          <span>SDK TCP Pose</span>
          <span className="font-mono text-[11px] font-normal text-[#64748B]">
            Tool {status.tool_id ?? 'n/a'} • Wobj {status.workobject_id ?? 'n/a'}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {AXIS_LABELS.map((label, idx) => (
            <div key={label} className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-2">
              <div className="text-[10px] font-medium text-[#64748B]">
                {label} ({idx < 3 ? 'mm' : 'deg'})
              </div>
              <div className="font-mono text-xs font-bold tabular-nums text-[#172B43]">
                {tcp ? tcp[idx].toFixed(2) : '--'}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-1.5 text-xs font-semibold text-[#172B43]">SDK Flange Pose (T0)</div>
        <div className="grid grid-cols-3 gap-2">
          {AXIS_LABELS.map((label, idx) => (
            <div key={label} className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5">
              <div className="text-[10px] font-medium text-[#64748B]">{label}</div>
              <div className="font-mono text-[11px] font-semibold tabular-nums text-[#172B43]">
                {flange ? flange[idx].toFixed(2) : '--'}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
