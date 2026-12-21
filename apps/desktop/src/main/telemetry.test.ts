import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryEventInput } from '@berrydisco/contracts';
import type { ApiClient, ApiResponse } from './api-client.js';
import { NetworkError, SignedOutError } from './api-client.js';
import type { Logger } from './logger.js';
import { TelemetryQueue } from './telemetry.js';

interface RequestOptions {
  method?: string;
  body?: unknown;
  timeoutMs?: number;
}

function createFakeApi() {
  const request = vi.fn<
    (operation: string, options: RequestOptions) => Promise<ApiResponse>
  >();
  return { api: { request } as unknown as ApiClient, request };
}

function createLogger(): Logger {
  const logger: Logger = {
    level: 'silent',
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => logger,
  };
  return logger;
}

function response(overrides: Partial<ApiResponse> = {}): ApiResponse {
  return {
    status: 200,
    data: null,
    error: null,
    etag: null,
    notModified: false,
    retryAfterMs: null,
    ...overrides,
  };
}

function failed(status: number, code: string): ApiResponse {
  return response({
    status,
    error: { code, status, requestId: 'req-1', details: null },
  });
}

function event(index: number): TelemetryEventInput {
  const suffix = String(index).padStart(12, '0');
  return {
    eventId: `00000000-0000-4000-8000-${suffix}`,
    trackId: `00000000-0000-4000-9000-${suffix}`,
    startedAt: '2026-12-14T10:00:00.000Z',
    msPlayed: 1_000 + index,
    positionMs: 1_000 + index,
    completed: false,
  };
}

function sentEvents(call: [string, RequestOptions] | undefined): Array<Record<string, unknown>> {
  const body = call?.[1]?.body as { events?: Array<Record<string, unknown>> } | undefined;
  return body?.events ?? [];
}

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('TelemetryQueue', () => {
  it('flushes a batch of ten as POST recordPlaybackEvent with deviceId and desktop source', async () => {
    const { api, request } = createFakeApi();
    request.mockResolvedValue(response());
    const queue = new TelemetryQueue(api, () => 'device-1', createLogger());

    for (let index = 0; index < 9; index += 1) queue.enqueue(event(index));
    await settle();
    expect(request).not.toHaveBeenCalled();

    queue.enqueue(event(9));
    await settle();

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[0]).toBe('recordPlaybackEvent');
    expect(request.mock.calls[0]?.[1]).toEqual({
      method: 'POST',
      body: {
        events: Array.from({ length: 10 }, (_, index) => ({
          ...event(index),
          deviceId: 'device-1',
          source: 'desktop',
        })),
      },
      timeoutMs: 10_000,
    });

    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('flushes a partial batch on the 30 second timer', async () => {
    const { api, request } = createFakeApi();
    request.mockResolvedValue(response());
    const queue = new TelemetryQueue(api, () => 'device-1', createLogger());

    queue.enqueue(event(0));
    await vi.advanceTimersByTimeAsync(29_999);
    await settle();
    expect(request).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    await settle();

    expect(request).toHaveBeenCalledTimes(1);
    const events = sentEvents(request.mock.calls[0]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      ...event(0),
      deviceId: 'device-1',
      source: 'desktop',
    });
  });

  it('defers on 429 and 5xx without dropping the batch and retries later', async () => {
    const { api, request } = createFakeApi();
    request
      .mockResolvedValueOnce(failed(429, 'rate_limited'))
      .mockResolvedValueOnce(failed(503, 'service_unavailable'))
      .mockResolvedValue(response());
    const queue = new TelemetryQueue(api, () => 'device-1', createLogger());

    for (let index = 0; index < 10; index += 1) queue.enqueue(event(index));
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
    const original = sentEvents(request.mock.calls[0]);

    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(request).toHaveBeenCalledTimes(2);
    expect(sentEvents(request.mock.calls[1])).toEqual(original);

    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(request).toHaveBeenCalledTimes(3);
    expect(sentEvents(request.mock.calls[2])).toEqual(original);

    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('defers on a network error and retries later with the same events', async () => {
    const { api, request } = createFakeApi();
    request
      .mockRejectedValueOnce(new NetworkError('network_unreachable'))
      .mockResolvedValue(response());
    const queue = new TelemetryQueue(api, () => 'device-1', createLogger());

    for (let index = 0; index < 10; index += 1) queue.enqueue(event(index));
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
    const original = sentEvents(request.mock.calls[0]);

    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(request).toHaveBeenCalledTimes(2);
    expect(sentEvents(request.mock.calls[1])).toEqual(original);

    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('clears the queue on SignedOut and never retries those events', async () => {
    const { api, request } = createFakeApi();
    request.mockRejectedValueOnce(new SignedOutError());
    const queue = new TelemetryQueue(api, () => 'device-1', createLogger());

    for (let index = 0; index < 10; index += 1) queue.enqueue(event(index));
    await settle();
    expect(request).toHaveBeenCalledTimes(1);

    request.mockResolvedValue(response());
    await queue.flush();
    await settle();
    expect(request).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(30_000);
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('caps the queue at 200 and drops the oldest events first', async () => {
    const { api, request } = createFakeApi();
    request
      .mockRejectedValueOnce(new NetworkError('network_unreachable'))
      .mockResolvedValue(response());
    const queue = new TelemetryQueue(api, () => 'device-1', createLogger());

    for (let index = 0; index < 205; index += 1) queue.enqueue(event(index));
    await settle();
    expect(request).toHaveBeenCalledTimes(1);

    await queue.flush();
    await settle();

    const delivered = request.mock.calls
      .slice(1)
      .flatMap((call) => sentEvents(call))
      .map((entry) => entry.eventId);
    expect(delivered).toHaveLength(200);
    expect(delivered[0]).toBe(event(5).eventId);
    expect(delivered[delivered.length - 1]).toBe(event(204).eventId);
  });
});
