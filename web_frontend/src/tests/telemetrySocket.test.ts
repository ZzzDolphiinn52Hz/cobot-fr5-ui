import { describe, expect, it } from 'vitest';
import { isValidWsMessage } from '../services/telemetrySocket';

describe('WebSocket telemetry message validation', () => {
  it('accepts valid schema 1.0 telemetry and heartbeat frames', () => {
    expect(
      isValidWsMessage({
        schema_version: '1.0',
        type: 'telemetry',
        sequence: 12,
        timestamp_utc: '2026-11-27T06:00:00Z',
        data: {},
      })
    ).toBe(true);

    expect(
      isValidWsMessage({
        schema_version: '1.0',
        type: 'heartbeat',
        sequence: 12,
        timestamp_utc: '2026-11-27T06:00:00Z',
      })
    ).toBe(true);
  });

  it('rejects unknown schema_version or malformed frames', () => {
    expect(
      isValidWsMessage({
        schema_version: '2.0',
        type: 'telemetry',
        sequence: 1,
      })
    ).toBe(false);

    expect(isValidWsMessage({ schema_version: '1.0', type: 'unknown', sequence: 1 })).toBe(false);
    expect(isValidWsMessage(null)).toBe(false);
  });
});
