export interface ErrorDetail {
  code: string;
  message: string;
  detail?: unknown;
}

export interface ErrorResponse {
  request_id: string;
  error: ErrorDetail;
}

export interface HealthResponse {
  request_id: string;
  status: 'ok' | 'degraded';
  driver: string;
  connected: boolean;
  stale: boolean;
  host_freshness: string;
  telemetry_running: boolean;
  ws_clients: number;
  uptime_sec: number;
}

export interface SystemInfoResponse {
  request_id: string;
  app_name: string;
  version: string;
  phase: string;
  driver: string;
  read_only: boolean;
  physical_motion_enabled: boolean;
  sdk_version: string | null;
  controller_version: string | null;
  urdf_model: string | null;
  multi_user_ready: {
    auth_enabled: boolean;
    localhost_only: boolean;
    request_context_prepared: boolean;
    single_robot_service: boolean;
  };
  capabilities: {
    websocket_telemetry: boolean;
    urdf_assets: boolean;
    mcp_bridge: boolean;
    mock_position_write: boolean;
  };
}

export interface PendingRequestInfo {
  id: string;
  command: string;
  source: string;
  state: string;
  expires_in_sec?: number;
  detail?: string;
}

export interface RobotStatusSnapshot {
  request_id?: string;
  sequence: number;
  connected: boolean;
  stale: boolean;
  driver: string;
  controller_ip: string | null;
  sdk_version: string | null;
  controller_version: string | null;
  joints_deg: number[] | null;
  tcp_mm_deg: number[] | null;
  flange_pose_mm_deg: number[] | null;
  tool_offset_mm_deg: number[] | null;
  wobj_offset_mm_deg: number[] | null;
  ft_sensor_data?: number[] | null;
  gripper: string;
  motion_supported: boolean;
  robot_mode: string | null;
  robot_mode_code: number | null;
  robot_state: string | null;
  robot_state_code: number | null;
  program_state: string | null;
  program_state_code: number | null;
  enabled: boolean | null;
  motion_complete: boolean | null;
  motion_progress_pct?: number | null;
  main_error_code: number | null;
  sub_error_code: number | null;
  tool_id: number | null;
  workobject_id: number | null;
  emergency_stop: boolean | null;
  collision_detected: boolean | null;
  safety_stop0: boolean | null;
  safety_stop1: boolean | null;
  host_received_at_utc: string | null;
  data_age_sec: number | null;
  host_freshness: 'fresh' | 'stale' | 'unavailable' | string;
  controller_freshness: string;
  end_to_end_latency: string;
  telemetry_source: string | null;
  controller_frame?: number | null;
  read_duration_ms: number | null;
  sample_rate_hz: number | null;
  skipped_polls: number;
  rate_degraded: boolean;
  effective_poll_hz: number | null;
  diagnostics: string[];
  note: string;
  cache_updated_at_utc: string | null;
  cache_disclaimer: string;
  pending: PendingRequestInfo | null;
  last_request: PendingRequestInfo | null;
  request_history: PendingRequestInfo[];
}

export interface JointsResponse {
  request_id: string;
  connected: boolean;
  stale: boolean;
  host_freshness: string;
  controller_freshness: string;
  joint_names: string[];
  units: string;
  joints_deg: number[] | null;
  joints_rad: number[] | null;
  host_received_at_utc: string | null;
  data_age_sec: number | null;
}

export interface TcpResponse {
  request_id: string;
  connected: boolean;
  stale: boolean;
  host_freshness: string;
  controller_freshness: string;
  units: Record<string, string>;
  tcp_mm_deg: number[] | null;
  tool_id: number | null;
  workobject_id: number | null;
  tool_offset_mm_deg: number[] | null;
  wobj_offset_mm_deg: number[] | null;
  euler_convention_verified: boolean;
  host_received_at_utc: string | null;
  data_age_sec: number | null;
}

export interface FlangeResponse {
  request_id: string;
  connected: boolean;
  stale: boolean;
  host_freshness: string;
  units: Record<string, string>;
  sdk_flange_pose_mm_deg: number[] | null;
  fk_flange_pose_mm_deg: number[] | null;
  flange_offset_z_m: number;
  fk_provenance: string;
  euler_convention_verified: boolean;
  host_received_at_utc: string | null;
  data_age_sec: number | null;
}

export interface DiagnosticsResponse {
  request_id: string;
  connected: boolean;
  stale: boolean;
  driver: string;
  host_freshness: string;
  controller_freshness: string;
  end_to_end_latency: string;
  main_error_code: number | null;
  sub_error_code: number | null;
  emergency_stop: boolean | null;
  collision_detected: boolean | null;
  safety_stop0: boolean | null;
  safety_stop1: boolean | null;
  diagnostics: string[];
  note: string;
  cache_disclaimer: string;
}

export interface ConnectionActionResponse {
  request_id: string;
  action: 'connect' | 'disconnect';
  connected: boolean;
  driver: string;
  stale: boolean;
  message: string;
}

export interface PerformanceResponse {
  request_id: string;
  driver: string;
  connected: boolean;
  telemetry_running: boolean;
  configured_telemetry_hz: number;
  effective_poll_hz: number | null;
  rate_degraded: boolean;
  sample_rate_hz: number | null;
  read_duration_ms: number | null;
  skipped_polls: number;
  telemetry_source: string | null;
  host_sample_age_sec: number | null;
  host_freshness: string;
  controller_freshness: string;
  ws_client_count: number;
  ws_broadcast_rate_hz: number;
  ws_dropped_messages: number;
}

export interface LinkVisualAsset {
  link_name: string;
  mesh_url: string;
  origin_xyz: [number, number, number];
  origin_rpy: [number, number, number];
  scale: [number, number, number];
}

export interface JointDescription {
  name: string;
  parent_link: string;
  child_link: string;
  axis: [number, number, number];
  origin_xyz: [number, number, number];
  origin_rpy: [number, number, number];
  limit_lower_deg: number | null;
  limit_upper_deg: number | null;
}

export interface RobotDescriptionResponse {
  request_id: string;
  robot_name: string;
  urdf_url: string;
  coordinate_frame: string;
  joint_order: number[];
  joint_names: string[];
  units: Record<string, string>;
  flange_offset_z_m: number;
  euler_convention_verified: boolean;
  joints: JointDescription[];
  links: LinkVisualAsset[];
}

export interface PositionItem {
  id: number | null;
  name: string;
  driver: string;
  controller_identity: string | null;
  joints_deg: number[];
  tcp_mm_deg: number[] | null;
  units: Record<string, string>;
  captured_at_utc: string;
  host_telemetry_received_at_utc: string | null;
  tool_id: number | null;
  workobject_id: number | null;
  validation_state: string;
}

export interface PositionListResponse {
  request_id: string;
  count: number;
  positions: PositionItem[];
}

export interface PositionDetailResponse {
  request_id: string;
  position: PositionItem;
}

export interface PositionDeleteResponse {
  request_id: string;
  deleted: string;
}

export interface WsTelemetryMessage {
  schema_version: string;
  type: 'telemetry' | 'heartbeat' | 'error';
  timestamp_utc: string;
  sequence: number;
  data?: RobotStatusSnapshot | null;
  detail?: string | null;
}

export type MotionCommandType =
  | 'move_j'
  | 'move_l'
  | 'jog'
  | 'set_speed'
  | 'enable'
  | 'disable'
  | 'reset_error'
  | 'stop'
  | 'move_home'
  | 'activate_gripper'
  | 'reset_gripper'
  | 'set_gripper'
  | 'open_gripper'
  | 'close_gripper';

export type MotionLifecycleState =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'expired'
  | 'executing'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'stop_requested'
  | 'stopped'
  | 'execution_unknown';

export interface InterlockCheckItem {
  name: string;
  passed: boolean;
  severity: 'blocker' | 'warning' | 'info';
  detail: string;
}

export interface MotionTargetPayload {
  joints_deg?: number[] | null;
  pose_mm_deg?: number[] | null;
  jog_axis?: number | null;
  jog_direction?: -1 | 1 | null;
  jog_step?: number | null;
  jog_frame?: 'joint' | 'base' | 'tool' | 'workobject' | null;
  tool_id?: number | null;
  workobject_id?: number | null;
  gripper_index?: number | null;
  gripper_pos_pct?: number | null;
  gripper_force_pct?: number | null;
  source_position_name?: string | null;
  source_position_driver?: 'mock' | 'fairino' | null;
  units?: Record<string, string>;
}

export interface StateTransitionEntry {
  from_state: string | null;
  to_state: string;
  at_utc: string;
  reason: string;
}

export interface EulerCheckInfo {
  verified: boolean;
  best_convention: string | null;
  translation_residual_mm: number | null;
  rotation_residual_deg: number | null;
  note: string;
}

export interface StationaryVerificationReport {
  verified: boolean;
  checked_at_utc: string;
  controller_ip: string | null;
  joints_deg: number[] | null;
  tcp_mm_deg: number[] | null;
  controller_fk_pose_mm_deg: number[] | null;
  fk_note: string;
  euler_check?: EulerCheckInfo | null;
  cnde_liveliness: string;
  controller_soft_limits_deg: Array<[number, number]> | null;
  limit_note: string;
  stop_channel_ok: boolean;
  stop_note: string;
  enabled: boolean | null;
  robot_mode: string | null;
}

export interface MotionCapabilities {
  driver: string;
  robot_id: string;
  read_only: boolean;
  physical_motion_enabled: boolean;
  physical_jog_enabled?: boolean;
  physical_movel_enabled?: boolean;
  physical_service_controls_enabled?: boolean;
  unrestricted_limits?: boolean;
  mock_execution_allowed: boolean;
  require_stationary_check?: boolean;
  stationary_verified?: boolean;
  stationary_checked_at_utc?: string | null;
  euler_convention_verified?: boolean;
  euler_check_note?: string;
  max_step_deg?: number;
  max_teach_step_deg?: number;
  max_jog_step_deg?: number;
  max_speed_pct?: number;
  supported_commands: string[];
  mock_commands: string[];
  speed_range_pct: [number, number];
  urdf_soft_limits_deg: Array<[number, number]>;
  controller_soft_limits_deg?: Array<[number, number]> | null;
  urdf_limits_disclaimer: string;
  stop_architecture_verified: boolean;
  blocked_reasons: string[];
}

export interface MotionCommandRecord {
  command_id: string;
  robot_id: string;
  driver: string;
  driver_identity: string;
  is_mock: boolean;
  command_type: MotionCommandType;
  command_source: string;
  created_at_utc: string;
  expires_at_utc: string;
  expires_in_sec: number;
  target: MotionTargetPayload;
  requested_speed_pct: number;
  approval_state: string;
  execution_state: string;
  lifecycle_state: MotionLifecycleState;
  sdk_return_code: number | null;
  error_code: string | null;
  error_message: string | null;
  actual_completion_state: string;
  progress_pct: number | null;
  note: string;
  interlocks: InterlockCheckItem[];
  state_history: StateTransitionEntry[];
}

export interface ExecutionOwnership {
  owner: string | null;
  active: boolean;
  connection_epoch: number | null;
  execution_inhibited: boolean;
  generation: number;
  outcome_unknown: boolean;
  dispatch_inflight: boolean;
}

export interface MotionStatusResponse {
  request_id: string;
  ownership?: ExecutionOwnership;
  capabilities: MotionCapabilities;
  active_command: MotionCommandRecord | null;
  last_command: MotionCommandRecord | null;
  history: MotionCommandRecord[];
}

export interface MotionReconcileResponse {
  request_id: string;
  ownership: ExecutionOwnership;
}

export interface MotionCommandResponse {
  request_id: string;
  command: MotionCommandRecord;
}

export type SoftwareStopOutcome = 'confirmed' | 'cancelled_pending' | 'unknown' | 'requested';

export interface MotionStopResponse {
  request_id: string;
  stopped: boolean;
  outcome: SoftwareStopOutcome;
  message: string;
  command: MotionCommandRecord | null;
}

export interface MotionStationaryVerifyResponse {
  request_id: string;
  report: StationaryVerificationReport;
}

export interface MotionRequestCreatePayload {
  command_type: MotionCommandType;
  command_source?: string;
  requested_speed_pct: number;
  target?: MotionTargetPayload;
  note?: string;
}

export type ActionStepType = 'move_j' | 'gripper' | 'wait';

export interface ActionStep {
  id: string;
  type: ActionStepType;
  label: string;
  joints_deg?: number[] | null;
  tcp_mm_deg?: number[] | null;
  speed_pct?: number;
  gripper_index?: number;
  gripper_pos_pct?: number;
  gripper_force_pct?: number;
  wait_sec?: number;
}

export interface TeachActionItem {
  name: string;
  driver: string;
  updated_at_utc: string;
  steps: ActionStep[];
}

export interface ActionListResponse {
  request_id: string;
  count: number;
  actions: TeachActionItem[];
}

export interface ActionDetailResponse {
  request_id: string;
  action: TeachActionItem;
}

export interface ActionDeleteResponse {
  request_id: string;
  deleted: string;
}

export interface ActionRunnerState {
  running: boolean;
  action_name: string | null;
  current_step_index: number | null;
  total_steps: number;
  current_loop: number;
  loop_count: number;
  state: 'idle' | 'running' | 'completed' | 'stopped' | 'failed';
  message: string;
  drag_teach: boolean;
}

export interface ActionRunnerResponse {
  request_id: string;
  runner: ActionRunnerState;
}

export interface ActionStopResponse {
  request_id: string;
  runner: ActionRunnerState & { stop_outcome: SoftwareStopOutcome };
}

export type AIProviderType = 'devmate' | 'gemini' | 'openai_compatible' | 'local_demo';

export interface AIConfigUpdate {
  provider: AIProviderType;
  model: string;
  base_url?: string;
  api_key?: string | null;
  proxy_url?: string;
  use_os_trust?: boolean;
}

export interface AIConnectionStatus {
  verified: boolean;
  category: string;
  message: string;
  tool_calls_verified: boolean;
  tool_error_category?: string;
  tool_message?: string;
}

export interface AIConfigState {
  provider: AIProviderType;
  model: string;
  base_url: string;
  has_api_key: boolean;
  masked_api_key: string;
  proxy_url: string;
  use_os_trust: boolean;
  connection: AIConnectionStatus | null;
  ready: boolean;
  tools: string[];
}

export interface AIConfigResponse {
  request_id: string;
  config: AIConfigState;
}

export interface AIToolCallLog {
  tool: string;
  args: Record<string, unknown>;
  result: Record<string, unknown>;
}

export interface AIProposedPlan {
  plan_id: string;
  source: 'ai' | 'mcp';
  expires_in_sec: number;
  name: string;
  loop_count: number;
  steps: ActionStep[];
  summary: string;
}

export interface AIChatResponse {
  request_id: string;
  reply: string;
  tool_calls: AIToolCallLog[];
  proposed_plan: AIProposedPlan | null;
}
