import { describe, expect, it } from 'vitest';
import { createFallbackEnricher } from './fallback.js';
import {
  EnrichmentNotFoundError,
  EnrichmentUnavailableError,
  SerializedRateLimiter,
  type EnrichmentWarning,
  type OutboundHttpRequest,
  type OutboundHttpResponse,
  type OutboundTransport,
} from './musicbrainz.js';

const FETCHED_AT = '2026-12-22T10:15:00.000Z';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

const MB_ARTIST = {
  id: 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f',
  name: 'Aphex Twin',
  'sort-name': 'Aphex Twin',
  type: 'Person',
  area: { name: 'Cornwall' },
  'life-span': { begin: '1971-08-18', end: null },
  tags: [{ name: 'ambient' }],
  relations: [{ type: 'wikipedia', url: { resource: 'https://en.wikipedia.org/wiki/Aphex_Twin' } }],
};

const MB_ALBUM = {
  id: '3a6f2e1c-9b7d-4a5e-8c6f-0d1e2f3a4b5c',
  title: 'Selected Ambient Works 85-92',
  'artist-credit': [{ name: 'Aphex Twin', artist: { name: 'Aphex Twin' } }],
  'first-release-date': '1992-02-12',
  'primary-type': 'Album',
  'secondary-types': [],
  tags: [{ name: 'ambient' }],
};

const DEEZER_ARTIST = {
  id: 580,
  name: 'Aphex Twin',
  picture_xl:
    'https://cdn-images.dzcdn.net/images/artist/22545b72e8b8eecd902824d600badcf3/1000x1000-000000-80-0-0.jpg',
  nb_album: 43,
  nb_fan: 593452,
  type: 'artist',
};

const DEEZER_ALBUM = {
  id: 12977824,
  title: 'Selected Ambient Works 85-92',
  cover_xl:
    'https://cdn-images.dzcdn.net/images/cover/61597432632bf90678b7132db0451f45/1000x1000-000000-80-0-0.jpg',
  record_type: 'album',
  artist: { id: 580, name: 'Aphex Twin' },
  type: 'album',
};

const DEEZER_ALBUM_DETAIL = {
  ...DEEZER_ALBUM,
  id: 12977824,
  release_date: '1992-02-10',
  genres: { data: [{ name: 'Electro' }, { name: 'Dance' }] },
};

const DEEZER_TRACK = {
  id: 123789736,
  title: 'Xtal',
  isrc: 'BEZ350800022',
  duration: 294,
  artist: { id: 580, name: 'Aphex Twin' },
  album: { id: 12977824, title: 'Selected Ambient Works 85-92' },
  type: 'track',
};

const SUMMARY = {
  extract: 'Richard David James is an English electronic musician.',
  content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Aphex_Twin' } },
  thumbnail: {
    source: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Aphex_Twin.jpg/220px.jpg',
  },
};

const SUMMARY_ES = {
  extract: 'Richard David James es un músico electrónico inglés.',
  content_urls: { desktop: { page: 'https://es.wikipedia.org/wiki/Aphex_Twin' } },
  thumbnail: {
    source: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a1/Aphex_Twin.jpg/330px.jpg',
  },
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

function harness(
  handler: (request: OutboundHttpRequest) => OutboundHttpResponse,
): {
  enricher: ReturnType<typeof createFallbackEnricher>;
  calls: OutboundHttpRequest[];
  warnings: EnrichmentWarning[];
} {
  const calls: OutboundHttpRequest[] = [];
  const warnings: EnrichmentWarning[] = [];
  const transport: OutboundTransport = async (request) => {
    calls.push(request);
    return handler(request);
  };
  const enricher = createFallbackEnricher({
    contact: 'ops@berrydisco.app',
    dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    transport,
    rateLimiter: new SerializedRateLimiter(0),
    sleep: async () => undefined,
    now: () => new Date(FETCHED_AT),
    onWarning: (warning) => warnings.push(warning),
  });
  return { enricher, calls, warnings };
}

function mbArtistHandler(
  request: OutboundHttpRequest,
): OutboundHttpResponse | null {
  if (request.url.hostname !== 'musicbrainz.org') return null;
  if (request.url.pathname === '/ws/2/artist') {
    return json({ artists: [{ id: MB_ARTIST.id }] });
  }
  if (request.url.pathname === `/ws/2/artist/${MB_ARTIST.id}`) return json(MB_ARTIST);
  return null;
}

describe('fallback enrichment chain (ADR-0029)', () => {
  it('augments a MusicBrainz artist with Deezer photo, popularity and source tracking', async () => {
    const { enricher, calls, warnings } = harness((request) => {
      const mb = mbArtistHandler(request);
      if (mb) return mb;
      if (request.url.hostname === 'en.wikipedia.org' && request.url.pathname.startsWith('/api/rest_v1/')) {
        return json(SUMMARY);
      }
      if (request.url.hostname === 'api.deezer.com' && request.url.pathname === '/search/artist') {
        return json({ data: [DEEZER_ARTIST] });
      }
      if (request.url.hostname === 'cdn-images.dzcdn.net') {
        return response(200, JPEG, { 'content-type': 'image/jpeg' });
      }
      return response(404, '');
    });

    const result = await enricher.lookupArtistDetailed!({ name: 'Aphex Twin' });
    expect(result.enrichment).toMatchObject({
      source: 'musicbrainz',
      musicbrainzId: MB_ARTIST.id,
      deezerId: 580,
      description: SUMMARY.extract,
      descriptionSource: 'wikipedia',
      wikipediaUrl: 'https://en.wikipedia.org/wiki/Aphex_Twin',
      popularity: { fans: 593452, albums: 43, source: 'deezer' },
      image: {
        contentType: 'image/jpeg',
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
        source: 'deezer',
      },
    });
    expect(result.enrichment.links).toContainEqual({
      type: 'deezer',
      url: 'https://www.deezer.com/artist/580',
    });
    expect(result.image?.bytes.equals(JPEG)).toBe(true);
    expect(warnings).toEqual([]);
    expect(calls.map((call) => call.url.hostname)).toEqual([
      'musicbrainz.org',
      'musicbrainz.org',
      'en.wikipedia.org',
      'api.deezer.com',
      'cdn-images.dzcdn.net',
    ]);
  });

  it('falls back to Deezer when MusicBrainz is unavailable, with a Spanish Wikipedia biography', async () => {
    const { enricher, calls, warnings } = harness((request) => {
      if (request.url.hostname === 'musicbrainz.org') return response(503, 'busy');
      if (request.url.hostname === 'api.deezer.com') return json({ data: [DEEZER_ARTIST] });
      if (request.url.hostname === 'en.wikipedia.org' && request.url.pathname === '/w/api.php') {
        return json({ query: { search: [{ ns: 0, title: 'Apex Twin' }] } });
      }
      if (request.url.hostname === 'es.wikipedia.org' && request.url.pathname === '/w/api.php') {
        expect(request.url.searchParams.get('srsearch')).toBe('Aphex Twin');
        return json({ query: { search: [{ ns: 0, title: 'Aphex Twin' }] } });
      }
      if (request.url.hostname === 'es.wikipedia.org') return json(SUMMARY_ES);
      if (request.url.hostname === 'cdn-images.dzcdn.net') {
        return response(200, JPEG, { 'content-type': 'image/jpeg' });
      }
      return response(404, '');
    });

    const result = await enricher.lookupArtistDetailed!({ name: 'Aphex Twin' });
    expect(result.enrichment).toMatchObject({
      source: 'deezer',
      musicbrainzId: null,
      deezerId: 580,
      name: 'Aphex Twin',
      description: SUMMARY_ES.extract,
      descriptionSource: 'wikipedia',
      wikipediaUrl: 'https://es.wikipedia.org/wiki/Aphex_Twin',
      popularity: { fans: 593452, albums: 43, source: 'deezer' },
      image: {
        contentType: 'image/jpeg',
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
        source: 'deezer',
      },
    });
    expect(warnings).toEqual([]);
    expect(calls.map((call) => call.url.hostname)).toEqual([
      'musicbrainz.org',
      'musicbrainz.org',
      'musicbrainz.org',
      'musicbrainz.org',
      'api.deezer.com',
      'en.wikipedia.org',
      'es.wikipedia.org',
      'es.wikipedia.org',
      'cdn-images.dzcdn.net',
    ]);
  });

  it('rejects a Deezer homonym instead of guessing', async () => {
    const { enricher } = harness((request) => {
      if (request.url.hostname === 'musicbrainz.org') return json({ artists: [] });
      if (request.url.hostname === 'api.deezer.com') {
        return json({ data: [{ ...DEEZER_ARTIST, name: 'Aphex Twin Tribute' }] });
      }
      return response(404, '');
    });
    await expect(enricher.lookupArtist({ name: 'Aphex Twin' })).rejects.toBeInstanceOf(
      EnrichmentNotFoundError,
    );
  });

  it('reports unavailable when one provider failed and no provider matched', async () => {
    const unavailable = harness((request) => {
      if (request.url.hostname === 'musicbrainz.org') return json({ artists: [] });
      if (request.url.hostname === 'api.deezer.com') return response(503, 'busy');
      return response(404, '');
    });
    await expect(unavailable.enricher.lookupArtist({ name: 'Nobody' })).rejects.toMatchObject({
      name: 'EnrichmentUnavailableError',
      reason: 'http_error',
    });

    const mbUnavailable = harness((request) => {
      if (request.url.hostname === 'musicbrainz.org') return response(503, 'busy');
      if (request.url.hostname === 'api.deezer.com') return json({ data: [] });
      return response(404, '');
    });
    await expect(mbUnavailable.enricher.lookupArtist({ name: 'Nobody' })).rejects.toBeInstanceOf(
      EnrichmentUnavailableError,
    );
  });

  it('finds a biography by Wikipedia search when a successful MusicBrainz row has no Wikipedia relation', async () => {
    const { enricher, calls } = harness((request) => {
      if (request.url.hostname === 'musicbrainz.org' && request.url.pathname === '/ws/2/artist') {
        return json({ artists: [{ id: MB_ARTIST.id }] });
      }
      if (
        request.url.hostname === 'musicbrainz.org' &&
        request.url.pathname === `/ws/2/artist/${MB_ARTIST.id}`
      ) {
        return json({ ...MB_ARTIST, relations: [] });
      }
      if (request.url.hostname === 'api.deezer.com') return json({ data: [DEEZER_ARTIST] });
      if (request.url.hostname === 'en.wikipedia.org' && request.url.pathname === '/w/api.php') {
        return json({ query: { search: [{ ns: 0, title: 'Aphex Twin' }] } });
      }
      if (request.url.hostname === 'en.wikipedia.org') return json(SUMMARY);
      if (request.url.hostname === 'cdn-images.dzcdn.net') {
        return response(200, JPEG, { 'content-type': 'image/jpeg' });
      }
      return response(404, '');
    });
    const result = await enricher.lookupArtistDetailed!({ name: 'Aphex Twin' });
    expect(result.enrichment).toMatchObject({
      source: 'musicbrainz',
      description: SUMMARY.extract,
      descriptionSource: 'wikipedia',
      wikipediaUrl: 'https://en.wikipedia.org/wiki/Aphex_Twin',
      image: { source: 'deezer' },
    });
    expect(calls.map((call) => call.url.hostname)).toContain('en.wikipedia.org');
  });

  it('keeps a successful MusicBrainz artist when Deezer is unavailable and falls back to the Wikimedia image', async () => {
    const { enricher, warnings } = harness((request) => {
      const mb = mbArtistHandler(request);
      if (mb) return mb;
      if (request.url.hostname === 'en.wikipedia.org') return json(SUMMARY);
      if (request.url.hostname === 'api.deezer.com') return response(503, 'busy');
      if (request.url.hostname === 'upload.wikimedia.org') {
        return response(200, JPEG, { 'content-type': 'image/jpeg' });
      }
      return response(404, '');
    });
    const result = await enricher.lookupArtistDetailed!({ name: 'Aphex Twin' });
    expect(result.enrichment.source).toBe('musicbrainz');
    expect(result.enrichment.deezerId).toBeNull();
    expect(result.enrichment.popularity).toBeNull();
    expect(result.enrichment.image?.source).toBe('wikimedia');
    expect(warnings).toEqual([
      { entityType: 'artist', stage: 'deezer_artist', reason: 'http_error' },
    ]);
  });

  it('augments a MusicBrainz album with a Deezer cover and falls back to Deezer facts when MusicBrainz fails', async () => {
    const { enricher, calls } = harness((request) => {
      if (request.url.hostname === 'musicbrainz.org' && request.url.pathname === '/ws/2/release-group') {
        return json({ 'release-groups': [{ id: MB_ALBUM.id }] });
      }
      if (
        request.url.hostname === 'musicbrainz.org' &&
        request.url.pathname === `/ws/2/release-group/${MB_ALBUM.id}`
      ) {
        return json(MB_ALBUM);
      }
      if (request.url.hostname === 'api.deezer.com' && request.url.pathname === '/search/album') {
        return json({ data: [DEEZER_ALBUM] });
      }
      if (request.url.hostname === 'cdn-images.dzcdn.net') {
        return response(200, JPEG, { 'content-type': 'image/jpeg' });
      }
      return response(404, '');
    });
    const augmented = await enricher.lookupAlbumDetailed!({
      title: 'Selected Ambient Works 85-92',
      artist: 'Aphex Twin',
    });
    expect(augmented.enrichment).toMatchObject({
      source: 'musicbrainz',
      musicbrainzId: MB_ALBUM.id,
      deezerId: 12977824,
      cover: {
        contentType: 'image/jpeg',
        source: 'deezer',
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
    });
    expect(augmented.cover?.bytes.equals(JPEG)).toBe(true);
    expect(calls.map((call) => call.url.hostname)).toContain('cdn-images.dzcdn.net');

    const fallback = harness((request) => {
      if (request.url.hostname === 'musicbrainz.org') return json({ 'release-groups': [] });
      if (request.url.hostname === 'api.deezer.com' && request.url.pathname === '/search/album') {
        return json({ data: [DEEZER_ALBUM] });
      }
      if (request.url.hostname === 'api.deezer.com' && request.url.pathname === '/album/12977824') {
        return json(DEEZER_ALBUM_DETAIL);
      }
      if (request.url.hostname === 'cdn-images.dzcdn.net') {
        return response(200, JPEG, { 'content-type': 'image/jpeg' });
      }
      return response(404, '');
    });
    const deezerOnly = await fallback.enricher.lookupAlbumDetailed!({
      title: 'Selected Ambient Works 85-92',
      artist: 'Aphex Twin',
    });
    expect(deezerOnly.enrichment).toMatchObject({
      source: 'deezer',
      musicbrainzId: null,
      deezerId: 12977824,
      firstReleaseDate: '1992-02-10',
      primaryType: 'Album',
      genres: ['Dance', 'Electro'],
      cover: { contentType: 'image/jpeg', source: 'deezer' },
    });
  });

  it('falls back to Deezer for a track only when MusicBrainz finds no match', async () => {
    const { enricher, calls } = harness((request) => {
      if (request.url.hostname === 'musicbrainz.org') return json({ recordings: [] });
      if (request.url.hostname === 'api.deezer.com') return json({ data: [DEEZER_TRACK] });
      return response(404, '');
    });
    const enrichment = await enricher.lookupTrack({ title: 'Xtal', artist: 'Aphex Twin' });
    expect(enrichment).toMatchObject({
      source: 'deezer',
      musicbrainzId: null,
      deezerId: 123789736,
      title: 'Xtal',
      artistCredit: 'Aphex Twin',
      lengthMs: 294000,
      isrcs: ['BEZ350800022'],
    });
    expect(calls.map((call) => call.url.hostname)).toEqual([
      'musicbrainz.org',
      'api.deezer.com',
    ]);
  });

  it('reports stable warning identifiers only when the Wikimedia fallback fails', async () => {
    const { enricher, warnings } = harness((request) => {
      if (request.url.hostname === 'musicbrainz.org') return json({ artists: [] });
      if (request.url.hostname === 'api.deezer.com') return json({ data: [DEEZER_ARTIST] });
      if (request.url.hostname === 'en.wikipedia.org') return response(503, 'secret-upstream');
      if (request.url.hostname === 'cdn-images.dzcdn.net') {
        return response(200, JPEG, { 'content-type': 'image/jpeg' });
      }
      return response(404, '');
    });
    const result = await enricher.lookupArtistDetailed!({ name: 'Aphex Twin' });
    expect(result.enrichment.source).toBe('deezer');
    expect(result.enrichment.image?.source).toBe('deezer');
    expect(warnings).toEqual([
      { entityType: 'artist', stage: 'wikipedia_summary', reason: 'http_error' },
    ]);
    expect(JSON.stringify(warnings)).not.toContain('Aphex');
    expect(JSON.stringify(warnings)).not.toContain('secret-upstream');
  });
});
