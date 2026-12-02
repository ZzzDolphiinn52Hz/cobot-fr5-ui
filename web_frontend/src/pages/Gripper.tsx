import React from 'react';
import { Hand, Lock, ShieldAlert } from 'lucide-react';
import { useRobotStore } from '../stores/robotStore';

const GRIPPER_LOCK_TIP = 'Gripper activation and physical commands are disabled until Phase 3 safety verification.';

export const Gripper: React.FC = () => {
  const status = useRobotStore((s) => s.status);

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 rounded-xl border border-amber-500/45 bg-amber-950/55 p-4 text-amber-200 shadow-xs">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
        <div>
          <h2 className="text-sm font-bold text-[#78350F]">Gripper Control Disabled (Hardware Unverified / Phase 2.5)</h2>
          <p className="mt-1 text-xs leading-relaxed">
            {GRIPPER_LOCK_TIP} End-effector I/O actuation requires safety validation and physical interlock checks scheduled for Phase 3.
          </p>
        </div>
      </div>

      <section className="rounded-xl border border-[#25465D] bg-[#0D2032] p-5 shadow-xs">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#132B40] text-[#00C9B7]">
              <Hand className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#F1F5F9]">End-Effector Telemetry Status</h3>
              <p className="text-xs text-[#849AAF]">Reported from RobotService snapshot</p>
            </div>
          </div>
          <span className="rounded-md border border-[#25465D] bg-[#091827] px-2.5 py-1 font-mono text-xs font-semibold text-[#F1F5F9]">
            gripper: {status.gripper}
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {['Activate Gripper', 'Open Jaw', 'Close Jaw', 'Reset Fault'].map((label) => (
            <button
              key={label}
              type="button"
              disabled
              title={GRIPPER_LOCK_TIP}
              className="inline-flex h-9 cursor-not-allowed items-center gap-1.5 rounded-lg border border-[#25465D] bg-[#091827] px-3.5 text-xs font-semibold text-[#94A3B8]"
            >
              <Lock className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
};
