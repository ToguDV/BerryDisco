import { describe, expect, it, vi } from 'vitest';
import { SERVER_VERSION } from '@berrydisco/contracts';
import {
  ENRICHMENT_MAX_RESPONSE_BYTES,
  ENRICHMENT_MAX_REDIRECTS,
  ENRICHMENT_MIN_REQUEST_INTERVAL_MS,
  ENRICHMENT_TIMEOUT_MS,
  EnrichmentNotFoundError,
  EnrichmentUnavailableError,
  SerializedRateLimiter,
  createMusicBrainzEnricher,
  createSafeEnrichmentHttpClient,
  escapeLuceneValue,
  isAllowedEnrichmentHost,
  isPublicIpAddress,
  mapAlbumEnrichment,
  mapArtistEnrichment,
  mapTrackEnrichment,
  musicBrainzUserAgent,
  validateEnrichmentUrl,
  type EnrichmentDnsLookup,
  type OutboundHttpRequest,
  type OutboundHttpResponse,
  type OutboundTransport,
} from './enrichment.js';

const FETCHED_AT = '2026-12-14T10:15:00.000Z';

const ARTIST_LOOKUP = {
  id: 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f',
  name: 'Aphex Twin',
  'sort-name': 'Aphex Twin',
  type: 'Person',
  area: { name: 'Cornwall' },
  'life-span': { begin: '1971-08-18', end: null },
  tags: [
    { count: 9, name: 'electronic' },
    { count: 5, name: 'ambient' },
    { count: 4, name: 'ambient' },
  ],
};

const ALBUM_LOOKUP = {
  id: '3a6f2e1c-9b7d-4a5e-8c6f-0d1e2f3a4b5c',
  title: 'Selected Ambient Works 85-92',
  'artist-credit': [
    { name: 'Aphex Twin', artist: { id: 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f', name: 'Aphex Twin' } },
  ],
  'first-release-date': '1992-02-12',
  'primary-type': 'Album',
  'secondary-types': [],
  tags: [{ count: 7, name: 'ambient' }, { count: 3, name: 'electronic' }],
};

const TRACK_LOOKUP = {
  id: '5c4b3a2d-1e0f-4a6b-9c8d-7e6f5a4b3c2d',
  title: 'Xtal',
  'artist-credit': [
    { name: 'Aphex Twin', artist: { id: 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f', name: 'Aphex Twin' } },
  ],
  length: 293000,
  releases: [
    { title: 'Selected Ambient Works 85-92', date: '1992-03-01' },
    { title: 'Reissue', date: '' },
    { title: 'Original', date: '1992-02-12' },
  ],
  isrcs: ['GBBPJ9200001'],
  tags: [{ count: 6, name: 'ambient' }, { count: 4, name: 'electronic' }],
};

describe('MusicBrainz mapping', () => {
  it('maps an artist lookup to ArtistEnrichment', () => {
    expect(mapArtistEnrichment(ARTIST_LOOKUP, FETCHED_AT)).toEqual({
      source: 'musicbrainz',
      musicbrainzId: 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f',
      name: 'Aphex Twin',
      sortName: 'Aphex Twin',
      type: 'Person',
      area: 'Cornwall',
      beginDate: '1971-08-18',
      endDate: null,
      disambiguation: null,
      tags: ['ambient', 'electronic'],
      fetchedAt: FETCHED_AT,
    });
  });

  it('maps an album lookup to AlbumEnrichment', () => {
    expect(mapAlbumEnrichment(ALBUM_LOOKUP, FETCHED_AT)).toEqual({
      source: 'musicbrainz',
      musicbrainzId: '3a6f2e1c-9b7d-4a5e-8c6f-0d1e2f3a4b5c',
      title: 'Selected Ambient Works 85-92',
      artistCredit: 'Aphex Twin',
      firstReleaseDate: '1992-02-12',
      primaryType: 'Album',
      secondaryTypes: [],
      tags: ['ambient', 'electronic'],
      fetchedAt: FETCHED_AT,
    });
  });

  it('maps a track lookup to TrackEnrichment with earliest release date', () => {
    expect(mapTrackEnrichment(TRACK_LOOKUP, FETCHED_AT)).toEqual({
      source: 'musicbrainz',
      musicbrainzId: '5c4b3a2d-1e0f-4a6b-9c8d-7e6f5a4b3c2d',
      title: 'Xtal',
      artistCredit: 'Aphex Twin',
      lengthMs: 293000,
      firstReleaseDate: '1992-02-12',
      isrcs: ['GBBPJ9200001'],
      tags: ['ambient', 'electronic'],
      fetchedAt: FETCHED_AT,
    });
  });

  it('joins multiple artist credits, caps tags at 20 and tolerates missing optional fields', () => {
    const tags = Array.from({ length: 25 }, (_, index) => ({ name: `tag-${String(index).padStart(2, '0')}` }));
    const mapped = mapAlbumEnrichment(
      {
        id: '3a6f2e1c-9b7d-4a5e-8c6f-0d1e2f3a4b5c',
        title: 'Collab',
        'artist-credit': [
          { name: 'Artist One', artist: { name: 'Artist One' } },
          { artist: { name: 'Artist Two' } },
        ],
        tags,
      },
      FETCHED_AT,
    );
    expect(mapped.artistCredit).toBe('Artist One, Artist Two');
    expect(mapped.firstReleaseDate).toBeNull();
    expect(mapped.primaryType).toBeNull();
    expect(mapped.secondaryTypes).toEqual([]);
    expect(mapped.tags).toHaveLength(20);
    expect(mapped.tags[0]).toBe('tag-00');
    expect(mapped.tags[19]).toBe('tag-19');

    const artist = mapArtistEnrichment(
      { id: 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f', name: 'No Extras' },
      FETCHED_AT,
    );
    expect(artist).toMatchObject({
      sortName: null,
      type: null,
      area: null,
      beginDate: null,
      endDate: null,
      disambiguation: null,
      tags: [],
    });
  });

  it('rejects a malformed lookup payload as unavailable', () => {
    expect(() => mapArtistEnrichment({ name: 'Missing id' }, FETCHED_AT)).toThrow(
      EnrichmentUnavailableError,
    );
  });

  it('rejects non-UUID MusicBrainz ids in every mapper', () => {
    const invalid = [
      () => mapArtistEnrichment({ ...ARTIST_LOOKUP, id: 'not-a-uuid' }, FETCHED_AT),
      () => mapAlbumEnrichment({ ...ALBUM_LOOKUP, id: 'not-a-uuid' }, FETCHED_AT),
      () => mapTrackEnrichment({ ...TRACK_LOOKUP, id: 'not-a-uuid' }, FETCHED_AT),
    ];
    for (const map of invalid) {
      let caught: unknown;
      try {
        map();
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(EnrichmentUnavailableError);
      expect((caught as EnrichmentUnavailableError).reason).toBe('invalid_response');
    }
  });

  it('normalizes track lengthMs to a non-negative integer or null', () => {
    const lengthOf = (length: unknown): number | null =>
      mapTrackEnrichment({ ...TRACK_LOOKUP, length }, FETCHED_AT).lengthMs;
    expect(lengthOf(0)).toBe(0);
    expect(lengthOf(293000)).toBe(293000);
    expect(lengthOf(-1)).toBeNull();
    expect(lengthOf(293000.5)).toBeNull();
    expect(lengthOf(Number.NaN)).toBeNull();
    expect(lengthOf(Number.POSITIVE_INFINITY)).toBeNull();
    expect(lengthOf('293000')).toBeNull();
    expect(lengthOf(null)).toBeNull();
  });
});

describe('outbound address, host and URL policy', () => {
  it('classifies IPv4 addresses', () => {
    for (const address of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.32.0.1', '100.128.0.1']) {
      expect(isPublicIpAddress(address), address).toBe(true);
    }
    for (const address of [
      '0.0.0.0',
      '10.0.0.1',
      '100.64.0.1',
      '100.127.255.254',
      '127.0.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.255',
      '192.0.0.1',
      '192.0.2.1',
      '192.168.1.1',
      '198.18.0.1',
      '198.51.100.1',
      '203.0.113.1',
      '224.0.0.1',
      '240.0.0.1',
      '255.255.255.255',
      'not-an-ip',
      '010.0.0.1',
    ]) {
      expect(isPublicIpAddress(address), address).toBe(false);
    }
  });

  it('classifies IPv6 addresses including mapped and special ranges', () => {
    for (const address of ['2606:4700:4700::1111', '2001:4860:4860::8888', '2a00:1450:4001::200e']) {
      expect(isPublicIpAddress(address), address).toBe(true);
    }
    for (const address of [
      '::',
      '::1',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      'fec0::1',
      'ff02::1',
      '::ffff:127.0.0.1',
      '::ffff:10.0.0.1',
      '::ffff:192.168.1.1',
      '::ffff:8.8.8.8',
      '2001:db8::1',
      '100::1',
      '64:ff9b::7f00:1',
      '64:ff9b::808:808',
      '64:ff9b:1::1',
      '2002:7f00:1::1',
      '2001::1',
      '2001:2::1',
      '2001:10::1',
      '2001:20::1',
      '3fff::1',
      '5f00::1',
      'fe80::1%eth0',
      'not-an-ipv6',
    ]) {
      expect(isPublicIpAddress(address), address).toBe(false);
    }
  });

  it('allows only the exact case-insensitive MusicBrainz hosts', () => {
    expect(isAllowedEnrichmentHost('musicbrainz.org')).toBe(true);
    expect(isAllowedEnrichmentHost('MusicBrainz.ORG')).toBe(true);
    expect(isAllowedEnrichmentHost('coverartarchive.org')).toBe(true);
    expect(isAllowedEnrichmentHost('sub.musicbrainz.org')).toBe(false);
    expect(isAllowedEnrichmentHost('musicbrainz.org.evil.test')).toBe(false);
    expect(isAllowedEnrichmentHost('evil-musicbrainz.org')).toBe(false);
    expect(isAllowedEnrichmentHost('musicbrainz.org.')).toBe(false);
  });

  it('accepts only https allow-listed URLs without credentials', () => {
    expect(validateEnrichmentUrl('https://musicbrainz.org/ws/2/artist').hostname).toBe(
      'musicbrainz.org',
    );
    expect(() => validateEnrichmentUrl('http://musicbrainz.org/ws/2/artist')).toThrow(
      /MusicBrainz/,
    );
    expect(() => validateEnrichmentUrl('https://user:pass@musicbrainz.org/ws/2/artist')).toThrow(
      EnrichmentUnavailableError,
    );
    expect(() => validateEnrichmentUrl('https://evil.test/ws/2/artist')).toThrow(
      EnrichmentUnavailableError,
    );
    expect(() => validateEnrichmentUrl('https://musicbrainz.org:8443/')).toThrow(
      EnrichmentUnavailableError,
    );
    expect(() => validateEnrichmentUrl('not a url')).toThrow(EnrichmentUnavailableError);
  });
});

describe('outbound limits helpers', () => {
  it('publishes the required caps and timeout', () => {
    expect(ENRICHMENT_MAX_RESPONSE_BYTES).toBe(10 * 1024 * 1024);
    expect(ENRICHMENT_MAX_REDIRECTS).toBe(2);
    expect(ENRICHMENT_TIMEOUT_MS).toBe(5000);
    expect(ENRICHMENT_MIN_REQUEST_INTERVAL_MS).toBe(1000);
  });

  const publicDns: EnrichmentDnsLookup = async () => [{ address: '93.184.216.34', family: 4 }];
  const noWait = () => new SerializedRateLimiter(0);

  function response(
    statusCode: number,
    body: string,
    headers: Record<string, string> = {},
  ): { response: OutboundHttpResponse; destroyed: () => boolean } {
    let isDestroyed = false;
    const bytes = Buffer.from(body);
    return {
      destroyed: () => isDestroyed,
      response: {
        statusCode,
        headers,
        body: (async function* () {
          yield bytes;
        })(),
        destroy: () => {
          isDestroyed = true;
        },
      },
    };
  }

  it('follows at most two validated redirect hops', async () => {
    const calls: OutboundHttpRequest[] = [];
    const transport: OutboundTransport = async (request) => {
      calls.push(request);
      if (calls.length === 1) {
        return response(302, '', { location: 'https://musicbrainz.org/hop-1' }).response;
      }
      if (calls.length === 2) {
        return response(301, '', { location: '/hop-2' }).response;
      }
      return response(200, '{"ok":true}').response;
    };
    const client = createSafeEnrichmentHttpClient({
      dnsLookup: publicDns,
      transport,
      rateLimiter: noWait(),
    });
    await expect(client.fetchText('https://musicbrainz.org/start')).resolves.toBe('{"ok":true}');
    expect(calls).toHaveLength(3);
    expect(calls[2]!.url.toString()).toBe('https://musicbrainz.org/hop-2');

    const redirects: OutboundTransport = async () =>
      response(302, '', { location: 'https://musicbrainz.org/loop' }).response;
    const limited = createSafeEnrichmentHttpClient({
      dnsLookup: publicDns,
      transport: redirects,
      rateLimiter: noWait(),
    });
    await expect(limited.fetchText('https://musicbrainz.org/start')).rejects.toMatchObject({
      name: 'EnrichmentUnavailableError',
      reason: 'too_many_redirects',
    });
  });

  it('re-validates each redirect target host', async () => {
    const transport: OutboundTransport = async () =>
      response(302, '', { location: 'https://evil.test/steal' }).response;
    const client = createSafeEnrichmentHttpClient({
      dnsLookup: publicDns,
      transport,
      rateLimiter: noWait(),
    });
    await expect(client.fetchText('https://musicbrainz.org/start')).rejects.toMatchObject({
      reason: 'blocked_host',
    });
  });

  it('rejects an oversized response by content-length or streamed body', async () => {
    const declared = response(200, '', { 'content-length': String(ENRICHMENT_MAX_RESPONSE_BYTES + 1) });
    const byLength = createSafeEnrichmentHttpClient({
      dnsLookup: publicDns,
      transport: async () => declared.response,
      rateLimiter: noWait(),
    });
    await expect(byLength.fetchText('https://musicbrainz.org/big')).rejects.toMatchObject({
      reason: 'response_too_large',
    });
    expect(declared.destroyed()).toBe(true);

    const streamed = response(200, 'x'.repeat(32));
    const byBody = createSafeEnrichmentHttpClient({
      dnsLookup: publicDns,
      transport: async () => streamed.response,
      rateLimiter: noWait(),
      maxBytes: 16,
    });
    await expect(byBody.fetchText('https://musicbrainz.org/big')).rejects.toMatchObject({
      reason: 'response_too_large',
    });
    expect(streamed.destroyed()).toBe(true);
  });

  it('times out a hanging outbound request', async () => {
    vi.useFakeTimers();
    try {
      const transport: OutboundTransport = () => new Promise<OutboundHttpResponse>(() => undefined);
      const client = createSafeEnrichmentHttpClient({
        dnsLookup: publicDns,
        transport,
        rateLimiter: noWait(),
        timeoutMs: 25,
      });
      const pending = client.fetchText('https://musicbrainz.org/slow');
      const assertion = expect(pending).rejects.toMatchObject({
        name: 'EnrichmentUnavailableError',
        reason: 'timeout',
      });
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(25);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects a non-2xx response and invalid JSON without leaking the body', async () => {
    const serverError = createSafeEnrichmentHttpClient({
      dnsLookup: publicDns,
      transport: async () => response(503, '{"error":"upstream-secret"}').response,
      rateLimiter: noWait(),
    });
    let caught: unknown;
    try {
      await serverError.fetchJson('https://musicbrainz.org/ws/2/artist');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(EnrichmentUnavailableError);
    expect((caught as EnrichmentUnavailableError).reason).toBe('http_error');
    expect((caught as Error).message).not.toContain('upstream-secret');

    const invalid = createSafeEnrichmentHttpClient({
      dnsLookup: publicDns,
      transport: async () => response(200, 'not-json').response,
      rateLimiter: noWait(),
    });
    await expect(invalid.fetchJson('https://musicbrainz.org/ws/2/artist')).rejects.toMatchObject({
      reason: 'invalid_json',
    });
  });
});

describe('Lucene escaping and rate limiter', () => {
  it('escapes Lucene special characters inside quoted values', () => {
    expect(escapeLuceneValue('Aphex Twin')).toBe('Aphex Twin');
    expect(escapeLuceneValue('AC/DC "Live" (1991)')).toBe(
      'AC\\/DC \\"Live\\" \\(1991\\)',
    );
    expect(escapeLuceneValue('a\\b && c||d')).toBe('a\\\\b \\&\\& c\\|\\|d');
  });

  it('serializes tasks and spaces starts by one second with an injected clock', async () => {
    let now = 0;
    const sleeps: number[] = [];
    const starts: string[] = [];
    const limiter = new SerializedRateLimiter(1000, {
      now: () => now,
      sleep: async (milliseconds) => {
        sleeps.push(milliseconds);
        now += milliseconds;
      },
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = limiter.schedule(async () => {
      starts.push(`a:${now}`);
      await gate;
    });
    const second = limiter.schedule(async () => {
      starts.push(`b:${now}`);
    });
    const flush = async (): Promise<void> => {
      for (let index = 0; index < 5; index += 1) await Promise.resolve();
    };
    await flush();
    expect(starts).toEqual(['a:0']);

    release();
    await Promise.all([first, second]);
    expect(starts).toEqual(['a:0', 'b:1000']);
    expect(sleeps).toEqual([1000]);

    const third = limiter.schedule(async () => {
      starts.push(`c:${now}`);
    });
    await third;
    expect(starts).toEqual(['a:0', 'b:1000', 'c:2000']);
    expect(sleeps).toEqual([1000, 1000]);
  });

  it('keeps the queue alive after a rejected task', async () => {
    let now = 0;
    const limiter = new SerializedRateLimiter(5, {
      now: () => now,
      sleep: async (milliseconds) => {
        now += milliseconds;
      },
    });
    await expect(
      limiter.schedule(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    await expect(limiter.schedule(async () => 'ok')).resolves.toBe('ok');
  });
});

describe('MusicBrainz client request construction', () => {
  it('queries the documented search and lookup endpoints with the required User-Agent', async () => {
    const calls: OutboundHttpRequest[] = [];
    const responses = new Map<string, unknown>([
      ['/ws/2/artist', { artists: [{ id: ARTIST_LOOKUP.id }] }],
      [`/ws/2/artist/${ARTIST_LOOKUP.id}`, ARTIST_LOOKUP],
      ['/ws/2/release-group', { 'release-groups': [{ id: ALBUM_LOOKUP.id }] }],
      [`/ws/2/release-group/${ALBUM_LOOKUP.id}`, ALBUM_LOOKUP],
      ['/ws/2/recording', { recordings: [{ id: TRACK_LOOKUP.id }] }],
      [`/ws/2/recording/${TRACK_LOOKUP.id}`, TRACK_LOOKUP],
    ]);
    const transport: OutboundTransport = async (request) => {
      calls.push(request);
      const payload = responses.get(request.url.pathname);
      const body = JSON.stringify(payload ?? { error: 'missing fixture' });
      return {
        statusCode: payload === undefined ? 404 : 200,
        headers: { 'content-type': 'application/json' },
        body: (async function* () {
          yield Buffer.from(body);
        })(),
        destroy: () => undefined,
      };
    };
    const enricher = createMusicBrainzEnricher({
      contact: 'ops@berrydisco.app',
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      transport,
      rateLimiter: new SerializedRateLimiter(0),
      now: () => new Date(FETCHED_AT),
    });

    const artist = await enricher.lookupArtist({ name: 'AC/DC "Live"' });
    expect(artist).toEqual(mapArtistEnrichment(ARTIST_LOOKUP, FETCHED_AT));
    const album = await enricher.lookupAlbum({ title: 'Selected Ambient Works 85-92', artist: 'Aphex Twin' });
    expect(album).toEqual(mapAlbumEnrichment(ALBUM_LOOKUP, FETCHED_AT));
    const track = await enricher.lookupTrack({ title: 'Xtal', artist: 'Aphex Twin' });
    expect(track).toEqual(mapTrackEnrichment(TRACK_LOOKUP, FETCHED_AT));

    expect(calls).toHaveLength(6);
    const userAgent = `BerryDisco/${SERVER_VERSION} (ops@berrydisco.app)`;
    expect(musicBrainzUserAgent('ops@berrydisco.app')).toBe(userAgent);
    for (const request of calls) {
      expect(request.headers['User-Agent']).toBe(userAgent);
      expect(request.url.protocol).toBe('https:');
      expect(request.address).toBe('93.184.216.34');
    }

    const artistSearch = calls[0]!.url;
    expect(artistSearch.pathname).toBe('/ws/2/artist');
    expect(artistSearch.searchParams.get('query')).toBe('artist:"AC\\/DC \\"Live\\""');
    expect(artistSearch.searchParams.get('fmt')).toBe('json');
    expect(artistSearch.searchParams.get('limit')).toBe('1');
    expect(calls[1]!.url.searchParams.get('inc')).toBe('tags url-rels');

    const albumSearch = calls[2]!.url;
    expect(albumSearch.pathname).toBe('/ws/2/release-group');
    expect(albumSearch.searchParams.get('query')).toBe(
      'releasegroup:"Selected Ambient Works 85\\-92" AND artist:"Aphex Twin"',
    );
    expect(calls[3]!.url.searchParams.get('inc')).toBe('artist-credits tags');

    const trackSearch = calls[4]!.url;
    expect(trackSearch.pathname).toBe('/ws/2/recording');
    expect(trackSearch.searchParams.get('query')).toBe(
      'recording:"Xtal" AND artist:"Aphex Twin"',
    );
    expect(calls[5]!.url.searchParams.get('inc')).toBe('artist-credits isrcs tags releases');
  });

  it('throws EnrichmentNotFoundError for an empty search result', async () => {
    const transport: OutboundTransport = async () => ({
      statusCode: 200,
      headers: {},
      body: (async function* () {
        yield Buffer.from(JSON.stringify({ artists: [] }));
      })(),
      destroy: () => undefined,
    });
    const enricher = createMusicBrainzEnricher({
      contact: 'ops@berrydisco.app',
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      transport,
      rateLimiter: new SerializedRateLimiter(0),
    });
    await expect(enricher.lookupArtist({ name: 'Nobody' })).rejects.toBeInstanceOf(
      EnrichmentNotFoundError,
    );
  });

  it('rejects a search result whose MBID is not a UUID as an invalid response', async () => {
    const transport: OutboundTransport = async () => ({
      statusCode: 200,
      headers: {},
      body: (async function* () {
        yield Buffer.from(JSON.stringify({ artists: [{ id: 'not-a-uuid' }] }));
      })(),
      destroy: () => undefined,
    });
    const enricher = createMusicBrainzEnricher({
      contact: 'ops@berrydisco.app',
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      transport,
      rateLimiter: new SerializedRateLimiter(0),
    });
    await expect(enricher.lookupArtist({ name: 'Aphex Twin' })).rejects.toMatchObject({
      name: 'EnrichmentUnavailableError',
      reason: 'invalid_response',
    });
  });
});
