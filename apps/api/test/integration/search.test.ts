import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '@berrydisco/db';
import { call, createHarness, login, type Harness } from '../helpers.js';

/**
 * The M3 exit criterion (ROADMAP §M3, criterion 1) is "the expected track in the top 3 for 50
 * hand-written queries over the 20k fixture". The 20k performance half is measured by
 * `scripts/load-test.ts` (TESTING §6); the correctness half is this file, on a deterministic
 * catalogue small enough to be read and asserted: 20 albums, 60 tracks, real spellings and
 * accents, and queries that exercise exact, prefix, typo and accent-folded matching.
 */
interface CatalogueEntry {
  artist: string;
  album: string;
  year: number;
  tracks: string[];
}

const CATALOGUE: CatalogueEntry[] = [
  { artist: 'Aphex Twin', album: 'Selected Ambient Works 85-92', year: 1992, tracks: ['Xtal', 'Tha', 'Pulsewidth'] },
  { artist: 'Björk', album: 'Homogenic', year: 1997, tracks: ['Hunter', 'Jóga', 'Bachelorette'] },
  { artist: 'Massive Attack', album: 'Mezzanine', year: 1998, tracks: ['Angel', 'Teardrop', 'Inertia Creeps'] },
  { artist: 'Radiohead', album: 'Kid A', year: 2000, tracks: ['Everything In Its Right Place', 'Kid A', 'Idioteque'] },
  { artist: 'Daft Punk', album: 'Discovery', year: 2001, tracks: ['One More Time', 'Aerodynamic', 'Digital Love'] },
  { artist: 'Portishead', album: 'Dummy', year: 1994, tracks: ['Mysterons', 'Sour Times', 'Glory Box'] },
  { artist: 'Boards of Canada', album: 'Music Has the Right to Children', year: 1998, tracks: ['Roygbiv', 'Aquarius', 'Olson'] },
  { artist: 'Burial', album: 'Untrue', year: 2007, tracks: ['Archangel', 'Etched Headplate', 'Near Dark'] },
  { artist: 'Nils Frahm', album: 'Spaces', year: 2013, tracks: ['Says', 'Said and Done', 'Familiar'] },
  { artist: 'Sigur Rós', album: 'Ágætis byrjun', year: 1999, tracks: ['Svefn-g-englar', 'Flugufrelsarinn', 'Olsen Olsen'] },
  { artist: 'The Cinematic Orchestra', album: 'Every Day', year: 2002, tracks: ['All That You Give', 'Burn Out', 'Evolution'] },
  { artist: 'Jon Hopkins', album: 'Immunity', year: 2013, tracks: ['We Disappear', 'Open Eye Signal', 'Breathe This Air'] },
  { artist: 'Four Tet', album: 'There Is Love in You', year: 2010, tracks: ['Angel Echoes', 'Love Cry', 'Sing'] },
  { artist: 'Caribou', album: 'Swim', year: 2010, tracks: ['Odessa', 'Sun', 'Leave House'] },
  { artist: 'Floating Points', album: 'Elaenia', year: 2015, tracks: ['Nespole', 'Silhouettes', 'Peroration Six'] },
  { artist: 'Autechre', album: 'Amber', year: 1994, tracks: ['Foil', 'Montreal', 'Nine'] },
  { artist: 'Plaid', album: 'Spokes', year: 2003, tracks: ['Even Spring', 'Cnalt', 'Marry'] },
  { artist: 'Bicep', album: 'Bicep', year: 2017, tracks: ['Aura', 'Glue', 'Opal'] },
  { artist: 'Overmono', album: 'Good Lies', year: 2023, tracks: ['So U Kno', 'Is There', 'Good Lies'] },
  { artist: 'Kelly Lee Owens', album: 'Inner Song', year: 2020, tracks: ['Arpeggi', 'On', 'Melt'] },
];

/** Acceptable winners per query: a whole album's tracks for album/artist queries, one title otherwise. */
const QUERIES: Array<{ q: string; expected: string[] }> = [
  { q: 'xtal', expected: ['Xtal'] },
  { q: 'aphex', expected: ['Xtal', 'Tha', 'Pulsewidth'] },
  { q: 'aphex twin', expected: ['Xtal', 'Tha', 'Pulsewidth'] },
  { q: 'aphex twim', expected: ['Xtal', 'Tha', 'Pulsewidth'] },
  { q: 'selected ambient works', expected: ['Xtal', 'Tha', 'Pulsewidth'] },
  { q: 'pulsewidth', expected: ['Pulsewidth'] },
  { q: 'bjork', expected: ['Hunter', 'Jóga', 'Bachelorette'] },
  { q: 'björk', expected: ['Hunter', 'Jóga', 'Bachelorette'] },
  { q: 'joga', expected: ['Jóga'] },
  { q: 'homogenic', expected: ['Hunter', 'Jóga', 'Bachelorette'] },
  { q: 'hunter', expected: ['Hunter'] },
  { q: 'bachelorette', expected: ['Bachelorette'] },
  { q: 'massive attack', expected: ['Angel', 'Teardrop', 'Inertia Creeps'] },
  { q: 'massive atack', expected: ['Angel', 'Teardrop', 'Inertia Creeps'] },
  { q: 'mezzanine', expected: ['Angel', 'Teardrop', 'Inertia Creeps'] },
  { q: 'teardrop', expected: ['Teardrop'] },
  { q: 'teardr', expected: ['Teardrop'] },
  { q: 'teardop', expected: ['Teardrop'] },
  { q: 'inertia creeps', expected: ['Inertia Creeps'] },
  { q: 'portishead', expected: ['Mysterons', 'Sour Times', 'Glory Box'] },
  { q: 'dummy', expected: ['Mysterons', 'Sour Times', 'Glory Box'] },
  { q: 'sour times', expected: ['Sour Times'] },
  { q: 'mysterons', expected: ['Mysterons'] },
  { q: 'glory box', expected: ['Glory Box'] },
  { q: 'radiohead', expected: ['Everything In Its Right Place', 'Kid A', 'Idioteque'] },
  { q: 'kid a', expected: ['Everything In Its Right Place', 'Kid A', 'Idioteque'] },
  { q: 'idioteque', expected: ['Idioteque'] },
  { q: 'everything in its right place', expected: ['Everything In Its Right Place'] },
  { q: 'daft punk', expected: ['One More Time', 'Aerodynamic', 'Digital Love'] },
  { q: 'discovery', expected: ['One More Time', 'Aerodynamic', 'Digital Love'] },
  { q: 'one more time', expected: ['One More Time'] },
  { q: 'aerodynamic', expected: ['Aerodynamic'] },
  { q: 'digital love', expected: ['Digital Love'] },
  { q: 'boards of canada', expected: ['Roygbiv', 'Aquarius', 'Olson'] },
  { q: 'roygbi', expected: ['Roygbiv'] },
  { q: 'music has the right to children', expected: ['Roygbiv', 'Aquarius', 'Olson'] },
  { q: 'burial', expected: ['Archangel', 'Etched Headplate', 'Near Dark'] },
  { q: 'untrue', expected: ['Archangel', 'Etched Headplate', 'Near Dark'] },
  { q: 'archangel', expected: ['Archangel'] },
  { q: 'etched headplate', expected: ['Etched Headplate'] },
  { q: 'nils frahm', expected: ['Says', 'Said and Done', 'Familiar'] },
  { q: 'spaces', expected: ['Says', 'Said and Done', 'Familiar'] },
  { q: 'says', expected: ['Says'] },
  { q: 'sigur ros', expected: ['Svefn-g-englar', 'Flugufrelsarinn', 'Olsen Olsen'] },
  { q: 'svefn', expected: ['Svefn-g-englar'] },
  { q: 'sigur rós', expected: ['Svefn-g-englar', 'Flugufrelsarinn', 'Olsen Olsen'] },
  { q: 'four tet', expected: ['Angel Echoes', 'Love Cry', 'Sing'] },
  { q: 'love cry', expected: ['Love Cry'] },
  { q: 'caribou', expected: ['Odessa', 'Sun', 'Leave House'] },
  { q: 'odessa', expected: ['Odessa'] },
];

interface SearchResponse {
  query: string;
  tracks: Array<{ id: string; title: string; albumTitle: string; albumArtistName: string; sha256: string }>;
  albums: Array<{ id: string; title: string }>;
  artists: Array<{ id: string; name: string }>;
  nextCursors: { tracks?: string | null; albums?: string | null; artists?: string | null };
}

function uuid(value: number): string {
  return `0194d3f2-8f1a-7c3e-9b6d-${String(value).padStart(12, '0')}`;
}

function nameKey(value: string): string {
  // Same shape as `normalizeNameKey` in `@berrydisco/fs`: NFKC, lower case, collapsed spaces.
  return value.normalize('NFKC').toLocaleLowerCase('en-US').replace(/\s+/g, ' ').trim();
}

async function seedCatalogue(sql: Sql): Promise<void> {
  for (const [albumIndex, entry] of CATALOGUE.entries()) {
    const artistId = uuid(100 + albumIndex);
    const albumId = uuid(200 + albumIndex);
    await sql`
      INSERT INTO artists (id, name, name_key, sort_name)
      VALUES (${artistId}, ${entry.artist}, ${nameKey(entry.artist)}, ${entry.artist})
    `;
    await sql`
      INSERT INTO albums (id, album_artist_id, title, title_key, year)
      VALUES (${albumId}, ${artistId}, ${entry.album}, ${nameKey(entry.album)}, ${entry.year})
    `;
    for (const [trackIndex, title] of entry.tracks.entries()) {
      const trackId = uuid(1000 + albumIndex * 10 + trackIndex);
      const sha256 = createHash('sha256').update(`${entry.artist}/${title}`).digest('hex');
      await sql`
        INSERT INTO tracks (
          id, album_id, title, title_key, track_no, disc_no, duration_ms, year,
          codec, container, bitrate_kbps, bitrate_mode, sample_rate_hz, channels,
          metadata_confidence, file_path, sha256, file_size, search_doc
        ) VALUES (
          ${trackId}, ${albumId}, ${title}, ${nameKey(title)}, ${trackIndex + 1}, 1, 240_000,
          ${entry.year}, 'flac', 'flac', 900, 'lossless', 44_100, 2, 'high',
          ${`${nameKey(entry.artist)}/${nameKey(entry.album)}/${trackIndex + 1}-${nameKey(title)}.flac`},
          ${sha256}, 30_000_000,
          to_tsvector(
            'simple',
            unaccent(${title} || ' ' || ${entry.album} || ' ' || ${entry.artist})
          )
        )
      `;
      await sql`
        INSERT INTO track_artists (track_id, artist_id, position) VALUES (${trackId}, ${artistId}, 0)
      `;
    }
  }
}

describe('GET /search', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    h = await createHarness();
    await seedCatalogue(h.sql);
    token = (await login(h.baseUrl)).accessToken;
  });

  afterAll(async () => {
    await h.close();
  });

  async function search(query: string): Promise<{ status: number; body: SearchResponse }> {
    const response = await call<SearchResponse>(h.baseUrl, 'GET', `/search${query}`, { token });
    return { status: response.status, body: response.body };
  }

  it('keeps stored search docs for albums and artists so candidate generation stays index-driven', async () => {
    // The catalogue seed inserts albums/artists without a vector: the
    // trigger-maintained `search_doc` (migration 0007) must fill them, or the
    // albums/artists groups fall back to computing a tsvector per row (a
    // sequential scan) instead of using the GIN indexes.
    const missing = await h.sql<{ missing_albums: number; missing_artists: number }[]>`
      SELECT (SELECT count(*)::int FROM albums WHERE search_doc IS NULL) AS missing_albums,
             (SELECT count(*)::int FROM artists WHERE search_doc IS NULL) AS missing_artists
    `;
    expect(missing[0]).toEqual({ missing_albums: 0, missing_artists: 0 });
    const indexes = await h.sql<{ indexname: string }[]>`
      SELECT indexname FROM pg_indexes WHERE tablename IN ('albums', 'artists')
    `;
    const names = indexes.map((row) => row.indexname);
    expect(names).toContain('albums_search_idx');
    expect(names).toContain('artists_search_idx');
  });

  it('keeps the GiST trigram indexes the capped tracks branches order by', async () => {
    // The tracks group's trigram branches are capped by `<->` distance (migration 0008).
    // Without the GiST indexes the planner falls back to fetching and sorting every
    // `%`-matching row — correct results, unbounded cost (docs/qa/LOAD_TEST.md section 7.5).
    const rows = await h.sql<{ indexname: string; indexdef: string }[]>`
      SELECT indexname, indexdef FROM pg_indexes
      WHERE tablename IN ('tracks', 'albums', 'artists') AND indexdef ILIKE '%gist%'
    `;
    const names = rows.map((row) => row.indexname);
    expect(names).toContain('tracks_title_trgm_gist_idx');
    expect(names).toContain('albums_title_trgm_gist_idx');
    expect(names).toContain('artists_name_trgm_gist_idx');
  });

  it('still finds the closest title when more rows match than one branch keeps', async () => {
    // 600 tracks share the `Zzprefix Track` prefix, more than the 500-row per-branch cap
    // in `searchTracks`. The cap orders by trigram distance, so the closest title to a
    // misspelling must survive it; an unordered cap could cut it.
    const artistId = uuid(900000);
    const albumId = uuid(900001);
    await h.sql`
      INSERT INTO artists (id, name, name_key, sort_name)
      VALUES (${artistId}, 'Zzprefix Artist', 'zzprefix artist', 'Zzprefix Artist')
    `;
    await h.sql`
      INSERT INTO albums (id, album_artist_id, title, title_key, year)
      VALUES (${albumId}, ${artistId}, 'Zzprefix Album', 'zzprefix album', 2024)
    `;
    await h.sql`
      INSERT INTO tracks (
        id, album_id, title, title_key, track_no, disc_no, duration_ms, year,
        codec, container, bitrate_kbps, bitrate_mode, sample_rate_hz, channels,
        metadata_confidence, file_path, sha256, file_size, search_doc
      )
      SELECT
        ('0194d3f2-8f1a-7c3e-9b6d-' || lpad((901000 + i)::text, 12, '0'))::uuid,
        ${albumId}, 'Zzprefix Track ' || i, 'zzprefix track ' || i,
        i, 1, 180_000, 2024, 'flac', 'flac', 900, 'lossless', 44_100, 2, 'high',
        'zzprefix/' || i || '.flac', md5('zzprefix-' || i) || md5('zzprefix-salt-' || i),
        4096,
        to_tsvector('simple', unaccent('Zzprefix Track ' || i || ' Zzprefix Album Zzprefix Artist'))
      FROM generate_series(1, 600) AS i
    `;
    await h.sql`
      INSERT INTO track_artists (track_id, artist_id, position)
      SELECT id, ${artistId}, 0 FROM tracks WHERE file_path LIKE 'zzprefix/%'
    `;

    const misspelled = await search('?types=tracks&q=zzprefix%20trak%20600');
    expect(misspelled.status).toBe(200);
    expect(misspelled.body.tracks).toHaveLength(10);
    expect(misspelled.body.tracks.slice(0, 3).map((track) => track.title)).toContain(
      'Zzprefix Track 600',
    );

    const exact = await search('?types=tracks&q=zzprefix%20track%20600');
    expect(exact.status).toBe(200);
    expect(exact.body.tracks[0]!.title).toBe('Zzprefix Track 600');
  });

  it('returns the expected track in the top 3 for 50 hand-written queries', async () => {
    expect(QUERIES).toHaveLength(50);
    const failures: string[] = [];
    for (const { q, expected } of QUERIES) {
      const response = await search(`?types=tracks&q=${encodeURIComponent(q)}`);
      if (response.status !== 200) {
        failures.push(`${q}: HTTP ${response.status}`);
        continue;
      }
      const top3 = response.body.tracks.slice(0, 3).map((track) => track.title);
      if (!top3.some((title) => expected.includes(title))) {
        failures.push(`${q}: expected one of ${expected.join(', ')}, got ${top3.join(', ')}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('matches a misspelling and a missing accent, which is what the trigram index buys', async () => {
    const typo = await search('?types=tracks&q=aphex%20twim');
    expect(typo.body.tracks.map((track) => track.title)).toContain('Xtal');

    const accent = await search('?types=tracks&q=bjork');
    expect(accent.body.tracks.map((track) => track.albumTitle)).toContain('Homogenic');
  });

  it('groups tracks, albums and artists and echoes the normalised query', async () => {
    const response = await search('?q=Portishead');
    expect(response.status).toBe(200);
    expect(response.body.query).toBe('portishead');
    expect(response.body.tracks.map((track) => track.title)).toContain('Sour Times');
    expect(response.body.albums.map((album) => album.title)).toContain('Dummy');
    expect(response.body.artists.map((artist) => artist.name)).toContain('Portishead');
    // Same `Track` shape as `GET /tracks`, not a search-specific subset.
    expect(response.body.tracks[0]!.albumArtistName).toBe('Portishead');
    expect(response.body.tracks[0]!.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('restricts the response to the requested groups', async () => {
    const response = await search('?q=burial&types=albums&types=artists');
    expect(response.status).toBe(200);
    expect(response.body.tracks).toEqual([]);
    expect(response.body.albums.map((album) => album.title)).toContain('Untrue');
    expect(response.body.artists.map((artist) => artist.name)).toContain('Burial');
    expect(response.body.nextCursors).toHaveProperty('albums');
    expect(response.body.nextCursors).not.toHaveProperty('tracks');
  });

  it('pages one group by cursor without repeating or dropping a result', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 4; page += 1) {
      const suffix: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
      const response = await search(`?q=aphex%20twin&types=tracks&limit=1${suffix}`);
      expect(response.status).toBe(200);
      seen.push(...response.body.tracks.map((track) => track.id));
      cursor = response.body.nextCursors.tracks ?? null;
      if (!cursor) break;
    }
    expect(seen).toHaveLength(3);
    expect(new Set(seen).size).toBe(3);
  });

  it('continues a grouped page by paging one group with the cursor it was given', async () => {
    // The documented flow (API.md §6): a default grouped request returns `nextCursors`, and a
    // client continues one group with `types=<group>&cursor=…`. The cursor is issued while
    // `types` still lists all three groups, so the fingerprint may not carry that set.
    const first = await search('?q=aphex%20twin&limit=1');
    expect(first.status).toBe(200);
    expect(first.body.tracks).toHaveLength(1);
    expect(first.body.albums).toHaveLength(1);
    expect(first.body.artists).toHaveLength(1);
    const cursor = first.body.nextCursors.tracks;
    expect(cursor).toBeTruthy();

    const seen = first.body.tracks.map((track) => track.id);
    let next: string | null = cursor!;
    for (let page = 0; page < 4 && next; page += 1) {
      const response = await search(
        `?q=aphex%20twin&types=tracks&limit=1&cursor=${encodeURIComponent(next)}`,
      );
      expect(response.status).toBe(200);
      expect(response.body.tracks).toHaveLength(1);
      expect(response.body.albums).toEqual([]);
      expect(response.body.artists).toEqual([]);
      seen.push(...response.body.tracks.map((track) => track.id));
      next = response.body.nextCursors.tracks ?? null;
    }
    expect(next).toBeNull();
    expect(seen).toHaveLength(3);
    expect(new Set(seen).size).toBe(3);
  });

  it('rejects a cursor issued for a different query instead of paging through a stale result', async () => {
    const first = await search('?q=aphex&types=tracks&limit=1');
    const cursor = first.body.nextCursors.tracks;
    expect(cursor).toBeTruthy();
    const mismatched = await call<{ error: { code: string; details?: { reason?: string } } }>(
      h.baseUrl,
      'GET',
      `/search?q=burial&types=tracks&cursor=${encodeURIComponent(cursor!)}`,
      { token },
    );
    expect(mismatched.status).toBe(400);
    expect(mismatched.body.error.code).toBe('invalid_request');
    expect(mismatched.body.error.details?.reason).toBe('cursor_query_mismatch');
  });

  it('answers an empty result set rather than 404', async () => {
    const response = await search('?q=zzzznomatch');
    expect(response.status).toBe(200);
    expect(response.body.tracks).toEqual([]);
    expect(response.body.albums).toEqual([]);
    expect(response.body.artists).toEqual([]);
    expect(response.body.nextCursors).toEqual({ tracks: null, albums: null, artists: null });
  });

  it('requires authentication', async () => {
    const response = await call<{ error: { code: string } }>(h.baseUrl, 'GET', '/search?q=xtal');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });

  it('rejects an invalid query with 400 and a field list', async () => {
    const cases = [
      '', // missing q
      '?q=', // empty q
      `?q=${'a'.repeat(201)}`, // above the 200-character ceiling
      '?q=xtal&limit=51', // above the per-group ceiling
      '?q=xtal&types=playlists', // outside the enum
      '?q=xtal&types=tracks&types=tracks', // duplicates
      '?q=xtal&types=tracks&types=albums&cursor=eyJrIjoxLCJpZCI6IngiLCJxIjoieSJ9', // cursor needs one group
    ];
    for (const suffix of cases) {
      const response = await call<{ error: { code: string; details?: { fields?: unknown[] } } }>(
        h.baseUrl,
        'GET',
        `/search${suffix}`,
        { token },
      );
      expect(response.status, suffix).toBe(400);
      expect(response.body.error.code, suffix).toBe('invalid_request');
      expect(response.body.error.details?.fields, suffix).toBeTruthy();
    }
  });

  it('advertises the search capability and feature flag', async () => {
    const info = await call<{ capabilities: string[]; features: { search: boolean } }>(
      h.baseUrl,
      'GET',
      '/server/info',
      { token },
    );
    expect(info.status).toBe(200);
    expect(info.body.capabilities).toContain('search');
    expect(info.body.features.search).toBe(true);
  });
});
