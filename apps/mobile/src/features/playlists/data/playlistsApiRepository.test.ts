/**
 * The playlist repository against a fake socket: the cursor loops, the write headers and the
 * one-of-all/any rule encoding the contract asks for.
 *
 * The client, token gate and repository are the real ones (the same seam
 * `browseStateMachine.test.tsx` uses), so a mistake in path, method or query is a failing test
 * rather than a mock that agreed with the mistake.
 */

import { ApiClient } from '@/api/client';
import { TokenGate } from '@/core/http/tokenGate';

import { PlaylistsApiRepository } from './playlistsApiRepository';

type Reply = { status?: number; body?: unknown };
type Call = {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body: unknown;
};

const ACCESS_TOKEN = 'access-1';

function responseOf(body: unknown, status: number): Response {
  const text = body === undefined ? '' : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => text,
    arrayBuffer: async () => new ArrayBuffer(0),
  } as unknown as Response;
}

function transport(handler: (call: Call) => Reply) {
  const calls: Call[] = [];
  const tokens = new TokenGate();
  tokens.setAccessToken(ACCESS_TOKEN);
  const api = new ApiClient({
    origin: () => 'http://localhost:8080',
    tokens,
    fetchImpl: async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      const headers: Record<string, string> = {};
      new Headers(init?.headers).forEach((value, key) => {
        headers[key] = value;
      });
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      const call: Call = { url, method: init?.method ?? 'GET', headers, body };
      calls.push(call);
      const reply = handler(call);
      return responseOf(reply.body, reply.status ?? 200);
    },
  });
  return { api, calls };
}

function playlistWire(id: string, overrides: Record<string, unknown> = {}): unknown {
  return {
    id,
    name: `Playlist ${id}`,
    description: null,
    isSmart: false,
    rules: null,
    itemCount: 0,
    durationMs: 0,
    coverTrackIds: [],
    createdAt: '2026-12-05T10:30:00Z',
    updatedAt: '2026-12-05T10:30:00Z',
    ...overrides,
  };
}

function itemWire(id: string, trackId: string, position: number, withTrack = true): unknown {
  return {
    id,
    playlistId: 'p1',
    trackId,
    position,
    addedAt: '2026-12-05T10:34:00Z',
    track: withTrack
      ? {
          id: trackId,
          title: `Track ${trackId}`,
          albumId: 'album-1',
          albumTitle: 'Selected Ambient Works 85-92',
          albumArtistId: 'artist-1',
          albumArtistName: 'Aphex Twin',
          artists: [{ id: 'artist-1', name: 'Aphex Twin' }],
          genreId: null,
          genreName: null,
          discNo: 1,
          trackNo: 1,
          year: 1992,
          durationMs: 293000,
          codec: 'flac',
          container: 'flac',
          bitrateKbps: 812,
          bitrateMode: 'lossless',
          sampleRateHz: 44100,
          channels: 2,
          fileSizeBytes: 30015488,
          metadataConfidence: 'high',
          playCount: 0,
          lastPlayedAt: null,
          addedAt: '2026-10-01T09:15:00Z',
          hasCover: true,
        }
      : null,
  };
}

describe('pagination', () => {
  it('loops /playlists until the cursor is null, one 50-item page at a time', async () => {
    const { api, calls } = transport((call) => {
      const cursor = call.url.searchParams.get('cursor');
      if (!cursor) {
        return { body: { items: [playlistWire('p1')], nextCursor: 'c2', total: 2 } };
      }
      return { body: { items: [playlistWire('p2')], nextCursor: null, total: 2 } };
    });
    const repository = new PlaylistsApiRepository(api);

    const playlists = await repository.playlists();

    expect(playlists.map((playlist) => playlist.id)).toEqual(['p1', 'p2']);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url.pathname).toBe('/api/v1/playlists');
    expect(calls[0]?.url.searchParams.get('limit')).toBe('50');
    expect(calls[0]?.url.searchParams.has('cursor')).toBe(false);
    expect(calls[1]?.url.searchParams.get('cursor')).toBe('c2');
    expect(calls[0]?.headers.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
  });

  it('loops /playlists/{id}/items until the cursor is null', async () => {
    const { api, calls } = transport((call) => {
      const cursor = call.url.searchParams.get('cursor');
      if (!cursor) {
        return { body: { items: [itemWire('i1', 't1', 0)], nextCursor: 'c2' } };
      }
      return { body: { items: [itemWire('i2', 't2', 1)], nextCursor: null } };
    });
    const repository = new PlaylistsApiRepository(api);

    const entries = await repository.entries('p1');

    expect(entries.map((entry) => entry.itemId)).toEqual(['i1', 'i2']);
    expect(entries.map((entry) => entry.position)).toEqual([0, 1]);
    expect(entries[1]?.track?.title).toBe('Track t2');
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url.pathname).toBe('/api/v1/playlists/p1/items');
    expect(calls[1]?.url.searchParams.get('cursor')).toBe('c2');
  });

  it('loops /collections until the cursor is null', async () => {
    const { api, calls } = transport((call) => {
      const cursor = call.url.searchParams.get('cursor');
      if (!cursor) {
        return {
          body: {
            items: [
              {
                id: 'c1',
                slug: 'recently-added',
                name: 'Recently added',
                description: null,
                isSmart: true,
                isBuiltIn: true,
                rules: { all: [{ field: 'addedAt', op: 'withinDays', value: 30 }] },
                trackCount: 41,
                coverTrackIds: [],
                createdAt: '2026-01-04T08:00:00Z',
                updatedAt: '2026-01-04T08:00:00Z',
              },
            ],
            nextCursor: 'c2',
          },
        };
      }
      return { body: { items: [], nextCursor: null } };
    });
    const repository = new PlaylistsApiRepository(api);

    const collections = await repository.collections();

    expect(collections).toHaveLength(1);
    expect(collections[0]?.rules?.match).toBe('all');
    expect(collections[0]?.trackCount).toBe(41);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.url.searchParams.get('cursor')).toBe('c2');
  });
});

describe('writes', () => {
  function writeTransport() {
    return transport((call) => {
      if (call.method === 'DELETE') {
        return call.url.pathname.endsWith('/items/i1') ? { status: 204 } : { status: 204 };
      }
      if (call.url.pathname.endsWith('/items')) {
        return { body: { playlistId: 'p1', itemCount: 1, items: [] } };
      }
      return { body: playlistWire('p1') };
    });
  }

  it('sends a fresh Idempotency-Key on every write', async () => {
    let counter = 0;
    const { api, calls } = writeTransport();
    const repository = new PlaylistsApiRepository(api, {
      newId: () => `key-${(counter += 1)}`,
    });

    await repository.createManual('Late night');
    await repository.createSmart('90s techno', {
      match: 'all',
      rules: [{ field: 'year', op: 'gte', value: 1990 }],
    });
    await repository.updateRules('p1', {
      match: 'any',
      rules: [{ field: 'genre', op: 'eq', value: 'techno' }],
    });
    await repository.rename('p1', 'Late night (v2)');
    await repository.addTracks('p1', ['t1']);
    await repository.removeItem('p1', 'i1');
    await repository.reorder('p1', ['i1', 'i2']);
    await repository.delete('p1');

    const keys = calls.map((call) => call.headers['idempotency-key'] ?? null);
    expect(keys).toHaveLength(8);
    expect(keys.every((key) => typeof key === 'string' && key.length > 0)).toBe(true);
    expect(new Set(keys).size).toBe(8);
  });

  it('sends one complete permutation on PATCH /playlists/{id}/items', async () => {
    const { api, calls } = writeTransport();
    const repository = new PlaylistsApiRepository(api, { newId: () => 'key-1' });

    await repository.reorder('p1', ['i2', 'i1', 'i4', 'i3']);

    expect(calls).toHaveLength(1);
    const call = calls[0];
    if (!call) throw new Error('expected one request');
    expect(call.url.pathname).toBe('/api/v1/playlists/p1/items');
    expect(call.method).toBe('PATCH');
    expect(call.body).toEqual({ itemIds: ['i2', 'i1', 'i4', 'i3'] });
    // The contract takes the whole order, not a move (`replacePlaylistItems`).
    expect(call.body).not.toHaveProperty('from');
    expect(call.body).not.toHaveProperty('to');
  });

  it('creates a smart playlist with exactly one rule group, and decodes either variant', async () => {
    const { api, calls } = transport((call) => {
      if (call.method === 'POST') {
        return {
          body: playlistWire('smart-1', {
            isSmart: true,
            rules: { any: [{ field: 'genre', op: 'eq', value: 'techno' }] },
          }),
        };
      }
      return { body: playlistWire('smart-1') };
    });
    const repository = new PlaylistsApiRepository(api, { newId: () => 'key-1' });

    const created = await repository.createSmart('90s techno', {
      match: 'all',
      rules: [{ field: 'year', op: 'gte', value: 1990 }],
    });

    const call = calls[0];
    if (!call) throw new Error('expected one request');
    expect(call.url.pathname).toBe('/api/v1/playlists');
    expect(call.method).toBe('POST');
    expect(call.body).toEqual({
      name: '90s techno',
      isSmart: true,
      rules: { all: [{ field: 'year', op: 'gte', value: 1990 }] },
    });
    expect(created.rules?.match).toBe('any');
    expect(created.isSmart).toBe(true);
  });

  it('reports a group the vocabulary cannot read as null instead of failing the list', async () => {
    const { api } = transport(() => ({
      body: { items: [playlistWire('p1', { isSmart: true, rules: { neither: [] } })], nextCursor: null, total: 1 },
    }));
    const repository = new PlaylistsApiRepository(api, { newId: () => 'key-1' });

    const playlists = await repository.playlists();

    expect(playlists[0]?.rules).toBeNull();
    expect(playlists[0]?.isSmart).toBe(true);
  });

  it('keeps a missing track as a null entry rather than inventing one', async () => {
    const { api } = transport(() => ({
      body: { items: [itemWire('i1', 'gone', 0, false)], nextCursor: null },
    }));
    const repository = new PlaylistsApiRepository(api, { newId: () => 'key-1' });

    const entries = await repository.entries('p1');

    expect(entries[0]?.track).toBeNull();
    expect(entries[0]?.trackId).toBe('gone');
  });
});
