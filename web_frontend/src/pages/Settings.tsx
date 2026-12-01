import React from 'react';
import { RotateCcw, Shield } from 'lucide-react';
import { SystemStatePanel } from '../components/telemetry/SystemStatePanel';
import { useRobotStore } from '../stores/robotStore';
import { useUiStore } from '../stores/uiStore';

export const Settings: React.FC = () => {
  const systemInfo = useRobotStore((s) => s.systemInfo);
  const status = useRobotStore((s) => s.status);
  const showGrid = useUiStore((s) => s.showGrid);
  const showWorkbench = useUiStore((s) => s.showWorkbench);
  const showBaseAxes = useUiStore((s) => s.showBaseAxes);
  const showFlangeAxes = useUiStore((s) => s.showFlangeAxes);
  const showTcpMarker = useUiStore((s) => s.showTcpMarker);
  const showTrail = useUiStore((s) => s.showTrail);
  const smoothMotion = useUiStore((s) => s.smoothMotion);
  const trailMaxPoints = useUiStore((s) => s.trailMaxPoints);
  const togglePref = useUiStore((s) => s.togglePref);
  const setTrailMaxPoints = useUiStore((s) => s.setTrailMaxPoints);
  const resetPreferences = useUiStore((s) => s.resetPreferences);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Backend System Configuration (Read-only) */}
      <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs lg:col-span-6">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#0F172A]">Backend System Configuration</h2>
          <span className="inline-flex items-center gap-1 rounded bg-[#F1F5F9] px-2 py-0.5 text-[11px] font-semibold text-[#64748B]">
            <Shield className="h-3 w-3" />
            Read-Only
          </span>
        </div>
        <p className="mb-3 text-xs text-[#64748B]">
          Driver selection, controller IP, and security flags are managed on the Python backend (`config/robot_config.yaml`). No secrets are stored in browser state.
        </p>

        <div className="divide-y divide-[#F1F5F9] rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs">
          {[
            ['Application', systemInfo?.app_name ?? 'FAIRINO FR5 Web Control Center'],
            ['Version / Phase', `${systemInfo?.version ?? '2.5.0'} / ${systemInfo?.phase ?? 'Phase 2.5'}`],
            ['Active Driver', systemInfo?.driver ?? status.driver],
            ['Controller IP', status.controller_ip ?? 'n/a'],
            ['Read-Only Mode', systemInfo ? String(systemInfo.read_only) : 'true'],
            ['Physical Motion Enabled', systemInfo ? String(systemInfo.physical_motion_enabled) : 'false'],
            ['URDF Model', systemInfo?.urdf_model ?? 'fairino5_v6.urdf'],
            ['SDK Version', systemInfo?.sdk_version ?? status.sdk_version ?? 'n/a'],
            ['Controller Version', systemInfo?.controller_version ?? status.controller_version ?? 'n/a'],
            ['Localhost Gate', systemInfo ? String(systemInfo.multi_user_ready.localhost_only) : 'true'],
          ].map(([k, v]) => (
            <div key={k} className="flex items-center justify-between py-2">
              <span className="text-[#64748B]">{k}</span>
              <span className="font-mono font-semibold text-[#0F172A]">{v}</span>
            </div>
          ))}
        </div>
      </section>

      {/* UI-only localStorage Preferences */}
      <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs lg:col-span-6">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A]">3D Display Preferences (Local Browser)</h2>
            <p className="text-xs text-[#64748B]">Stored safely in browser localStorage only</p>
          </div>
          <button
            type="button"
            onClick={resetPreferences}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-2.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
        </div>

        <div className="space-y-2">
          {(
            [
              ['showGrid', 'Show Floor Reference Grid', showGrid],
              ['showWorkbench', 'Show Workbench & Mounting Plate', showWorkbench],
              ['showBaseAxes', 'Show Base Frame Triad (X/Y/Z)', showBaseAxes],
              ['showFlangeAxes', 'Show FK Flange Triad (T0)', showFlangeAxes],
              ['showTcpMarker', 'Show SDK TCP Crosshair (Position Only)', showTcpMarker],
              ['showTrail', 'Show TCP Path Trail', showTrail],
              ['smoothMotion', 'Visual Joint Interpolation (Never Alters Readbacks)', smoothMotion],
            ] as const
          ).map(([key, label, value]) => (
            <label
              key={key}
              className="flex cursor-pointer items-center justify-between rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs font-medium text-[#0F172A]"
            >
              <span>{label}</span>
              <input
                type="checkbox"
                checked={value}
                onChange={() => togglePref(key)}
                className="h-4 w-4 accent-[#0D9488]"
              />
            </label>
          ))}

          <div className="flex items-center justify-between rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs">
            <span className="font-medium text-[#0F172A]">TCP Trail Max Samples</span>
            <select
              aria-label="TCP Trail Max Samples"
              value={trailMaxPoints}
              onChange={(e) => setTrailMaxPoints(Number(e.target.value) as 100 | 300 | 600)}
              className="rounded border border-[#E2E8F0] bg-white px-2 py-1 font-mono text-xs font-semibold text-[#0F172A]"
            >
              <option value={100}>100 points</option>
              <option value={300}>300 points</option>
              <option value={600}>600 points</option>
            </select>
          </div>
        </div>
      </section>

      {/* Live Controller & System Telemetry (moved from Dashboard) */}
      <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs lg:col-span-12">
        <div className="mb-3">
          <h2 className="text-sm font-bold text-[#0F172A]">System Telemetry &amp; Controller State</h2>
          <p className="text-xs text-[#64748B]">Live controller mode, error codes, safety flags, and telemetry freshness.</p>
        </div>
        <SystemStatePanel />
      </section>
    </div>
  );
};
