import { ApiClient } from '@/api/client';
import { TokenGate } from '@/core/http/tokenGate';

import type { RadioSeed } from '../domain/entities';
import { ApiRecommendationsRepository } from './recommendationsApiRepository';

/**
 * The three M4 surfaces over a fake socket: the path, the query and the reason that travels with
 * every row (`docs/api/API.md` §15). The client is the real one, so a wrong path or a missing
 * `seedType` is a failing test rather than a mock that agreed with the mistake.
 */

const ACCESS_TOKEN = 'access-1';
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

function wireTrack(id: string) {
  return {
    id,
    title: `Track ${id}`,
    albumId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21',
    albumTitle: 'Album One',
    albumArtistId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31',
    albumArtistName: 'The Artist',
    artists: [{ id: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31', name: 'The Artist' }],
    genreId: null,
    genreSlug: null,
    genreName: null,
    trackNo: 1,
    discNo: 1,
    year: 1992,
    durationMs: 293_000,
    codec: 'flac',
    container: 'flac',
    bitrateKbps: 1411,
    bitrateMode: 'lossless',
    sampleRateHz: 44_100,
    channels: 2,
    fileSizeBytes: 41_280_000,
    sha256: 'a'.repeat(64),
    metadataConfidence: 'high',
    playCount: 0,
    lastPlayedAt: null,
    addedAt: '2026-11-02T21:10:00Z',
    updatedAt: '2026-11-02T21:10:00Z',
    hasCover: false,
  };
}

describe('ApiRecommendationsRepository', () => {
  it('asks radio with the seed kind and id, and keeps each row reason', async () => {
    const { api, calls } = transport(() => ({
      body: {
        items: [
          { track: wireTrack(TRACK), reason: 'similar_to' },
          { track: wireTrack('t2'), reason: 'rediscover' },
        ],
      },
    }));
    const repository = new ApiRecommendationsRepository(api);
    const seed: RadioSeed = { type: 'album', id: 'a1' };

    const rows = await repository.radio(seed);

    expect(calls[0]?.url.pathname).toBe('/api/v1/recommendations/radio');
    expect(calls[0]?.url.searchParams.get('seedType')).toBe('album');
    expect(calls[0]?.url.searchParams.get('seedId')).toBe('a1');
    expect(calls[0]?.url.searchParams.get('limit')).toBe('20');
    expect(rows.map((row) => [row.track.id, row.reason])).toEqual([
      [TRACK, 'similar_to'],
      ['t2', 'rediscover'],
    ]);
  });

  it('asks the two account-wide surfaces with no seed', async () => {
    const { api, calls } = transport(() => ({
      body: { items: [{ track: wireTrack(TRACK), reason: 'because_you_play' }] },
    }));
    const repository = new ApiRecommendationsRepository(api);

    await repository.forgotten(5);
    await repository.discovery(7);

    expect(calls.map((call) => call.url.pathname)).toEqual([
      '/api/v1/recommendations/forgotten',
      '/api/v1/recommendations/discovery',
    ]);
    expect(calls.map((call) => call.url.searchParams.get('limit'))).toEqual(['5', '7']);
    expect(calls[0]?.url.searchParams.get('seedId')).toBeNull();
  });

  it('keeps a row whose reason this build does not know, without crashing or inventing one', async () => {
    const { api } = transport(() => ({
      body: { items: [{ track: wireTrack(TRACK), reason: 'a_reason_from_the_future' }] },
    }));
    const repository = new ApiRecommendationsRepository(api);

    const rows = await repository.discovery();

    expect(rows).toHaveLength(1);
    expect(rows[0]?.track.id).toBe(TRACK);
    // Not shown downstream, and not relabelled as a motive the server never sent.
    expect(rows[0]?.reason).toBeNull();
  });
});
