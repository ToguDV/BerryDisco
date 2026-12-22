import { describe, expect, it } from 'vitest';
import {
  buildDeezerAlbumDetailUrl,
  buildDeezerAlbumSearchUrl,
  buildDeezerArtistSearchUrl,
  buildDeezerTrackSearchUrl,
  deezerAlbumCoverUrl,
  deezerArtistImageUrl,
  fetchDeezerAlbumDetail,
  findDeezerAlbumMatch,
  findDeezerArtistMatch,
  findDeezerTrackMatch,
  mapDeezerAlbumEnrichment,
  mapDeezerArtistEnrichment,
  mapDeezerTrackEnrichment,
  resolveDeezerImageUrl,
} from './deezer.js';
import {
  EnrichmentNotFoundError,
  EnrichmentUnavailableError,
  SerializedRateLimiter,
  createSafeEnrichmentHttpClient,
  type OutboundHttpRequest,
  type OutboundTransport,
} from './musicbrainz.js';
import { matchNames, normalizeMatchText } from './normalize.js';

const FETCHED_AT = '2026-12-22T10:00:00.000Z';

const ARTIST = {
  id: 580,
  name: 'Aphex Twin',
  link: 'https://www.deezer.com/artist/580',
  picture_xl:
    'https://cdn-images.dzcdn.net/images/artist/22545b72e8b8eecd902824d600badcf3/1000x1000-000000-80-0-0.jpg',
  nb_album: 43,
  nb_fan: 593452,
  type: 'artist',
};

const ALBUM = {
  id: 12977824,
  title: 'Selected Ambient Works 85-92',
  link: 'https://www.deezer.com/album/12977824',
  cover_xl:
    'https://cdn-images.dzcdn.net/images/cover/61597432632bf90678b7132db0451f45/1000x1000-000000-80-0-0.jpg',
  nb_tracks: 13,
  record_type: 'album',
  artist: { id: 580, name: 'Aphex Twin' },
  type: 'album',
};

const ALBUM_DETAIL = {
  ...ALBUM,
  release_date: '1992-02-10',
  genres: { data: [{ id: 106, name: 'Electro' }, { id: 113, name: 'Dance' }] },
};

const TRACK = {
  id: 123789736,
  title: 'Xtal',
  isrc: 'BEZ350800022',
  duration: 294,
  link: 'https://www.deezer.com/track/123789736',
  artist: { id: 580, name: 'Aphex Twin' },
  album: { id: 12977824, title: 'Selected Ambient Works 85-92' },
  type: 'track',
};

describe('match normalisation (ADR-0029)', () => {
  it('folds case, diacritics and punctuation before comparison', () => {
    expect(normalizeMatchText('  Björk  ')).toBe('bjork');
    expect(normalizeMatchText('AC/DC')).toBe('ac dc');
    expect(normalizeMatchText('Simon & Garfunkel')).toBe('simon and garfunkel');
    expect(matchNames('Björk', 'BJORK')).toBe(true);
    expect(matchNames('The Cure', 'Cure')).toBe(false);
    expect(matchNames('Aphex Twin', 'Aphex Twin Tribute')).toBe(false);
    expect(matchNames('', '')).toBe(false);
  });
});

describe('Deezer request builders', () => {
  it('builds the documented public search and detail endpoints', () => {
    const artist = buildDeezerArtistSearchUrl('Aphex Twin');
    expect(artist.hostname).toBe('api.deezer.com');
    expect(artist.pathname).toBe('/search/artist');
    expect(artist.searchParams.get('q')).toBe('Aphex Twin');
    expect(artist.searchParams.get('limit')).toBe('25');

    const album = buildDeezerAlbumSearchUrl('Selected "Live"', 'AC/DC');
    expect(album.pathname).toBe('/search/album');
    expect(album.searchParams.get('q')).toBe(
      'artist:"AC/DC" album:"Selected \\"Live\\""',
    );

    const track = buildDeezerTrackSearchUrl('Xtal', 'Aphex Twin');
    expect(track.pathname).toBe('/search/track');
    expect(track.searchParams.get('q')).toBe('artist:"Aphex Twin" track:"Xtal"');

    expect(buildDeezerAlbumDetailUrl(12977824).toString()).toBe(
      'https://api.deezer.com/album/12977824',
    );
  });
});

describe('Deezer matching and mapping', () => {
  it('accepts only exact normalised artist, album and track matches', () => {
    expect(findDeezerArtistMatch({ data: [ARTIST] }, 'aphex twin').id).toBe(580);
    expect(() => findDeezerArtistMatch({ data: [ARTIST] }, 'BJÖRK')).toThrow(
      EnrichmentNotFoundError,
    );

    expect(() =>
      findDeezerArtistMatch({ data: [{ ...ARTIST, name: 'Aphex Twin Tribute' }] }, 'Aphex Twin'),
    ).toThrow(EnrichmentNotFoundError);
    expect(() => findDeezerArtistMatch({ data: [] }, 'Aphex Twin')).toThrow(
      EnrichmentNotFoundError,
    );

    expect(findDeezerAlbumMatch({ data: [ALBUM] }, 'selected ambient works 85-92', 'APHEX TWIN').id).toBe(
      12977824,
    );
    expect(() =>
      findDeezerAlbumMatch(
        { data: [{ ...ALBUM, artist: { name: 'Other Artist' } }] },
        'Selected Ambient Works 85-92',
        'Aphex Twin',
      ),
    ).toThrow(EnrichmentNotFoundError);

    expect(findDeezerTrackMatch({ data: [TRACK] }, 'xtal', 'Aphex Twin').id).toBe(123789736);
    expect(() =>
      findDeezerTrackMatch({ data: [{ ...TRACK, title: 'Xtal (Remastered)' }] }, 'Xtal', 'Aphex Twin'),
    ).toThrow(EnrichmentNotFoundError);
  });

  it('maps errors and malformed payloads as unavailable without leaking the body', () => {
    expect(() =>
      findDeezerArtistMatch({ error: { type: 'Exception', message: 'Quota exceeded' } }, 'X'),
    ).toThrow(EnrichmentUnavailableError);
    try {
      findDeezerArtistMatch({ error: { type: 'Exception', message: 'secret-upstream' } }, 'X');
    } catch (error) {
      expect(error).toBeInstanceOf(EnrichmentUnavailableError);
      expect((error as EnrichmentUnavailableError).reason).toBe('http_error');
      expect((error as Error).message).not.toContain('secret-upstream');
    }
    expect(() => findDeezerArtistMatch({ nope: true }, 'X')).toThrow(
      EnrichmentUnavailableError,
    );
  });

  it('maps an artist fallback with source, id, link, popularity and image URL', () => {
    const mapped = mapDeezerArtistEnrichment(ARTIST, FETCHED_AT);
    expect(mapped).toMatchObject({
      source: 'deezer',
      musicbrainzId: null,
      deezerId: 580,
      name: 'Aphex Twin',
      sortName: null,
      tags: [],
      description: null,
      descriptionSource: null,
      wikipediaUrl: null,
      popularity: { fans: 593452, albums: 43, source: 'deezer' },
      links: [{ type: 'deezer', url: 'https://www.deezer.com/artist/580' }],
      image: null,
      fetchedAt: FETCHED_AT,
    });
    expect(deezerArtistImageUrl(ARTIST)?.hostname).toBe('cdn-images.dzcdn.net');
    expect(deezerArtistImageUrl({ picture_xl: 'https://evil.test/x.jpg' })).toBeNull();
  });

  it('maps an album fallback with detail release date, genres and cover URL', () => {
    const mapped = mapDeezerAlbumEnrichment(ALBUM, FETCHED_AT, ALBUM_DETAIL);
    expect(mapped).toMatchObject({
      source: 'deezer',
      musicbrainzId: null,
      deezerId: 12977824,
      title: 'Selected Ambient Works 85-92',
      artistCredit: 'Aphex Twin',
      firstReleaseDate: '1992-02-10',
      primaryType: 'Album',
      secondaryTypes: [],
      tags: [],
      genres: ['Dance', 'Electro'],
      links: [{ type: 'deezer', url: 'https://www.deezer.com/album/12977824' }],
      cover: null,
      fetchedAt: FETCHED_AT,
    });
    expect(deezerAlbumCoverUrl(ALBUM)?.hostname).toBe('cdn-images.dzcdn.net');
  });

  it('maps a track fallback with duration, ISRC and no fabricated tags', () => {
    expect(mapDeezerTrackEnrichment(TRACK, FETCHED_AT)).toMatchObject({
      source: 'deezer',
      musicbrainzId: null,
      deezerId: 123789736,
      title: 'Xtal',
      artistCredit: 'Aphex Twin',
      lengthMs: 294000,
      firstReleaseDate: null,
      isrcs: ['BEZ350800022'],
      tags: [],
      genres: [],
      fetchedAt: FETCHED_AT,
    });
    expect(
      mapDeezerTrackEnrichment({ ...TRACK, duration: Number.NaN, isrc: 42 }, FETCHED_AT),
    ).toMatchObject({ lengthMs: null, isrcs: [] });
  });

  it('keeps only the exact Deezer image CDN host over https', () => {
    expect(
      resolveDeezerImageUrl('https://cdn-images.dzcdn.net/images/artist/x/1000x1000.jpg')?.hostname,
    ).toBe('cdn-images.dzcdn.net');
    for (const value of [
      'http://cdn-images.dzcdn.net/images/a.jpg',
      'https://user:pass@cdn-images.dzcdn.net/images/a.jpg',
      'https://cdn-images.dzcdn.net:8443/images/a.jpg',
      'https://cdn-images.dzcdn.net.evil.test/a.jpg',
      'https://api.deezer.com/artist/580/image',
      'https://cdn-images.dzcdn.net/',
      'not a url',
    ]) {
      expect(resolveDeezerImageUrl(value), value).toBeNull();
    }
  });

  it('validates the album detail id and error object', async () => {
    const calls: OutboundHttpRequest[] = [];
    const transport: OutboundTransport = async (request) => {
      calls.push(request);
      const body =
        request.url.pathname === '/album/580'
          ? JSON.stringify({ ...ALBUM_DETAIL, id: 580 })
          : JSON.stringify({ ...ALBUM_DETAIL, id: 999 });
      return {
        statusCode: 200,
        headers: { 'content-type': 'application/json' },
        body: (async function* () {
          yield Buffer.from(body);
        })(),
        destroy: () => undefined,
      };
    };
    const client = createSafeEnrichmentHttpClient({
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      transport,
      rateLimiter: new SerializedRateLimiter(0),
    });
    await expect(fetchDeezerAlbumDetail(client, 580)).resolves.toMatchObject({ id: 580 });
    await expect(fetchDeezerAlbumDetail(client, 581)).rejects.toMatchObject({
      name: 'EnrichmentUnavailableError',
      reason: 'invalid_response',
    });
    expect(calls.every((call) => call.url.hostname === 'api.deezer.com')).toBe(true);
  });
});
