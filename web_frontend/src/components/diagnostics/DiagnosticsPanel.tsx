import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useConnectionStore } from '../../stores/connectionStore';
import { useRobotStore } from '../../stores/robotStore';

export const DiagnosticsPanel: React.FC = () => {
  const [expanded, setExpanded] = useState(false);
  const status = useRobotStore((s) => s.status);
  const appEvents = useRobotStore((s) => s.appEvents);
  const lastApiError = useConnectionStore((s) => s.lastApiError);
  const lastRequestId = useConnectionStore((s) => s.lastRequestId);

  const notes = status.diagnostics ?? [];

  return (
    <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-bold text-[#172B43]">Diagnostics &amp; Events</h3>
          <span className="shrink-0 whitespace-nowrap rounded-full bg-[#F1F5F9] px-2.5 py-0.5 text-[11px] font-medium text-[#64748B]">
            {notes.length} controller {notes.length === 1 ? 'note' : 'notes'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2.5 text-xs font-medium text-[#172B43] hover:bg-[#F8FAFC]"
        >
          {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          {expanded ? 'Collapse' : 'Expand'}
        </button>
      </div>

      <p className="mt-1.5 text-[11px] text-[#64748B]">
        {status.cache_disclaimer ||
          'Read-only SDK telemetry; software diagnostics are not safety-rated.'}
      </p>

      {lastApiError && (
        <div className="mt-2 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-[#DC2626]">
          API Error: {lastApiError}
          {lastRequestId ? ` (request_id: ${lastRequestId})` : ''}
        </div>
      )}

      {expanded && (
        <div className="mt-2.5 max-h-36 overflow-y-auto rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 font-mono text-[11px] leading-relaxed text-[#172B43]">
          {notes.length === 0 && appEvents.length === 0 ? (
            <div className="text-[#64748B]">No diagnostics or events recorded yet.</div>
          ) : (
            <div className="space-y-1">
              {notes.map((line, i) => (
                <div key={`ctrl-${i}`} className="text-[#475569]">
                  [CTRL] {line}
                </div>
              ))}
              {appEvents.map((ev, i) => (
                <div key={`ev-${i}`}>
                  [{ev.source} {ev.timestampUtc.slice(11, 19)}] {ev.message}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
