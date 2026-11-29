import type { RobotStatusSnapshot, WsTelemetryMessage } from '../types/robot';

export type WsState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export interface TelemetrySocketCallbacks {
  onStateChange: (state: WsState, attempts: number) => void;
  onTelemetry: (snapshot: RobotStatusSnapshot, sequenceGap: boolean) => void;
  onHeartbeat: (sequence: number, timestampUtc: string) => void;
  onServerError: (detail: string) => void;
}

export function buildWsUrl(path = '/ws/v1/telemetry'): string {
  if (typeof window === 'undefined') {
    return `ws://127.0.0.1:8000${path}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${path}`;
}

export function isValidWsMessage(raw: unknown): raw is WsTelemetryMessage {
  if (!raw || typeof raw !== 'object') return false;
  const msg = raw as Partial<WsTelemetryMessage>;
  if (msg.schema_version !== '1.0') return false;
  if (msg.type !== 'telemetry' && msg.type !== 'heartbeat' && msg.type !== 'error') return false;
  if (typeof msg.sequence !== 'number' || !Number.isFinite(msg.sequence)) return false;
  return true;
}

export class TelemetrySocketClient {
  private ws: WebSocket | null = null;
  private closedManually = false;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private reconnectAttempts = 0;
  private lastSequence: number | null = null;
  private lastMessageAtMs = 0;
  private readonly url: string;
  private readonly callbacks: TelemetrySocketCallbacks;

  constructor(callbacks: TelemetrySocketCallbacks, url = buildWsUrl()) {
    this.callbacks = callbacks;
    this.url = url;
  }

  start(): void {
    this.closedManually = false;
    this.openSocket();
  }

  stop(): void {
    this.closedManually = true;
    this.clearTimers();
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.close(1000, 'Client shutdown');
      this.ws = null;
    }
    this.lastSequence = null;
    this.callbacks.onStateChange('disconnected', 0);
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private openSocket(): void {
    if (this.closedManually) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.callbacks.onStateChange(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting', this.reconnectAttempts);

    const socket = new WebSocket(this.url);
    this.ws = socket;

    socket.onopen = () => {
      this.reconnectAttempts = 0;
      this.lastSequence = null;
      this.lastMessageAtMs = Date.now();
      this.callbacks.onStateChange('connected', 0);
      this.startHeartbeatMonitor();
    };

    socket.onmessage = (event: MessageEvent) => {
      this.lastMessageAtMs = Date.now();
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (!isValidWsMessage(parsed)) {
        return;
      }
      if (parsed.type === 'error') {
        this.callbacks.onServerError(parsed.detail || 'WebSocket server error');
        return;
      }
      if (parsed.type === 'heartbeat') {
        this.callbacks.onHeartbeat(parsed.sequence, parsed.timestamp_utc);
        return;
      }
      if (parsed.type === 'telemetry' && parsed.data && typeof parsed.data === 'object') {
        const seq = parsed.sequence;
        let gap = false;
        if (this.lastSequence !== null) {
          // Ignore stale out-of-order frames unless sequence restarted near 0/1.
          if (seq < this.lastSequence && seq > 2) {
            return;
          }
          if (seq > this.lastSequence + 1) {
            gap = true;
          }
        }
        this.lastSequence = seq;
        this.callbacks.onTelemetry(parsed.data, gap);
      }
    };

    socket.onerror = () => {
      // Close event handles reconnect scheduling cleanly.
    };

    socket.onclose = () => {
      this.ws = null;
      if (this.heartbeatTimer !== null) {
        window.clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      if (this.closedManually) {
        this.callbacks.onStateChange('disconnected', 0);
        return;
      }
      this.scheduleReconnect();
    };
  }

  private startHeartbeatMonitor(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
    }
    this.heartbeatTimer = window.setInterval(() => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      const silentMs = Date.now() - this.lastMessageAtMs;
      if (silentMs > 35000) {
        ws.close(4000, 'Heartbeat timeout');
        return;
      }
      if (silentMs > 12000) {
        try {
          ws.send('ping');
        } catch {
          // Ignore send failure; onclose handles reconnect.
        }
      }
    }, 5000);
  }

  private scheduleReconnect(): void {
    if (this.closedManually || this.reconnectTimer !== null) return;
    this.reconnectAttempts += 1;
    const delayMs = Math.min(15000, 1000 * Math.pow(2, Math.min(4, this.reconnectAttempts - 1)));
    this.callbacks.onStateChange('reconnecting', this.reconnectAttempts);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delayMs);
  }
}
