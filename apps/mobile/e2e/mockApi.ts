import type { Page, Route } from '@playwright/test';

/**
 * A deterministic BerryDisco server, intercepted at the network layer.
 *
 * Why not a fake repository: the screenshot harness must exercise the real client — the API
 * client, its bearer header, the mappers, the query cache — and only replace the bytes that
 * come back. Mocking below the client would hide exactly the integration bugs the design gate
 * is supposed to catch.
 *
 * The data is the mockup's data (`design/mockup.html` §3): the same titles, artists, counts and
 * server name, so a screenshot can be compared with the reference frame instead of "looks
 * plausible".
 */

const ORIGIN = 'http://127.0.0.1:4173';
export const DEMO_ORIGIN = ORIGIN;

const uuid = (n: number) => `0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e${String(n).padStart(4, '0')}`;

type WireTrack = Record<string, unknown>;

function track(
  index: number,
  title: string,
  artist: { id: string; name: string },
  album: { id: string; title: string; artistId: string; artistName: string; year: number },
  durationMs: number,
  options: { trackNo: number; genre?: { id: string; name: string } | null; lossless?: boolean; confidence?: string } = { trackNo: index + 1 },
): WireTrack {
  return {
    id: uuid(100 + index),
    title,
    albumId: album.id,
    albumTitle: album.title,
    albumArtistId: album.artistId,
    albumArtistName: album.artistName,
    artists: [artist],
    genreId: options.genre?.id ?? null,
    genreSlug: options.genre ? options.genre.name.toLowerCase().replace(/[^a-z]+/g, '-') : null,
    genreName: options.genre?.name ?? null,
    trackNo: options.trackNo,
    discNo: 1,
    year: album.year,
    durationMs,
    codec: options.lossless === false ? 'mp3' : 'flac',
    container: options.lossless === false ? 'mp3' : 'flac',
    bitrateKbps: options.lossless === false ? 320 : 1411,
    bitrateMode: options.lossless === false ? 'lossy' : 'lossless',
    sampleRateHz: 44100,
    channels: 2,
    fileSizeBytes: 41_280_000,
    sha256: 'a'.repeat(64),
    metadataConfidence: options.confidence ?? 'high',
    playCount: 7,
    lastPlayedAt: '2026-12-04T21:12:00Z',
    addedAt: '2026-11-02T21:10:00Z',
    updatedAt: '2026-12-04T21:12:00Z',
    hasCover: false,
  };
}

const halcyon = { id: uuid(1), name: 'Halcyon Drift' };
const sable = { id: uuid(2), name: 'Sable Meridian' };
const kessler = { id: uuid(3), name: 'Kessler Ghost' };
const mira = { id: uuid(4), name: 'Mira Lehn' };
const atlas = { id: uuid(5), name: 'Atlas Moth' };
const nao = { id: uuid(6), name: 'Nao Ferreira' };
const vellum = { id: uuid(7), name: 'Vellum Choir' };

const albumNightshift = { id: uuid(11), title: 'Nightshift Assembly', artistId: halcyon.id, artistName: halcyon.name, year: 2024 };
const albumConcrete = { id: uuid(12), title: 'Concrete Bloom', artistId: halcyon.id, artistName: halcyon.name, year: 2024 };
const albumVermilion = { id: uuid(13), title: 'Vermilion Hours', artistId: sable.id, artistName: sable.name, year: 2023 };
const albumLowOrbit = { id: uuid(14), title: 'Low Orbit Prayer', artistId: kessler.id, artistName: kessler.name, year: 2022 };
const albumTape = { id: uuid(15), title: 'Tape Weather', artistId: mira.id, artistName: mira.name, year: 2025 };
const albumAtlantic = { id: uuid(16), title: 'Atlantic Bowling Club', artistId: atlas.id, artistName: atlas.name, year: 2021 };
const albumBlueHour = { id: uuid(17), title: 'Blue Hour Interchange', artistId: nao.id, artistName: nao.name, year: 2024 };
const albumUntitled = { id: uuid(18), title: 'Untitled (Nagoya)', artistId: vellum.id, artistName: vellum.name, year: 2020 };

const ambient = { id: uuid(21), name: 'Ambient' };
const techno = { id: uuid(22), name: 'Techno' };

export const tracks: WireTrack[] = [
  track(0, 'Nightshift Assembly', halcyon, albumNightshift, 372_000, { trackNo: 1, genre: ambient }),
  track(1, 'Concrete Bloom', halcyon, albumConcrete, 341_000, { trackNo: 2, genre: techno }),
  track(2, 'Vermilion Hours', sable, albumVermilion, 424_000, { trackNo: 3, genre: ambient }),
  track(3, 'Low Orbit Prayer', kessler, albumLowOrbit, 222_000, { trackNo: 4, genre: techno }),
  track(4, 'Tape Weather', mira, albumTape, 506_000, { trackNo: 5, genre: ambient }),
  track(5, 'Atlantic Bowling Club', atlas, albumAtlantic, 312_000, { trackNo: 6, genre: techno }),
  track(6, 'Blue Hour Interchange', nao, albumBlueHour, 258_000, { trackNo: 7, genre: ambient, lossless: false }),
  track(7, 'Untitled (Nagoya)', vellum, albumUntitled, 187_000, { trackNo: 8, genre: null, confidence: 'low' }),
];

const albumSpecs = [
  albumNightshift,
  albumConcrete,
  albumVermilion,
  albumLowOrbit,
  albumTape,
  albumAtlantic,
  albumBlueHour,
  albumUntitled,
];

const albums = albumSpecs.map((album, index) => ({
  id: album.id,
  title: album.title,
  albumArtistId: album.artistId,
  albumArtistName: album.artistName,
  year: album.year,
  trackCount: 8,
  durationMs: 2_651_000,
  addedAt: '2026-11-02T21:10:00Z',
  hasCover: false,
  ...(index === 0 ? {} : {}),
}));

const artists = [halcyon, sable, kessler, mira, atlas, nao, vellum].map((artist, index) => ({
  id: artist.id,
  name: artist.name,
  sortName: artist.name,
  albumCount: index < 2 ? 2 : 1,
  trackCount: index < 2 ? 2 : 1,
}));

const genres = [
  { id: ambient.id, slug: 'ambient', name: ambient.name, trackCount: 4 },
  { id: techno.id, slug: 'techno', name: techno.name, trackCount: 4 },
];

const playlists = [
  {
    id: uuid(31),
    name: 'Late night',
    description: 'Slow, quiet, after midnight.',
    isSmart: false,
    rules: null,
    itemCount: 4,
    durationMs: 1_478_000,
    coverTrackIds: [],
    createdAt: '2026-11-02T21:10:00Z',
    updatedAt: '2026-11-20T23:04:00Z',
  },
  {
    id: uuid(32),
    name: 'Lossless and long',
    description: null,
    isSmart: true,
    rules: {
      all: [
        { field: 'bitrateMode', op: 'eq', value: 'lossless' },
        { field: 'durationMs', op: 'gt', value: 300000 },
      ],
    },
    itemCount: 42,
    durationMs: 11_284_000,
    coverTrackIds: [],
    createdAt: '2026-11-03T21:10:00Z',
    updatedAt: '2026-11-21T23:04:00Z',
  },
];

const collections = [
  {
    id: uuid(41),
    slug: 'needs-review',
    name: 'Needs review',
    trackCount: 2,
    isBuiltIn: true,
    rules: { any: [{ field: 'metadataConfidence', op: 'eq', value: 'low' }] },
  },
];

const playlistItems = tracks.slice(0, 4).map((entry, index) => ({
  id: uuid(50 + index),
  playlistId: uuid(31),
  trackId: entry.id,
  position: index,
  addedAt: '2026-11-02T21:10:00Z',
  track: entry,
}));

const user = {
  id: uuid(90),
  email: 'owner@pi5.lan',
  displayName: 'Owner',
  createdAt: '2026-01-04T08:00:00Z',
  lastLoginAt: '2026-12-05T10:14:52Z',
};

const serverInfo = {
  name: 'pi5.lan',
  version: '0.1.4',
  apiVersion: '1',
  // The capability strings the real server advertises (`API.md` §9), so the M3 gates open in the
  // design gate and a screen that needs one renders its real state, not its placeholder.
  capabilities: [
    'upload.chunked',
    'upload.resume',
    'upload.dedupe',
    'stream.range',
    'stream.etag',
    'media.cover',
    'library.patch',
    'library.delete',
    'playlists.reorder',
    'collections.smart',
    'tracks.filter.metadataConfidence',
    'playback.events',
    'search',
    'stats.detail',
    'recommendations',
  ],
  limits: {
    allowedCodecs: ['flac', 'mp3', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'aiff'],
    maxUploadBytes: 536_870_912,
  },
  stats: { tracks: 9214, albums: 612, artists: 388, genres: 24 },
};

export type MockOptions = {
  /** Simulates an empty library: every list answers with no items. */
  empty?: boolean;
  /** Simulates an unreachable server: every list answers 503 with a contract error. */
  failing?: boolean;
  /** Delays list responses, so a loading state can be screenshotted. */
  delayMs?: number;
  /** Overrides the advertised capability strings: an older server advertises fewer. */
  capabilities?: string[];
};

function error(code: string, message: string, details: Record<string, unknown> = {}) {
  return { error: { code, message, requestId: 'req_demo', details } };
}

function page<T>(items: T[], options: MockOptions): { items: T[]; nextCursor: null | string; total?: number } {
  if (options.empty) return { items: [], nextCursor: null, total: 0 };
  return { items, nextCursor: null, total: items.length };
}

/**
 * Installs the routes. Everything under `/api/v1` is answered; anything else falls through so a
 * missing bundle file fails loudly instead of rendering a blank page.
 */
export async function installMockApi(pageUnderTest: Page, options: MockOptions = {}): Promise<void> {
  await pageUnderTest.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const method = request.method();

    const json = async (status: number, body: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (options.delayMs && (method === 'GET' || method === 'HEAD')) {
      await new Promise((resolve) => setTimeout(resolve, options.delayMs));
    }

    // --- auth ---------------------------------------------------------------
    if (path === '/health') return json(200, { status: 'ok', version: '0.1.4', uptimeSec: 86412, time: '2026-12-05T10:15:00Z' });
    if (path === '/auth/refresh' && method === 'POST') {
      return json(200, {
        accessToken: 'access-demo',
        tokenType: 'Bearer',
        expiresIn: 900,
        refreshToken: 'refresh-demo-2',
        refreshExpiresIn: 2_592_000,
        user,
      });
    }
    if (path === '/auth/me') return json(200, user);
    if (path === '/auth/logout') return route.fulfill({ status: 204, body: '' });

    // --- server -------------------------------------------------------------
    if (path === '/server/info') {
      return json(200, {
        ...serverInfo,
        ...(options.capabilities ? { capabilities: options.capabilities } : {}),
      });
    }
    if (path === '/search' && method === 'GET') {
      const needle = (url.searchParams.get('q') ?? '').toLowerCase();
      const hit = (text: string) => text.toLowerCase().includes(needle);
      return json(200, {
        query: needle,
        nextCursors: { tracks: null, albums: null, artists: null },
        tracks: options.empty
          ? []
          : tracks.filter((row) => hit(`${String(row.title)} ${String(row.albumTitle)}`)),
        albums: options.empty
          ? []
          : albums.filter((row) => hit(`${row.title} ${row.albumArtistName}`)),
        artists: options.empty ? [] : artists.filter((row) => hit(row.name)),
      });
    }
    if (path === '/server/stats/tracks' && method === 'GET') {
      const rows = options.empty
        ? []
        : tracks.slice(0, 5).map((row, index) => ({
            trackId: row.id,
            title: row.title,
            albumId: row.albumId,
            albumTitle: row.albumTitle,
            albumArtistId: row.albumArtistId,
            albumArtistName: row.albumArtistName,
            playCount: 48 - index * 7,
            lastPlayedAt: '2026-12-04T21:12:00Z',
            totalMsPlayed: Number(row.durationMs ?? 0) * (48 - index * 7),
            completedCount: 40 - index * 5,
          }));
      return json(200, { items: rows, from: null, to: null, generatedAt: '2026-12-05T10:15:00Z' });
    }
    if (path === '/server/stats/albums' && method === 'GET') {
      const rows = options.empty
        ? []
        : albums.slice(0, 4).map((row, index) => ({
            albumId: row.id,
            title: row.title,
            albumArtistId: row.albumArtistId,
            albumArtistName: row.albumArtistName,
            playCount: 96 - index * 11,
            lastPlayedAt: '2026-12-04T21:12:00Z',
            totalMsPlayed: row.durationMs * (96 - index * 11),
            completedCount: 80 - index * 9,
            playedTrackCount: row.trackCount,
          }));
      return json(200, { items: rows, from: null, to: null, generatedAt: '2026-12-05T10:15:00Z' });
    }
    if (path === '/server/stats/artists' && method === 'GET') {
      const rows = options.empty
        ? []
        : artists.slice(0, 4).map((row, index) => ({
            artistId: row.id,
            name: row.name,
            playCount: 120 - index * 13,
            lastPlayedAt: '2026-12-04T21:12:00Z',
            totalMsPlayed: 3_528_000 * (120 - index * 13),
            completedCount: 100 - index * 10,
            playedTrackCount: row.trackCount,
          }));
      return json(200, { items: rows, from: null, to: null, generatedAt: '2026-12-05T10:15:00Z' });
    }
    if (path === '/server/stats/year-in-review' && method === 'GET') {
      const monthPlays = [38, 0, 44, 41, 52, 48, 39, 43, 37, 46, 40, 35];
      const byMonth = monthPlays.map((playCount, index) => ({
        month: index + 1,
        playCount: options.empty ? 0 : playCount,
        totalMsPlayed: (options.empty ? 0 : playCount) * 240_000,
      }));
      const topTracks = options.empty
        ? []
        : tracks.slice(0, 2).map((row, index) => ({
            trackId: row.id,
            title: row.title,
            albumId: row.albumId,
            albumTitle: row.albumTitle,
            albumArtistId: row.albumArtistId,
            albumArtistName: row.albumArtistName,
            playCount: 48 - index * 7,
            lastPlayedAt: '2026-12-04T21:12:00Z',
            totalMsPlayed: Number(row.durationMs ?? 0) * (48 - index * 7),
            completedCount: 40 - index * 5,
          }));
      const playCount = byMonth.reduce((total, month) => total + month.playCount, 0);
      return json(200, {
        year: 2026,
        from: '2026-01-01T00:00:00Z',
        to: '2027-01-01T00:00:00Z',
        playCount,
        totalMsPlayed: byMonth.reduce((total, month) => total + month.totalMsPlayed, 0),
        completedCount: options.empty ? 0 : 401,
        uniqueTrackCount: options.empty ? 0 : 214,
        uniqueAlbumCount: options.empty ? 0 : 58,
        uniqueArtistCount: options.empty ? 0 : 31,
        firstPlayedAt: '2026-01-03T20:14:00Z',
        lastPlayedAt: '2026-12-04T21:12:00Z',
        byMonth,
        topTracks,
        generatedAt: '2026-12-05T10:15:00Z',
      });
    }
    if (path === '/server/stats') {
      return json(200, {
        trackCount: 9214,
        albumCount: 612,
        artistCount: 388,
        genreCount: 24,
        playlistCount: 2,
        collectionCount: 1,
        playEventCount: 1204,
        addedLast7Days: 12,
        totalDurationMs: 2_651_000,
        totalFileSizeBytes: 41_280_000,
        featuresAnalyzedCount: 8000,
        featuresPendingCount: 1214,
        featuresFailedCount: 0,
        lastPlaybackAt: '2026-12-04T21:12:00Z',
        generatedAt: '2026-12-05T10:15:00Z',
      });
    }

    if (options.failing) {
      return json(503, error('service_unavailable', 'Database is not ready', {}));
    }

    // --- media --------------------------------------------------------------
    if (/^\/tracks\/[^/]+\/cover$/.test(path)) {
      return json(404, error('not_found', 'No cover art', { reason: 'no_cover' }));
    }
    if (/^\/tracks\/[^/]+\/stream$/.test(path)) {
      // Two seconds of silence, enough for the player to consider the source loaded.
      return route.fulfill({ status: 206, contentType: 'audio/mpeg', body: Buffer.alloc(0) });
    }

    // --- lists --------------------------------------------------------------
    if (path === '/tracks' && method === 'GET') {
      const albumId = url.searchParams.get('albumId');
      const artistId = url.searchParams.get('artistId');
      const genreId = url.searchParams.get('genreId');
      let items = tracks;
      if (albumId) items = tracks.filter((entry) => entry.albumId === albumId);
      else if (artistId) items = tracks.filter((entry) => (entry.artists as { id: string }[]).some((a) => a.id === artistId));
      else if (genreId) items = tracks.filter((entry) => entry.genreId === genreId);
      return json(200, page(items, options));
    }
    if (path === '/albums' && method === 'GET') {
      const artistId = url.searchParams.get('artistId');
      return json(200, page(artistId ? albums.filter((album) => album.albumArtistId === artistId) : albums, options));
    }
    if (path === '/artists' && method === 'GET') return json(200, page(artists, options));
    if (path === '/genres' && method === 'GET') return json(200, page(genres, options));
    if (path === '/playlists' && method === 'GET') return json(200, page(playlists, options));
    if (path === '/collections' && method === 'GET') return json(200, page(collections, options));
    // M4 recommendation surfaces: every row states its reason (API.md §15). The first three
    // tracks stand in for the three reasons so the screenshot shows all three labels.
    if (path === '/recommendations/forgotten') {
      return json(200, {
        items: [
          { track: tracks[1], reason: 'rediscover' },
          { track: tracks[2], reason: 'rediscover' },
        ],
      });
    }
    if (path === '/recommendations/discovery') {
      return json(200, {
        items: [
          { track: tracks[3], reason: 'because_you_play' },
          { track: tracks[4], reason: 'rediscover' },
        ],
      });
    }
    if (path === '/recommendations/radio') {
      return json(200, {
        items: [
          { track: tracks[5], reason: 'similar_to' },
          { track: tracks[6], reason: 'because_you_play' },
          { track: tracks[7], reason: 'rediscover' },
        ],
      });
    }

    // --- details ------------------------------------------------------------
    const trackMatch = /^\/tracks\/([^/]+)$/.exec(path);
    if (trackMatch) {
      const found = tracks.find((entry) => entry.id === trackMatch[1]);
      return found ? json(200, found) : json(404, error('not_found', 'No such track'));
    }
    const albumMatch = /^\/albums\/([^/]+)$/.exec(path);
    if (albumMatch) {
      const found = albums.find((entry) => entry.id === albumMatch[1]);
      return found ? json(200, found) : json(404, error('not_found', 'No such album'));
    }
    const artistMatch = /^\/artists\/([^/]+)$/.exec(path);
    if (artistMatch) {
      const found = artists.find((entry) => entry.id === artistMatch[1]);
      return found ? json(200, found) : json(404, error('not_found', 'No such artist'));
    }
    const genreMatch = /^\/genres\/([^/]+)$/.exec(path);
    if (genreMatch) {
      const found = genres.find((entry) => entry.id === genreMatch[1]);
      return found ? json(200, found) : json(404, error('not_found', 'No such genre'));
    }
    const playlistMatch = /^\/playlists\/([^/]+)$/.exec(path);
    if (playlistMatch) {
      const found = playlists.find((entry) => entry.id === playlistMatch[1]);
      return found ? json(200, found) : json(404, error('not_found', 'No such playlist'));
    }
    if (/^\/playlists\/[^/]+\/items$/.test(path) && method === 'GET') {
      return json(200, page(playlistItems, options));
    }
    const collectionMatch = /^\/collections\/([^/]+)(\/tracks)?$/.exec(path);
    if (collectionMatch && method === 'GET') {
      if (!collectionMatch[2]) {
        const found = collections.find((entry) => entry.id === collectionMatch[1]);
        return found ? json(200, found) : json(404, error('not_found', 'No such collection'));
      }
      return json(200, page(tracks.slice(7), options));
    }

    // --- writes -------------------------------------------------------------
    if (path === '/playback/events' && method === 'POST') {
      const body = request.postDataJSON() as { events?: unknown[] };
      return json(202, { accepted: body.events?.length ?? 0, duplicates: 0 });
    }
    if (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
      return json(200, {});
    }

    return json(404, error('not_found', `No mock for ${method} ${path}`));
  });
}

/**
 * Seeds the app's real storage (the web keystore is localStorage) before any app code runs.
 * `signedIn` must also mock `POST /auth/refresh` and `GET /auth/me`, which `installMockApi` does.
 */
export async function seedSession(
  pageUnderTest: Page,
  options: { origin?: boolean; refreshToken?: boolean } = {},
): Promise<void> {
  const { origin = true, refreshToken = true } = options;
  await pageUnderTest.addInitScript(
    ({ originValue, withOrigin, withToken, device }) => {
      try {
        window.localStorage.clear();
        if (withOrigin) window.localStorage.setItem('berrydisco.server_origin', originValue);
        if (withToken) window.localStorage.setItem('berrydisco.refresh_token', 'refresh-demo-1');
        window.localStorage.setItem('berrydisco.device_id', device);
      } catch {
        // A page with storage disabled is not a case this harness needs.
      }
    },
    { originValue: ORIGIN, withOrigin: origin, withToken: refreshToken, device: uuid(99) },
  );
}
