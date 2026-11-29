import React from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Trash2 } from 'lucide-react';
import { useRobotStore } from '../../stores/robotStore';

const JOINT_COLORS = ['#087FC1', '#16A34A', '#D97706', '#7C3AED', '#DC2626', '#0F766E'];

export const JointHistoryChart: React.FC = () => {
  const history = useRobotStore((s) => s.jointHistory);
  const clearJointHistory = useRobotStore((s) => s.clearJointHistory);

  return (
    <section className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-[#172B43]">Live Joint Angle History</h3>
          <p className="text-xs text-[#64748B]">
            Last {history.length} host telemetry samples (max 120, degrees)
          </p>
        </div>
        <button
          type="button"
          onClick={clearJointHistory}
          disabled={history.length === 0}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2.5 text-xs font-medium text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#172B43] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Clear
        </button>
      </div>

      {history.length < 2 ? (
        <div className="flex h-[200px] items-center justify-center rounded-lg border border-dashed border-[#E2E8F0] bg-[#F8FAFC] text-xs text-[#64748B]">
          Waiting for live connected samples to plot joint trajectories...
        </div>
      ) : (
        <div className="h-[220px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={history} margin={{ top: 6, right: 12, left: -10, bottom: 2 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis dataKey="time" tick={{ fontSize: 10, fill: '#64748B' }} minTickGap={24} />
              <YAxis tick={{ fontSize: 10, fill: '#64748B' }} unit="°" domain={['auto', 'auto']} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#FFFFFF',
                  borderColor: '#E2E8F0',
                  borderRadius: '8px',
                  fontSize: '11px',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              {(['j1', 'j2', 'j3', 'j4', 'j5', 'j6'] as const).map((key, idx) => (
                <Line
                  key={key}
                  type="monotone"
                  dataKey={key}
                  name={key.toUpperCase()}
                  stroke={JOINT_COLORS[idx]}
                  strokeWidth={1.75}
                  dot={false}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
};
