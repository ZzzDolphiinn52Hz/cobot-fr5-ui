import { create } from 'zustand';
import type { WsState } from '../services/telemetrySocket';

interface ConnectionState {
  backendReachable: boolean;
  wsState: WsState;
  reconnectAttempts: number;
  sequenceGaps: number;
  wsMessageCount: number;
  lastWsMessageAt: string | null;
  lastApiError: string | null;
  lastRequestId: string | null;
  setBackendReachable: (reachable: boolean, requestId?: string | null) => void;
  setApiError: (message: string | null, requestId?: string | null) => void;
  setWsState: (state: WsState, attempts: number) => void;
  recordWsMessage: (timestampUtc: string, gap?: boolean) => void;
}

export const useConnectionStore = create<ConnectionState>((set) => ({
  backendReachable: false,
  wsState: 'disconnected',
  reconnectAttempts: 0,
  sequenceGaps: 0,
  wsMessageCount: 0,
  lastWsMessageAt: null,
  lastApiError: null,
  lastRequestId: null,
  setBackendReachable: (reachable, requestId = null) =>
    set((s) => ({
      backendReachable: reachable,
      lastApiError: reachable ? null : s.lastApiError,
      lastRequestId: requestId ?? s.lastRequestId,
    })),
  setApiError: (message, requestId = null) =>
    set((s) => ({
      lastApiError: message,
      lastRequestId: requestId ?? s.lastRequestId,
    })),
  setWsState: (wsState, reconnectAttempts) => set({ wsState, reconnectAttempts }),
  recordWsMessage: (timestampUtc, gap = false) =>
    set((s) => ({
      wsMessageCount: s.wsMessageCount + 1,
      lastWsMessageAt: timestampUtc,
      sequenceGaps: gap ? s.sequenceGaps + 1 : s.sequenceGaps,
    })),
}));
