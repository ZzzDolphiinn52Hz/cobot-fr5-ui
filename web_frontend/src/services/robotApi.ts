import type {
  AIChatResponse,
  AIConfigResponse,
  AIProposedPlan,
  AIConfigUpdate,
  ActionDeleteResponse,
  ActionDetailResponse,
  ActionListResponse,
  ActionRunnerResponse,
  ActionStep,
  ActionStopResponse,
  ConnectionActionResponse,
  DiagnosticsResponse,
  FlangeResponse,
  HealthResponse,
  JointsResponse,
  MotionCommandResponse,
  MotionReconcileResponse,
  MotionRequestCreatePayload,
  MotionStationaryVerifyResponse,
  MotionStatusResponse,
  MotionStopResponse,
  PerformanceResponse,
  PositionDeleteResponse,
  PositionDetailResponse,
  PositionListResponse,
  RobotDescriptionResponse,
  RobotStatusSnapshot,
  SystemInfoResponse,
  TcpResponse,
} from '../types/robot';
import { requestJson } from './apiClient';

export const robotApi = {
  getHealth: () => requestJson<HealthResponse>('/api/v1/health'),
  getSystemInfo: () => requestJson<SystemInfoResponse>('/api/v1/system/info'),
  getStatus: () => requestJson<RobotStatusSnapshot>('/api/v1/robot/status'),
  getJoints: () => requestJson<JointsResponse>('/api/v1/robot/joints'),
  getTcp: () => requestJson<TcpResponse>('/api/v1/robot/tcp'),
  getFlange: () => requestJson<FlangeResponse>('/api/v1/robot/flange'),
  getDiagnostics: () => requestJson<DiagnosticsResponse>('/api/v1/robot/diagnostics'),
  getDescription: () => requestJson<RobotDescriptionResponse>('/api/v1/robot/description'),
  getTelemetryLatest: () => requestJson<RobotStatusSnapshot>('/api/v1/telemetry/latest'),
  getPerformance: () => requestJson<PerformanceResponse>('/api/v1/telemetry/performance'),
  connect: () => requestJson<ConnectionActionResponse>('/api/v1/robot/connect', { method: 'POST' }, 8000),
  disconnect: () => requestJson<ConnectionActionResponse>('/api/v1/robot/disconnect', { method: 'POST' }, 5000),
  listPositions: (driver?: 'mock' | 'fairino') => {
    const query = driver ? `?driver=${encodeURIComponent(driver)}` : '';
    return requestJson<PositionListResponse>(`/api/v1/positions${query}`);
  },
  getPosition: (positionId: string) =>
    requestJson<PositionDetailResponse>(`/api/v1/positions/${encodeURIComponent(positionId)}`),
  createMockPosition: (name: string, overwrite = false) =>
    requestJson<PositionDetailResponse>('/api/v1/positions', {
      method: 'POST',
      body: JSON.stringify({ name, overwrite }),
    }),
  deleteMockPosition: (positionId: string) =>
    requestJson<PositionDeleteResponse>(`/api/v1/positions/${encodeURIComponent(positionId)}`, {
      method: 'DELETE',
    }),
  getMotionStatus: () => requestJson<MotionStatusResponse>('/api/v1/motion/status'),
  createMotionRequest: (payload: MotionRequestCreatePayload) =>
    requestJson<MotionCommandResponse>('/api/v1/motion/requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  approveMotionRequest: (commandId: string) =>
    requestJson<MotionCommandResponse>(`/api/v1/motion/requests/${encodeURIComponent(commandId)}/approve`, {
      method: 'POST',
    }),
  rejectMotionRequest: (commandId: string, reason = '') =>
    requestJson<MotionCommandResponse>(`/api/v1/motion/requests/${encodeURIComponent(commandId)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  cancelMotionRequest: (commandId: string, reason = '') =>
    requestJson<MotionCommandResponse>(`/api/v1/motion/requests/${encodeURIComponent(commandId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  stopMockMotion: () =>
    requestJson<MotionStopResponse>('/api/v1/motion/stop', {
      method: 'POST',
    }),
  verifyStationary: () =>
    requestJson<MotionStationaryVerifyResponse>('/api/v1/motion/verify-stationary', {
      method: 'POST',
    }),
  reconcileExecution: () =>
    requestJson<MotionReconcileResponse>('/api/v1/motion/reconcile', {
      method: 'POST',
    }),
  listActions: (driver?: 'mock' | 'fairino') => {
    const query = driver ? `?driver=${encodeURIComponent(driver)}` : '';
    return requestJson<ActionListResponse>(`/api/v1/actions${query}`);
  },
  saveAction: (name: string, steps: ActionStep[], overwrite = true) =>
    requestJson<ActionDetailResponse>('/api/v1/actions', {
      method: 'POST',
      body: JSON.stringify({ name, steps, overwrite }),
    }),
  deleteAction: (name: string) =>
    requestJson<ActionDeleteResponse>(`/api/v1/actions/${encodeURIComponent(name)}`, {
      method: 'DELETE',
    }),
  setDragTeach: (enabled: boolean) =>
    requestJson<ActionRunnerResponse>('/api/v1/actions/drag-teach', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),
  getActionRunnerStatus: () => requestJson<ActionRunnerResponse>('/api/v1/actions/runner/status'),
  runAction: (name: string, steps: ActionStep[], loopCount = 1) =>
    requestJson<ActionRunnerResponse>('/api/v1/actions/runner/run', {
      method: 'POST',
      body: JSON.stringify({ name, steps, loop_count: loopCount }),
    }),
  stopAction: () =>
    requestJson<ActionStopResponse>('/api/v1/actions/runner/stop', {
      method: 'POST',
    }),
  getAiConfig: () => requestJson<AIConfigResponse>('/api/v1/ai/config'),
  updateAiConfig: (payload: AIConfigUpdate) =>
    requestJson<AIConfigResponse>('/api/v1/ai/config', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  testAiConnection: () =>
    requestJson<AIConfigResponse>('/api/v1/ai/test-connection', { method: 'POST' }, 65000),
  aiChat: (message: string, history: Array<{ role: 'user' | 'assistant'; content: string }>) =>
    requestJson<AIChatResponse>(
      '/api/v1/ai/chat',
      {
        method: 'POST',
        body: JSON.stringify({ message, history }),
      },
      35000,
    ),
  listMcpPlans: () => requestJson<{ plans: AIProposedPlan[] }>('/api/v1/ai/plans'),
  executeAiPlan: (planId: string) =>
    requestJson<ActionRunnerResponse>('/api/v1/ai/execute-plan', {
      method: 'POST',
      body: JSON.stringify({ plan_id: planId }),
    }),
};
