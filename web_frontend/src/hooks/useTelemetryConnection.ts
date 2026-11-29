import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../services/apiClient';
import { robotApi } from '../services/robotApi';
import { TelemetrySocketClient } from '../services/telemetrySocket';
import { useConnectionStore } from '../stores/connectionStore';
import { useRobotStore } from '../stores/robotStore';
import type { PerformanceResponse } from '../types/robot';

export interface TelemetryConnectionControls {
  connectRobot: () => Promise<void>;
  disconnectRobot: () => Promise<void>;
  refreshStatus: () => Promise<void>;
  actionBusy: boolean;
  actionError: string | null;
  performance: PerformanceResponse | null;
}

export function useTelemetryConnection(): TelemetryConnectionControls {
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [performance, setPerformance] = useState<PerformanceResponse | null>(null);
  const actionInFlightRef = useRef(false);

  const loadBootstrap = useCallback(async () => {
    const connStore = useConnectionStore.getState();
    const robotStore = useRobotStore.getState();
    try {
      const [sysInfo, desc, status] = await Promise.all([
        robotApi.getSystemInfo(),
        robotApi.getDescription(),
        robotApi.getStatus(),
      ]);
      robotStore.setSystemInfo(sysInfo);
      robotStore.setDescription(desc);
      robotStore.applyTelemetry(status);
      connStore.setBackendReachable(true, status.request_id ?? sysInfo.request_id);
      setActionError(null);
    } catch (err) {
      const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : 'Backend unreachable';
      connStore.setBackendReachable(false, err instanceof ApiError ? err.requestId : null);
      connStore.setApiError(msg, err instanceof ApiError ? err.requestId : null);
    }
  }, []);

  const pollHealthAndPerf = useCallback(async () => {
    const connStore = useConnectionStore.getState();
    try {
      const [health, perf] = await Promise.all([robotApi.getHealth(), robotApi.getPerformance()]);
      connStore.setBackendReachable(true, health.request_id);
      setPerformance(perf);
    } catch (err) {
      const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : 'Backend health check failed';
      connStore.setBackendReachable(false, err instanceof ApiError ? err.requestId : null);
      connStore.setApiError(msg, err instanceof ApiError ? err.requestId : null);
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    if (actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    setActionBusy(true);
    setActionError(null);
    const connStore = useConnectionStore.getState();
    const robotStore = useRobotStore.getState();
    try {
      const [status, perf] = await Promise.all([robotApi.getStatus(), robotApi.getPerformance()]);
      robotStore.applyTelemetry(status);
      setPerformance(perf);
      connStore.setBackendReachable(true, status.request_id ?? perf.request_id);
      if (!robotStore.systemInfo || !robotStore.description) {
        const [sysInfo, desc] = await Promise.all([robotApi.getSystemInfo(), robotApi.getDescription()]);
        robotStore.setSystemInfo(sysInfo);
        robotStore.setDescription(desc);
      }
      robotStore.addAppEvent('Manual status refresh completed.', 'WEB');
    } catch (err) {
      const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : 'Refresh failed';
      setActionError(msg);
      connStore.setApiError(msg, err instanceof ApiError ? err.requestId : null);
      robotStore.addAppEvent(`Refresh failed: ${msg}`, 'WEB');
    } finally {
      actionInFlightRef.current = false;
      setActionBusy(false);
    }
  }, []);

  const connectRobot = useCallback(async () => {
    if (actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    setActionBusy(true);
    setActionError(null);
    const connStore = useConnectionStore.getState();
    const robotStore = useRobotStore.getState();
    try {
      const res = await robotApi.connect();
      const status = await robotApi.getStatus();
      robotStore.applyTelemetry(status);
      connStore.setBackendReachable(true, res.request_id);
      robotStore.addAppEvent(res.message || 'Connected to robot driver.', 'WEB');
    } catch (err) {
      const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : 'Connect failed';
      setActionError(msg);
      connStore.setApiError(msg, err instanceof ApiError ? err.requestId : null);
      robotStore.addAppEvent(`Connect failed: ${msg}`, 'WEB');
    } finally {
      actionInFlightRef.current = false;
      setActionBusy(false);
    }
  }, []);

  const disconnectRobot = useCallback(async () => {
    if (actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    setActionBusy(true);
    setActionError(null);
    const connStore = useConnectionStore.getState();
    const robotStore = useRobotStore.getState();
    try {
      const res = await robotApi.disconnect();
      const status = await robotApi.getStatus();
      robotStore.applyTelemetry(status);
      connStore.setBackendReachable(true, res.request_id);
      robotStore.addAppEvent(res.message || 'Disconnected from robot driver.', 'WEB');
    } catch (err) {
      const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : 'Disconnect failed';
      setActionError(msg);
      connStore.setApiError(msg, err instanceof ApiError ? err.requestId : null);
      robotStore.addAppEvent(`Disconnect failed: ${msg}`, 'WEB');
    } finally {
      actionInFlightRef.current = false;
      setActionBusy(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const connStore = useConnectionStore.getState();
    const robotStore = useRobotStore.getState();

    void loadBootstrap();
    void pollHealthAndPerf();

    const socket = new TelemetrySocketClient({
      onStateChange: (wsState, attempts) => {
        if (!active) return;
        connStore.setWsState(wsState, attempts);
        if (wsState === 'connected') {
          connStore.setBackendReachable(true);
        }
      },
      onTelemetry: (snapshot, sequenceGap) => {
        if (!active) return;
        robotStore.applyTelemetry(snapshot);
        connStore.recordWsMessage(snapshot.host_received_at_utc ?? new Date().toISOString(), sequenceGap);
        connStore.setBackendReachable(true);
        if (!robotStore.systemInfo || !robotStore.description) {
          void loadBootstrap();
        }
      },
      onHeartbeat: (_sequence, timestampUtc) => {
        if (!active) return;
        connStore.recordWsMessage(timestampUtc, false);
        connStore.setBackendReachable(true);
      },
      onServerError: (detail) => {
        if (!active) return;
        connStore.setApiError(detail);
        robotStore.addAppEvent(`Telemetry WS error: ${detail}`, 'CTRL');
      },
    });

    socket.start();
    const healthInterval = window.setInterval(() => {
      if (active) {
        void pollHealthAndPerf();
      }
    }, 3000);

    return () => {
      active = false;
      window.clearInterval(healthInterval);
      socket.stop();
    };
  }, [loadBootstrap, pollHealthAndPerf]);

  return {
    connectRobot,
    disconnectRobot,
    refreshStatus,
    actionBusy,
    actionError,
    performance,
  };
}
