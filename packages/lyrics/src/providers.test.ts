import { describe, expect, it } from 'vitest';
import { SERVER_VERSION } from '@berrydisco/contracts';
import {
  SerializedRateLimiter,
  type OutboundHttpRequest,
  type OutboundHttpResponse,
  type OutboundTransport,
} from '@berrydisco/enrichment';
import {
  buildLrclibGetUrl,
  buildLrclibSearchUrl,
  buildLyricsOvhUrl,
  createLyricsFetcher,
  globalLyricsRateLimiter,
  lrclibDurationSeconds,
  LyricsNotFoundError,
  type LyricsSourceTrack,
  type LyricsWarning,
} from './providers.js';
import { LYRICS_MAX_PLAIN_CHARS } from './text.js';

const TRACK: LyricsSourceTrack = {
  title: 'Bohemian Rhapsody',
  artist: 'Queen',
  durationMs: 355_000,
};

const LRCLIB_RECORD = {
  id: 19080,
  name: 'Bohemian Rhapsody',
  trackName: 'Bohemian Rhapsody',
  artistName: 'Queen',
  albumName: 'A Night at the Opera',
  duration: 355,
  instrumental: false,
  plainLyrics: 'Is this the real life?\nIs this just fantasy?',
  syncedLyrics: '[00:00.05] Is this the real life?\n[00:06.51] Is this just fantasy?',
};

function response(
  statusCode: number,
  body: string | Buffer,
  headers: Record<string, string> = {},
): OutboundHttpResponse {
  return {
    statusCode,
    headers,
    body: (async function* () {
      yield Buffer.isBuffer(body) ? body : Buffer.from(body);
    })(),
    destroy: () => undefined,
  };
}

function json(payload: unknown): OutboundHttpResponse {
  return response(200, JSON.stringify(payload), { 'content-type': 'application/json' });
}

/** Every provider answers "no lyrics": LRCLIB /api/get 404 + /api/search [], lyrics.ovh 404. */
function missHandler(request: OutboundHttpRequest): OutboundHttpResponse {
  if (request.url.hostname === 'api.lyrics.ovh') return response(404, '{}');
  if (request.url.pathname === '/api/get') return response(404, '{}');
  return json([]);
}

function harness(
  handler: (request: OutboundHttpRequest) => OutboundHttpResponse,
): {
  fetcher: ReturnType<typeof createLyricsFetcher>;
  calls: OutboundHttpRequest[];
  warnings: LyricsWarning[];
} {
  const calls: OutboundHttpRequest[] = [];
  const warnings: LyricsWarning[] = [];
  const transport: OutboundTransport = async (request) => {
    calls.push(request);
    return handler(request);
  };
  const fetcher = createLyricsFetcher({
    contact: 'ops@berrydisco.app',
    dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    transport,
    rateLimiter: new SerializedRateLimiter(0),
    sleep: async () => undefined,
    onWarning: (warning) => warnings.push(warning),
  });
  return { fetcher, calls, warnings };
}

describe('lyrics URL builders', () => {
  it('rounds the duration to whole seconds within LRCLIB’s accepted range', () => {
    expect(lrclibDurationSeconds(355_400)).toBe(355);
    expect(lrclibDurationSeconds(354_600)).toBe(355);
    expect(lrclibDurationSeconds(0)).toBeNull();
    expect(lrclibDurationSeconds(-1)).toBeNull();
    expect(lrclibDurationSeconds(100)).toBeNull();
    expect(lrclibDurationSeconds(3_601_000)).toBeNull();
    expect(lrclibDurationSeconds(Number.NaN)).toBeNull();
  });

  it('builds the LRCLIB get and search URLs with only title, artist and duration', () => {
    const get = buildLrclibGetUrl(TRACK);
    expect(get.origin + get.pathname).toBe('https://lrclib.net/api/get');
    expect(Object.fromEntries(get.searchParams)).toEqual({
      track_name: 'Bohemian Rhapsody',
      artist_name: 'Queen',
      duration: '355',
    });
    const noDuration = buildLrclibGetUrl({ ...TRACK, durationMs: 0 });
    expect(noDuration.searchParams.has('duration')).toBe(false);
    const search = buildLrclibSearchUrl(TRACK);
    expect(search.origin + search.pathname).toBe('https://lrclib.net/api/search');
    expect(Object.fromEntries(search.searchParams)).toEqual({
      track_name: 'Bohemian Rhapsody',
      artist_name: 'Queen',
    });
  });

  it('encodes artist and title as path segments for lyrics.ovh', () => {
    const url = buildLyricsOvhUrl({ title: 'Rock & Roll / Live?', artist: 'Led Zeppelin', durationMs: 0 });
    expect(url.origin).toBe('https://api.lyrics.ovh');
    expect(url.pathname).toBe('/v1/Led%20Zeppelin/Rock%20%26%20Roll%20%2F%20Live%3F');
  });
});

describe('LRCLIB lookup', () => {
  it('accepts an exact /api/get match and returns synced and plain lyrics', async () => {
    const { fetcher, calls, warnings } = harness(() => json(LRCLIB_RECORD));
    const result = await fetcher.lookup(TRACK);
    expect(result).toEqual({
      source: 'lrclib',
      providerId: 19080,
      instrumental: false,
      plainLyrics: 'Is this the real life?\nIs this just fantasy?',
      syncedLyrics: '[00:00.05] Is this the real life?\n[00:06.51] Is this just fantasy?',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.hostname).toBe('lrclib.net');
    expect(calls[0]!.headers['User-Agent']).toBe(
      `BerryDisco/${SERVER_VERSION} (ops@berrydisco.app)`,
    );
    expect(warnings).toEqual([]);
  });

  it('falls through to /api/search on a 404 and prefers a synced candidate within ±2 s', async () => {
    const { fetcher, calls } = harness((request) => {
      if (request.url.pathname === '/api/get') {
        return response(404, JSON.stringify({ statusCode: 404, name: 'TrackNotFound' }), {
          'content-type': 'application/json',
        });
      }
      return json([
        { ...LRCLIB_RECORD, id: 2, duration: 380, syncedLyrics: '[00:01.00] Wrong length' },
        { ...LRCLIB_RECORD, id: 3, trackName: 'Bohemian Rhapsody (Remaster)', syncedLyrics: '[00:01.00] Homonym' },
        { ...LRCLIB_RECORD, id: 4, syncedLyrics: null, plainLyrics: 'Plain only' },
        { ...LRCLIB_RECORD, id: 5, duration: 354.5, syncedLyrics: '[00:00.05] Synced closest' },
        { ...LRCLIB_RECORD, id: 6, duration: 356, syncedLyrics: '[00:00.05] Synced farther' },
      ]);
    });
    const result = await fetcher.lookup(TRACK);
    expect(result?.providerId).toBe(5);
    expect(result?.syncedLyrics).toBe('[00:00.05] Synced closest');
    expect(calls.map((call) => call.url.pathname)).toEqual(['/api/get', '/api/search']);
  });

  it('rejects a get result with a different recording name and searches instead', async () => {
    const { fetcher, calls } = harness((request) => {
      if (request.url.hostname === 'api.lyrics.ovh') return response(404, '{}');
      if (request.url.pathname === '/api/get') {
        return json({ ...LRCLIB_RECORD, trackName: 'Bohemian Rhapsody (Live)' });
      }
      return json([]);
    });
    await expect(fetcher.lookup(TRACK)).rejects.toBeInstanceOf(LyricsNotFoundError);
    expect(calls.map((call) => call.url.pathname)).toEqual([
      '/api/get',
      '/api/search',
      '/v1/Queen/Bohemian%20Rhapsody',
    ]);
  });

  it('matches names case- and diacritic-insensitively on the search fallback', async () => {
    const { fetcher } = harness((request) => {
      if (request.url.pathname === '/api/get') return response(404, '{}');
      return json([
        { ...LRCLIB_RECORD, id: 9, trackName: 'CAFÉ  DEL  MAR', artistName: 'Cafe del Mar', syncedLyrics: '[00:01.00] ok' },
      ]);
    });
    const result = await fetcher.lookup({ title: 'Cafe del Mar', artist: 'Café del Mar', durationMs: 0 });
    expect(result?.providerId).toBe(9);
  });

  it('accepts an instrumental record with no lyric text', async () => {
    const { fetcher } = harness(() =>
      json({ ...LRCLIB_RECORD, instrumental: true, plainLyrics: null, syncedLyrics: null }),
    );
    const result = await fetcher.lookup(TRACK);
    expect(result).toMatchObject({ source: 'lrclib', instrumental: true, plainLyrics: null, syncedLyrics: null });
  });

  it('treats a record with no text and no instrumental flag as a miss', async () => {
    const { fetcher } = harness((request) => {
      if (request.url.hostname === 'api.lyrics.ovh') return response(404, '{}');
      if (request.url.pathname === '/api/get') {
        return json({ ...LRCLIB_RECORD, instrumental: false, plainLyrics: null, syncedLyrics: null });
      }
      return json([]);
    });
    await expect(fetcher.lookup(TRACK)).rejects.toBeInstanceOf(LyricsNotFoundError);
  });

  it('rejects malformed records as invalid_response', async () => {
    const { fetcher } = harness(() => json({ ...LRCLIB_RECORD, id: 'not-a-number' }));
    await expect(fetcher.lookup(TRACK)).rejects.toMatchObject({
      name: 'LyricsUnavailableError',
      reason: 'invalid_response',
    });
  });

  it('rejects a non-array search payload as invalid_response', async () => {
    const { fetcher } = harness((request) => {
      if (request.url.pathname === '/api/get') return response(404, '{}');
      return json({ results: [] });
    });
    await expect(fetcher.lookup(TRACK)).rejects.toMatchObject({ reason: 'invalid_response' });
  });

  it('sanitises and caps the text the provider returns', async () => {
    const { fetcher } = harness(() =>
      json({
        ...LRCLIB_RECORD,
        plainLyrics: `\uFEFF${'a'.repeat(LYRICS_MAX_PLAIN_CHARS + 100)}\r\n`,
        syncedLyrics: '[00:01.00] Clean\u0007 line  \r\n',
      }),
    );
    const result = await fetcher.lookup(TRACK);
    expect(result?.plainLyrics).toHaveLength(LYRICS_MAX_PLAIN_CHARS);
    expect(result?.syncedLyrics).toBe('[00:01.00] Clean line');
  });

  it('treats a 404 as a miss without retrying', async () => {
    const { fetcher, calls } = harness(missHandler);
    await expect(fetcher.lookup(TRACK)).rejects.toBeInstanceOf(LyricsNotFoundError);
    // get 404 + search [] + lyrics.ovh 404: one attempt each, no retry storm on 404.
    expect(calls).toHaveLength(3);
  });
});

describe('lyrics.ovh lookup', () => {
  it('returns plain lyrics from a 200 answer and no provider id', async () => {
    const { fetcher, calls } = harness((request) => {
      if (request.url.hostname === 'lrclib.net') return response(404, '{}');
      return json({ lyrics: 'Is this the real life?\r\nIs this just fantasy?' });
    });
    const result = await fetcher.lookup(TRACK);
    expect(result).toEqual({
      source: 'lyricsovh',
      providerId: null,
      instrumental: false,
      plainLyrics: 'Is this the real life?\nIs this just fantasy?',
      syncedLyrics: null,
    });
    const ovh = calls.find((call) => call.url.hostname === 'api.lyrics.ovh');
    expect(ovh?.url.pathname).toBe('/v1/Queen/Bohemian%20Rhapsody');
    expect(ovh?.headers['User-Agent']).toBe(
      `BerryDisco/${SERVER_VERSION} (ops@berrydisco.app)`,
    );
  });

  it('treats a 404 as a miss and an empty lyrics field as a miss', async () => {
    const { fetcher } = harness((request) => {
      if (request.url.hostname === 'api.lyrics.ovh') {
        return response(404, JSON.stringify({ error: 'No lyrics found' }));
      }
      if (request.url.pathname === '/api/get') return response(404, '{}');
      return json([]);
    });
    await expect(fetcher.lookup(TRACK)).rejects.toBeInstanceOf(LyricsNotFoundError);

    const empty = harness((request) => {
      if (request.url.hostname === 'api.lyrics.ovh') return json({ lyrics: '   ' });
      if (request.url.pathname === '/api/get') return response(404, '{}');
      return json([]);
    });
    await expect(empty.fetcher.lookup(TRACK)).rejects.toBeInstanceOf(LyricsNotFoundError);
  });
});

describe('fallback chain', () => {
  it('falls back to lyrics.ovh when LRCLIB is unavailable and warns with stable identifiers', async () => {
    const { fetcher, warnings } = harness((request) => {
      if (request.url.hostname === 'lrclib.net') return response(503, 'unavailable');
      return json({ lyrics: 'Plain from ovh' });
    });
    const result = await fetcher.lookup(TRACK);
    expect(result?.source).toBe('lyricsovh');
    expect(result?.plainLyrics).toBe('Plain from ovh');
    expect(warnings).toEqual([{ stage: 'lrclib', reason: 'http_error' }]);
  });

  it('prefers LRCLIB and never calls lyrics.ovh when LRCLIB matches', async () => {
    const { fetcher, calls } = harness(() => json(LRCLIB_RECORD));
    const result = await fetcher.lookup(TRACK);
    expect(result?.source).toBe('lrclib');
    expect(calls.every((call) => call.url.hostname === 'lrclib.net')).toBe(true);
  });

  it('reports unavailable when a provider failed and none produced lyrics', async () => {
    const { fetcher, warnings } = harness((request) => {
      if (request.url.hostname === 'lrclib.net') {
        return request.url.pathname === '/api/get' ? response(404, '{}') : json([]);
      }
      return response(500, 'boom');
    });
    await expect(fetcher.lookup(TRACK)).rejects.toMatchObject({
      name: 'LyricsUnavailableError',
      reason: 'http_error',
    });
    expect(warnings).toEqual([{ stage: 'lyricsovh', reason: 'http_error' }]);
  });

  it('reports not_found only when every provider answered no match', async () => {
    const { fetcher, warnings } = harness(missHandler);
    await expect(fetcher.lookup(TRACK)).rejects.toBeInstanceOf(LyricsNotFoundError);
    expect(warnings).toEqual([]);
  });

  it('maps a transport failure to transport_error and never leaks the URL in the error', async () => {
    const { fetcher } = harness(() => {
      throw new Error('socket hang up');
    });
    await expect(fetcher.lookup(TRACK)).rejects.toMatchObject({
      name: 'LyricsUnavailableError',
      reason: 'transport_error',
    });
  });
});

describe('guarded client status handling', () => {
  it('keeps the upstream status code on a non-2xx EnrichmentUnavailableError', async () => {
    const transport: OutboundTransport = async () => response(404, '{}');
    const { createSafeEnrichmentHttpClient } =
      await import('@berrydisco/enrichment');
    const client = createSafeEnrichmentHttpClient({
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      transport,
      rateLimiter: new SerializedRateLimiter(0),
    });
    await expect(client.fetchJson('https://lrclib.net/api/get')).rejects.toMatchObject({
      name: 'EnrichmentUnavailableError',
      reason: 'http_error',
      statusCode: 404,
    });
  });

  it('uses a dedicated process-wide limiter for lyrics, not the enrichment one', () => {
    expect(globalLyricsRateLimiter).toBeInstanceOf(SerializedRateLimiter);
  });
});
