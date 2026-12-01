import { create } from 'zustand';
import type { RobotDescriptionResponse, RobotStatusSnapshot, SystemInfoResponse } from '../types/robot';

export interface JointHistoryPoint {
  time: string;
  j1: number;
  j2: number;
  j3: number;
  j4: number;
  j5: number;
  j6: number;
}

export interface HostAppEvent {
  timestampUtc: string;
  source: 'WEB' | 'CTRL';
  message: string;
}

const MAX_JOINT_HISTORY = 120;
const MAX_APP_EVENTS = 40;

const INITIAL_STATUS: RobotStatusSnapshot = {
  sequence: 0,
  connected: false,
  stale: true,
  driver: 'unknown',
  controller_ip: null,
  sdk_version: null,
  controller_version: null,
  joints_deg: null,
  tcp_mm_deg: null,
  flange_pose_mm_deg: null,
  tool_offset_mm_deg: null,
  wobj_offset_mm_deg: null,
  gripper: 'unknown',
  motion_supported: false,
  robot_mode: null,
  robot_mode_code: null,
  robot_state: null,
  robot_state_code: null,
  program_state: null,
  program_state_code: null,
  enabled: null,
  motion_complete: null,
  main_error_code: null,
  sub_error_code: null,
  tool_id: null,
  workobject_id: null,
  emergency_stop: null,
  collision_detected: null,
  safety_stop0: null,
  safety_stop1: null,
  host_received_at_utc: null,
  data_age_sec: null,
  host_freshness: 'unavailable',
  controller_freshness: 'unknown',
  end_to_end_latency: 'unknown',
  telemetry_source: null,
  controller_frame: null,
  read_duration_ms: null,
  sample_rate_hz: 0,
  skipped_polls: 0,
  rate_degraded: false,
  effective_poll_hz: null,
  diagnostics: [],
  note: 'Waiting for backend telemetry.',
  cache_updated_at_utc: null,
  cache_disclaimer: '',
  pending: null,
  last_request: null,
  request_history: [],
};

interface RobotStoreState {
  status: RobotStatusSnapshot;
  systemInfo: SystemInfoResponse | null;
  description: RobotDescriptionResponse | null;
  jointHistory: JointHistoryPoint[];
  appEvents: HostAppEvent[];
  lastSampleReceivedMonoMs: number | null;
  applyTelemetry: (snapshot: RobotStatusSnapshot) => void;
  setSystemInfo: (info: SystemInfoResponse) => void;
  setDescription: (desc: RobotDescriptionResponse) => void;
  addAppEvent: (message: string, source?: 'WEB' | 'CTRL') => void;
  clearJointHistory: () => void;
}

export const useRobotStore = create<RobotStoreState>((set) => ({
  status: INITIAL_STATUS,
  systemInfo: null,
  description: null,
  jointHistory: [],
  appEvents: [],
  lastSampleReceivedMonoMs: null,

  applyTelemetry: (snapshot) =>
    set((state) => {
      const prev = state.status;
      const events = [...state.appEvents];
      if (prev.connected !== snapshot.connected) {
        events.unshift({
          timestampUtc: new Date().toISOString(),
          source: 'WEB',
          message: snapshot.connected ? 'Robot connected' : 'Robot disconnected',
        });
      }
      if (snapshot.connected && prev.stale !== snapshot.stale && snapshot.stale) {
        events.unshift({
          timestampUtc: new Date().toISOString(),
          source: 'WEB',
          message: 'Telemetry marked stale / unavailable',
        });
      }

      let history = state.jointHistory;
      if (
        snapshot.connected &&
        !snapshot.stale &&
        Array.isArray(snapshot.joints_deg) &&
        snapshot.joints_deg.length === 6 &&
        snapshot.joints_deg.every((v) => Number.isFinite(v))
      ) {
        const isNewTimestamp = snapshot.host_received_at_utc !== prev.host_received_at_utc;
        if (isNewTimestamp || history.length === 0) {
          const tLabel = snapshot.host_received_at_utc
            ? snapshot.host_received_at_utc.slice(11, 21)
            : new Date().toISOString().slice(11, 21);
          const point: JointHistoryPoint = {
            time: tLabel,
            j1: Number(snapshot.joints_deg[0].toFixed(2)),
            j2: Number(snapshot.joints_deg[1].toFixed(2)),
            j3: Number(snapshot.joints_deg[2].toFixed(2)),
            j4: Number(snapshot.joints_deg[3].toFixed(2)),
            j5: Number(snapshot.joints_deg[4].toFixed(2)),
            j6: Number(snapshot.joints_deg[5].toFixed(2)),
          };
          history = [...history, point].slice(-MAX_JOINT_HISTORY);
        }
      }

      return {
        status: snapshot,
        jointHistory: history,
        appEvents: events.slice(0, MAX_APP_EVENTS),
        lastSampleReceivedMonoMs:
          snapshot.connected && !snapshot.stale ? performance.now() : state.lastSampleReceivedMonoMs,
      };
    }),

  setSystemInfo: (systemInfo) => set({ systemInfo }),
  setDescription: (description) => set({ description }),
  addAppEvent: (message, source = 'WEB') =>
    set((state) => ({
      appEvents: [{ timestampUtc: new Date().toISOString(), source, message }, ...state.appEvents].slice(
        0,
        MAX_APP_EVENTS,
      ),
    })),
  clearJointHistory: () => set({ jointHistory: [] }),
}));
