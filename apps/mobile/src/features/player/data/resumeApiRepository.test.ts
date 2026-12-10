import { ApiClient } from '@/api/client';
import { TokenGate } from '@/core/http/tokenGate';
import type { Track } from '@/features/library/domain/entities';

import { PlaybackResumeRepository } from './resumeApiRepository';

/**
 * `GET /server/playback?trackId=…` against a fake socket: the path, the query and the rule that
 * this device's own row is not an offer. The client and the token gate are the real ones, so a
 * mistake in the path or the query is a failing test rather than a mock that agrees with it.
 */

const ACCESS_TOKEN = 'access-1';
const SELF = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a05';
const TRACK = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11';

type Call = { url: URL; method: string };

function responseOf(body: unknown, status: number): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => JSON.stringify(body),
    arrayBuffer: async () => new ArrayBuffer(0),
  } as unknown as Response;
}

function transport(handler: (call: Call) => { status?: number; body: unknown }) {
  const calls: Call[] = [];
  const tokens = new TokenGate();
  tokens.setAccessToken(ACCESS_TOKEN);
  const api = new ApiClient({
    origin: () => 'http://localhost:8080',
    tokens,
    fetchImpl: async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      const call: Call = { url, method: init?.method ?? 'GET' };
      calls.push(call);
      const reply = handler(call);
      return responseOf(reply.body, reply.status ?? 200);
    },
  });
  return { api, calls };
}

function wireRow(deviceId: string, positionMs: number, overrides: Record<string, unknown> = {}) {
  return {
    deviceId,
    trackId: TRACK,
    positionMs,
    msPlayed: positionMs,
    completed: false,
    startedAt: '2026-12-05T09:58:12Z',
    receivedAt: '2026-12-05T09:58:13Z',
    source: 'desktop',
    ...overrides,
  };
}

const track = { id: TRACK } as Track;

describe('PlaybackResumeRepository', () => {
  it('asks for one track with the configured limit and returns the other device position', async () => {
    const { api, calls } = transport(() => ({
      body: {
        items: [wireRow('laptop', 60_000), wireRow(SELF, 200_000)],
        generatedAt: '2026-12-05T10:15:00Z',
      },
    }));
    const repository = new PlaybackResumeRepository(api, { selfDeviceId: async () => SELF });

    await expect(repository.resumePointFor(track)).resolves.toBe(60_000);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('GET');
    expect(calls[0]?.url.pathname).toBe('/api/v1/server/playback');
    expect(calls[0]?.url.searchParams.get('trackId')).toBe(TRACK);
    expect(calls[0]?.url.searchParams.get('limit')).toBe('10');
  });

  it('returns null when the only rows are this device and finished listens', async () => {
    const { api } = transport(() => ({
      body: {
        items: [wireRow(SELF, 200_000), wireRow('desktop', 250_000, { completed: true })],
        generatedAt: '2026-12-05T10:15:00Z',
      },
    }));
    const repository = new PlaybackResumeRepository(api, { selfDeviceId: async () => SELF });
    await expect(repository.resumePointFor(track)).resolves.toBeNull();
  });
});
