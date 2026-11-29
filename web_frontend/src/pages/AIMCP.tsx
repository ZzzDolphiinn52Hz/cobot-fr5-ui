import React from 'react';
import { Bot, Cpu, Lock, ShieldAlert } from 'lucide-react';
import { useRobotStore } from '../stores/robotStore';

export const AIMCP: React.FC = () => {
  const status = useRobotStore((s) => s.status);
  const systemInfo = useRobotStore((s) => s.systemInfo);

  const pending = status.pending;
  const lastRequest = status.last_request;
  const history = status.request_history ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 rounded-xl border border-sky-200 bg-sky-50 p-4 text-[#172B43] shadow-xs">
        <Cpu className="mt-0.5 h-5 w-5 shrink-0 text-[#087FC1]" />
        <div>
          <h2 className="text-sm font-bold">MCP Bridge &amp; AI Governance (Phase 2.5 Read-Only)</h2>
          <p className="mt-1 text-xs leading-relaxed text-[#475569]">
            MCP tools connect through the shared Python backend without requiring Qt. AI agents NEVER auto-approve physical robot commands; physical execution remains disabled until Phase 3 safety validation.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Pending & Recent Requests */}
        <section className="space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs lg:col-span-7">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#172B43]">MCP Request Queue &amp; Approval Gate</h3>
            <span className="rounded-md bg-[#F1F5F9] px-2 py-0.5 text-xs font-semibold text-[#172B43]">
              mcp_bridge: {systemInfo?.capabilities.mcp_bridge ? 'ready' : 'unknown'}
            </span>
          </div>

          <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="mb-1 text-xs font-semibold text-[#64748B]">Pending Confirmation Request</div>
            {pending ? (
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-[#172B43]">{pending.command}</span>
                  <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-[#B45309]">
                    {pending.state}
                  </span>
                </div>
                <div className="text-[#64748B]">
                  ID: {pending.id} • Source: {pending.source}
                  {pending.expires_in_sec !== undefined ? ` • Expires in ${pending.expires_in_sec}s` : ''}
                </div>
                {pending.detail && <div className="text-[#172B43]">{pending.detail}</div>}
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    disabled
                    title="Physical approval is disabled in Phase 2.5 read-only web UI."
                    className="inline-flex h-8 cursor-not-allowed items-center gap-1 rounded border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#94A3B8]"
                  >
                    <Lock className="h-3 w-3" />
                    Approve (Locked)
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#64748B]">No pending MCP action confirmation requests.</p>
            )}
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#172B43]">
              <span>Recent MCP Request History ({history.length})</span>
              {lastRequest && (
                <span className="font-mono text-[11px] font-normal text-[#64748B]">
                  Last: {lastRequest.command} ({lastRequest.state})
                </span>
              )}
            </div>

            {history.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#E2E8F0] bg-[#F8FAFC] p-4 text-center text-xs text-[#64748B]">
                No MCP requests logged in the current backend session.
              </div>
            ) : (
              <div className="space-y-1.5">
                {history.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-mono font-semibold text-[#172B43]">{item.command}</span>
                      <span className="ml-2 text-[#64748B]">({item.source})</span>
                    </div>
                    <span className="rounded bg-white px-2 py-0.5 font-mono text-[11px] text-[#475569]">
                      {item.state}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Read-only AI Context Snapshot */}
        <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs lg:col-span-5">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-[#087FC1]" />
            <h3 className="text-sm font-bold text-[#172B43]">Live AI / MCP Telemetry Summary</h3>
          </div>
          <p className="text-xs text-[#64748B]">
            Read-only context exposed to MCP inspection tools (`get_robot_status`, `get_joints`, `get_tcp`, `list_positions`):
          </p>
          <pre className="max-h-72 overflow-auto rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-[11px] text-[#172B43]">
            {JSON.stringify(
              {
                driver: status.driver,
                connected: status.connected,
                stale: status.stale,
                robot_mode: status.robot_mode,
                robot_state: status.robot_state,
                joints_deg: status.joints_deg,
                tcp_mm_deg: status.tcp_mm_deg,
                host_freshness: status.host_freshness,
              },
              null,
              2
            )}
          </pre>
          <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-[#92400E]">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-[#D97706]" />
            <span>Autonomous AI command dispatch is out of scope for Phase 2.5.</span>
          </div>
        </section>
      </div>
    </div>
  );
};
