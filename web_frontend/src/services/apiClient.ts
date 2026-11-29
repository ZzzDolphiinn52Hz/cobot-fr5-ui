import type { ErrorResponse } from '../types/robot';

export class ApiError extends Error {
  status: number;
  code: string;
  requestId: string | null;
  detail?: unknown;

  constructor(message: string, status: number, code = 'api_error', requestId: string | null = null, detail?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.detail = detail;
  }
}

const DEFAULT_TIMEOUT_MS = 5000;

export async function requestJson<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const response = await fetch(path, {
      ...init,
      headers,
      signal: controller.signal,
    });

    const headerReqId = response.headers.get('X-Request-ID');
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      if (!response.ok) {
        throw new ApiError(
          `HTTP ${response.status} ${response.statusText}`,
          response.status,
          `http_${response.status}`,
          headerReqId,
        );
      }
      throw new ApiError('Invalid JSON response from server', response.status, 'invalid_json', headerReqId);
    }

    if (!response.ok) {
      const errObj = payload as Partial<ErrorResponse> | null;
      const message = errObj?.error?.message || `HTTP ${response.status}`;
      const code = errObj?.error?.code || `http_${response.status}`;
      const reqId = errObj?.request_id || headerReqId;
      throw new ApiError(message, response.status, code, reqId, errObj?.error?.detail);
    }

    if (payload === null || typeof payload !== 'object') {
      throw new ApiError('Unexpected non-object API response', response.status, 'invalid_response', headerReqId);
    }
    return payload as T;
  } catch (err) {
    if (err instanceof ApiError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError(`Request timed out after ${timeoutMs} ms`, 0, 'timeout');
    }
    throw new ApiError(
      err instanceof Error ? err.message : 'Backend unavailable',
      0,
      'network_error',
    );
  } finally {
    window.clearTimeout(timer);
  }
}
