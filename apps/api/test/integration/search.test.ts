import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '@berrydisco/db';
import { call, createHarness, login, type Harness } from '../helpers.js';

/**
 * The M3 exit criterion (ROADMAP §M3, criterion 1) is "the expected track in the top 3 for 50
 * hand-written queries over the 2k fixture". The latency half is measured by
 * `scripts/load-test.ts` (TESTING §6; the recorded numbers come from a 20 000-track stress run,
 * LOAD_TEST §1); the correctness half is this file, on a deterministic
 * catalogue small enough to be read and asserted: 20 albums, 60 tracks, real spellings and
 * accents, and queries that exercise exact, prefix, typo and accent-folded matching. The
 * branch-cap cases insert their own generated rows and delete them in `finally` blocks, so
 * this shared catalogue keeps that shape for every other case regardless of test order.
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

async function removeSeeded(sql: Sql, artistIds: string[], albumIds: string[]): Promise<void> {
  await sql`
    DELETE FROM track_artists
    WHERE artist_id = ANY(${artistIds})
       OR track_id IN (SELECT id FROM tracks WHERE album_id = ANY(${albumIds}))
  `;
  await sql`DELETE FROM tracks WHERE album_id = ANY(${albumIds})`;
  await sql`DELETE FROM albums WHERE id = ANY(${albumIds})`;
  await sql`DELETE FROM artists WHERE id = ANY(${artistIds})`;
}

interface GeneratedTracks {
  artistId: string;
  albumId: string;
  base: number;
  count: number;
  /** First generated track number (the `i` in titles/ids/paths); defaults to 1. */
  from?: number;
  /** Display title prefix and its lower-cased `title_key` form, e.g. `Zzprefix Track`. */
  titlePrefix: string;
  titleKeyPrefix: string;
  albumTitle: string;
  artistName: string;
  dir: string;
}

async function insertGeneratedTracks(sql: Sql, spec: GeneratedTracks): Promise<void> {
  const from = spec.from ?? 1;
  await sql`
    INSERT INTO tracks (
      id, album_id, title, title_key, track_no, disc_no, duration_ms, year,
      codec, container, bitrate_kbps, bitrate_mode, sample_rate_hz, channels,
      metadata_confidence, file_path, sha256, file_size, search_doc
    )
    SELECT
      ('0194d3f2-8f1a-7c3e-9b6d-' || lpad((${spec.base} + i)::text, 12, '0'))::uuid,
      ${spec.albumId}, ${spec.titlePrefix} || ' ' || i, ${spec.titleKeyPrefix} || ' ' || i,
      i, 1, 180_000, 2024, 'flac', 'flac', 900, 'lossless', 44_100, 2, 'high',
      ${spec.dir} || '/' || i || '.flac', md5(${spec.dir} || '-' || i) || md5(${spec.dir} || '-salt-' || i),
      4096,
      to_tsvector('simple', unaccent(
        ${spec.titlePrefix} || ' ' || i || ' ' || ${spec.albumTitle} || ' ' || ${spec.artistName}))
    FROM generate_series(${from}::int, ${from + spec.count - 1}::int) AS i
  `;
  await sql`
    INSERT INTO track_artists (track_id, artist_id, position)
    SELECT id, ${spec.artistId}, 0 FROM tracks WHERE album_id = ${spec.albumId}
  `;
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

  /** Every track id reachable by paging this query to exhaustion (null cursor). */
  async function pageAllTracks(q: string): Promise<SearchResponse['tracks']> {
    const tracks: SearchResponse['tracks'] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 40; page += 1) {
      const suffix = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
      const response = await search(`?types=tracks&limit=50&q=${encodeURIComponent(q)}${suffix}`);
      expect(response.status).toBe(200);
      tracks.push(...response.body.tracks);
      cursor = response.body.nextCursors.tracks ?? null;
      if (!cursor) break;
    }
    return tracks;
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
    // misspelling must survive it; an unordered cap could cut it. The artist/album names
    // are trigram-distant from the query, so for the misspelling only the title branch
    // contributes and the paged total is exactly that branch's cap.
    const artistId = uuid(900000);
    const albumId = uuid(900001);
    await h.sql`
      INSERT INTO artists (id, name, name_key, sort_name)
      VALUES (${artistId}, 'Qqother Person', 'qqother person', 'Qqother Person')
    `;
    await h.sql`
      INSERT INTO albums (id, album_artist_id, title, title_key, year)
      VALUES (${albumId}, ${artistId}, 'Qqother Album', 'qqother album', 2024)
    `;
    await insertGeneratedTracks(h.sql, {
      artistId, albumId, base: 901000, count: 600,
      titlePrefix: 'Zzprefix Track', titleKeyPrefix: 'zzprefix track',
      albumTitle: 'Qqother Album', artistName: 'Qqother Person', dir: 'zzprefix',
    });

    try {
      const misspelled = await search('?types=tracks&q=zzprefix%20trak%20600');
      expect(misspelled.status).toBe(200);
      expect(misspelled.body.tracks).toHaveLength(10);
      expect(misspelled.body.tracks.slice(0, 3).map((track) => track.title)).toContain(
        'Zzprefix Track 600',
      );

      const exact = await search('?types=tracks&q=zzprefix%20track%20600');
      expect(exact.status).toBe(200);
      expect(exact.body.tracks[0]!.title).toBe('Zzprefix Track 600');

      // The title branch keeps 500 rows, so paging the misspelling to exhaustion
      // (null cursor) yields exactly those 500 and stops.
      const all = await pageAllTracks('zzprefix trak 600');
      expect(all).toHaveLength(500);
      expect(new Set(all.map((track) => track.id)).size).toBe(500);
      expect(all.map((track) => track.title)).toContain('Zzprefix Track 600');
    } finally {
      await removeSeeded(h.sql, [artistId], [albumId]);
    }
  });

  it('keeps the artist branch to 500 tracks per artist and 1 000 across artists, by track id', async () => {
    // Two artists with 600 tracks each. The artist branch keeps each artist's 500 lowest
    // track ids, then the 1 000 lowest across both; the exact branch (every `ts_rank`
    // tied, so its 500 lowest ids) is a subset of that set, and the title/album titles
    // are trigram-distant from the query, so paging `qqartfound` exhausts at exactly
    // 1 000 rows and the 501st track of each artist is unreachable.
    const artistA = uuid(910000);
    const artistB = uuid(910001);
    const albumA = uuid(910002);
    const albumB = uuid(910003);
    try {
      await h.sql`
        INSERT INTO artists (id, name, name_key, sort_name) VALUES
          (${artistA}, 'Qqartfound Alpha', 'qqartfound alpha', 'Qqartfound Alpha'),
          (${artistB}, 'Qqartfound Beta', 'qqartfound beta', 'Qqartfound Beta')
      `;
      await h.sql`
        INSERT INTO albums (id, album_artist_id, title, title_key, year) VALUES
          (${albumA}, ${artistA}, 'Mmvault Long Alpha', 'mmvault long alpha', 2024),
          (${albumB}, ${artistB}, 'Mmvault Long Beta', 'mmvault long beta', 2024)
      `;
      await insertGeneratedTracks(h.sql, {
        artistId: artistA, albumId: albumA, base: 911000, count: 600,
        titlePrefix: 'Mmvault Tune', titleKeyPrefix: 'mmvault tune',
        albumTitle: 'Mmvault Long Alpha', artistName: 'Qqartfound Alpha', dir: 'qqartfound-a',
      });
      await insertGeneratedTracks(h.sql, {
        artistId: artistB, albumId: albumB, base: 912000, count: 600,
        titlePrefix: 'Mmvault Tune', titleKeyPrefix: 'mmvault tune',
        albumTitle: 'Mmvault Long Beta', artistName: 'Qqartfound Beta', dir: 'qqartfound-b',
      });

      const ids = (await pageAllTracks('qqartfound')).map((track) => track.id);
      expect(new Set(ids).size).toBe(1000);
      expect(ids).toContain(uuid(911500));
      expect(ids).toContain(uuid(912500));
      expect(ids).not.toContain(uuid(911501));
      expect(ids).not.toContain(uuid(912501));
    } finally {
      await removeSeeded(h.sql, [artistA, artistB], [albumA, albumB]);
    }
  });

  it('keeps the album branch to the 100 closest albums', async () => {
    // 150 albums share the `Qqalbum Title` prefix, one track each, under one artist whose
    // name is trigram-distant from the query. The misspelled query matches no vector, so
    // only the album branch can return rows: it keeps the 100 closest albums, which
    // includes the closest (`Qqalbum Title 150`).
    const artistId = uuid(920000);
    const albumBase = 920100;
    const trackBase = 921000;
    try {
      await h.sql`
        INSERT INTO artists (id, name, name_key, sort_name)
        VALUES (${artistId}, 'Mmowner Person', 'mmowner person', 'Mmowner Person')
      `;
      for (let i = 1; i <= 150; i += 1) {
        const albumId = uuid(albumBase + i);
        await h.sql`
          INSERT INTO albums (id, album_artist_id, title, title_key, year)
          VALUES (${albumId}, ${artistId}, ${`Qqalbum Title ${i}`}, ${`qqalbum title ${i}`}, 2024)
        `;
        await insertGeneratedTracks(h.sql, {
          artistId, albumId, base: trackBase, count: 1, from: i,
          titlePrefix: 'Mmvault Tune', titleKeyPrefix: 'mmvault tune',
          albumTitle: `Qqalbum Title ${i}`, artistName: 'Mmowner Person', dir: `qqalbum-${i}`,
        });
      }

      const titles = (await pageAllTracks('qqalbum titel 150')).map((track) => track.title);
      expect(titles.length).toBeLessThanOrEqual(100);
      expect(titles).toContain('Mmvault Tune 150');
    } finally {
      const albumIds = Array.from({ length: 150 }, (_, i) => uuid(albumBase + i + 1));
      await removeSeeded(h.sql, [artistId], albumIds);
    }
  });

  it('keeps the artist branch to the 20 closest artists', async () => {
    // 25 artists share the `Qqartname Alpha` name shape, one track each. The misspelled
    // query matches no vector and neither track nor album titles are trigram-close to it,
    // so only the artist branch can return rows: the 20 closest artists, which includes
    // the closest (`Qqartname Alpha 25`).
    const base = 930000;
    try {
      for (let i = 1; i <= 25; i += 1) {
        const artistId = uuid(base + i);
        const albumId = uuid(base + 100 + i);
        await h.sql`
          INSERT INTO artists (id, name, name_key, sort_name)
          VALUES (${artistId}, ${`Qqartname Alpha ${i}`}, ${`qqartname alpha ${i}`}, ${`Qqartname Alpha ${i}`})
        `;
        await h.sql`
          INSERT INTO albums (id, album_artist_id, title, title_key, year)
          VALUES (${albumId}, ${artistId}, ${`Mmvault Long ${i}`}, ${`mmvault long ${i}`}, 2024)
        `;
        await insertGeneratedTracks(h.sql, {
          artistId, albumId, base: base + 200, count: 1, from: i,
          titlePrefix: 'Mmvault Tune', titleKeyPrefix: 'mmvault tune',
          albumTitle: `Mmvault Long ${i}`, artistName: `Qqartname Alpha ${i}`, dir: `qqartname-${i}`,
        });
      }

      const titles = (await pageAllTracks('qqartname alfa 25')).map((track) => track.title);
      expect(titles.length).toBeLessThanOrEqual(20);
      expect(titles).toContain('Mmvault Tune 25');
    } finally {
      const artistIds = Array.from({ length: 25 }, (_, i) => uuid(base + i + 1));
      const albumIds = Array.from({ length: 25 }, (_, i) => uuid(base + 100 + i + 1));
      await removeSeeded(h.sql, artistIds, albumIds);
    }
  });

  it('keeps the title branch deterministic when a distance tie straddles the margin cut', async () => {
    // 3 000 tracks share one title_key, so every trigram distance to the misspelled
    // query ties. The branch fetches a 2 000-row margin through the GiST scan, whose
    // order among equal distances is index order, not id order, and then keeps 500 by
    // (distance, id): without tie completion the kept set is whichever 2 000 the scan
    // returned first. Ids are inserted in permuted order ((i * 7919) mod 3000, coprime
    // with 3000) so insertion/index order and id order disagree, and the misspelling
    // matches no vector, so only the title branch can return rows. Deterministic
    // membership (API.md section 6: ties break on id) is the 500 lowest ids.
    const artistId = uuid(940000);
    const albumId = uuid(940001);
    const base = 941000;
    try {
      await h.sql`
        INSERT INTO artists (id, name, name_key, sort_name)
        VALUES (${artistId}, 'Qqother Person', 'qqother person', 'Qqother Person')
      `;
      await h.sql`
        INSERT INTO albums (id, album_artist_id, title, title_key, year)
        VALUES (${albumId}, ${artistId}, 'Qqother Album', 'qqother album', 2024)
      `;
      await h.sql`
        INSERT INTO tracks (
          id, album_id, title, title_key, track_no, disc_no, duration_ms, year,
          codec, container, bitrate_kbps, bitrate_mode, sample_rate_hz, channels,
          metadata_confidence, file_path, sha256, file_size, search_doc
        )
        SELECT
          ('0194d3f2-8f1a-7c3e-9b6d-' || lpad((${base} + ((i * 7919) % 3000) + 1)::text, 12, '0'))::uuid,
          ${albumId}, 'Qqidentical Song', 'qqidentical song', i, 1, 180_000, 2024,
          'flac', 'flac', 900, 'lossless', 44_100, 2, 'high',
          'qqidentical/' || i || '.flac', md5('qqtie-' || i) || md5('qqtie-salt-' || i), 4096,
          to_tsvector('simple', unaccent('qqidentical song qqother album qqother person'))
        FROM generate_series(1, 3000) AS i
      `;
      await h.sql`
        INSERT INTO track_artists (track_id, artist_id, position)
        SELECT id, ${artistId}, 0 FROM tracks WHERE album_id = ${albumId}
      `;

      // Two pages only: the search rate limit is 120/min per account (API.md section 11)
      // and this file already spends most of it. The first 100 ids in (score, id) order
      // are the 100 lowest ids after the fix — all scores tie — and a margin picked by
      // index order contains almost none of them.
      const expected = Array.from({ length: 100 }, (_, i) => uuid(base + i + 1));
      const first = await search('?types=tracks&limit=50&q=qqidentikal%20song');
      expect(first.status).toBe(200);
      expect(first.body.tracks.map((track) => track.id)).toEqual(expected.slice(0, 50));
      const cursor = first.body.nextCursors.tracks;
      expect(cursor).toBeTruthy();
      const second = await search(
        `?types=tracks&limit=50&q=qqidentikal%20song&cursor=${encodeURIComponent(cursor!)}`,
      );
      expect(second.status).toBe(200);
      expect(second.body.tracks.map((track) => track.id)).toEqual(expected.slice(50));
    } finally {
      await removeSeeded(h.sql, [artistId], [albumId]);
    }
  });

  it('keeps the album branch deterministic when a distance tie straddles the margin cut', async () => {
    // 600 albums share one title_key (one per artist, because (album_artist_id,
    // title_key) is unique); the branch fetches a 400-album margin and keeps 100 by
    // (distance, id), so the same tie-completion rule as the title branch must yield
    // the 100 lowest album ids. Albums are inserted in decreasing id order so index
    // order and id order disagree; the misspelling matches no vector, and the
    // track/artist names are trigram-distant (similarity 0, measured), so only the
    // album branch returns rows.
    const artistBase = 950000;
    const albumBase = 951000;
    const artistIds: string[] = [];
    try {
      for (let i = 600; i >= 1; i -= 1) {
        const artistId = uuid(artistBase + i);
        artistIds.push(artistId);
        await h.sql`
          INSERT INTO artists (id, name, name_key, sort_name)
          VALUES (${artistId}, ${`Mmowner Person ${i}`}, ${`mmowner person ${i}`}, ${`Mmowner Person ${i}`})
        `;
        await h.sql`
          INSERT INTO albums (id, album_artist_id, title, title_key, year)
          VALUES (${uuid(albumBase + i)}, ${artistId}, 'Qqsame Album', 'qqsame album', 2024)
        `;
        await insertGeneratedTracks(h.sql, {
          artistId, albumId: uuid(albumBase + i), base: 952000, count: 1, from: i,
          titlePrefix: 'Mmvault Tune', titleKeyPrefix: 'mmvault tune',
          albumTitle: 'Qqsame Album', artistName: `Mmowner Person ${i}`, dir: `qqalbumtie-${i}`,
        });
      }

      const titles = (await pageAllTracks('qqsame albun')).map((track) => track.title);
      const expected = Array.from({ length: 100 }, (_, i) => `Mmvault Tune ${i + 1}`);
      expect(new Set(titles)).toEqual(new Set(expected));
      expect(titles).toHaveLength(100);
    } finally {
      const albumIds = Array.from({ length: 600 }, (_, i) => uuid(albumBase + i + 1));
      await removeSeeded(h.sql, artistIds, albumIds);
    }
  });

  it('keeps the artist branch deterministic when a distance tie straddles the margin cut', async () => {
    // 120 artists have distinct name_keys (name_key is unique) at exactly the same
    // trigram distance (0.4667, measured) from the misspelled query: `qqsame name`
    // plus a two-letter suffix, which changes only trigrams the query does not share.
    // The branch fetches an 80-artist margin and keeps 20 by (distance, id). Artists
    // are inserted in decreasing id order; the misspelling matches no vector and
    // track/album names are trigram-distant, so only the artist branch returns rows:
    // the tracks of the 20 lowest artist ids.
    const base = 960000;
    const suffix = (n: number): string =>
      String.fromCharCode(97 + Math.floor(n / 26)) + String.fromCharCode(97 + (n % 26));
    try {
      for (let i = 120; i >= 1; i -= 1) {
        await h.sql`
          INSERT INTO artists (id, name, name_key, sort_name)
          VALUES (${uuid(base + i)}, ${`Qqsame Name${suffix(i - 1)}`}, ${`qqsame name${suffix(i - 1)}`}, ${`Qqsame Name${suffix(i - 1)}`})
        `;
        await h.sql`
          INSERT INTO albums (id, album_artist_id, title, title_key, year)
          VALUES (${uuid(base + 1000 + i)}, ${uuid(base + i)}, ${`Mmvault Long ${i}`}, ${`mmvault long ${i}`}, 2024)
        `;
        await insertGeneratedTracks(h.sql, {
          artistId: uuid(base + i), albumId: uuid(base + 1000 + i), base: base + 2000, count: 1, from: i,
          titlePrefix: 'Mmvault Tune', titleKeyPrefix: 'mmvault tune',
          albumTitle: `Mmvault Long ${i}`, artistName: `Qqsame Name${suffix(i - 1)}`, dir: `qqartisttie-${i}`,
        });
      }

      const titles = (await pageAllTracks('qqsame nme')).map((track) => track.title);
      const expected = Array.from({ length: 20 }, (_, i) => `Mmvault Tune ${i + 1}`);
      expect(new Set(titles)).toEqual(new Set(expected));
      expect(titles).toHaveLength(20);
    } finally {
      const artistIds = Array.from({ length: 120 }, (_, i) => uuid(base + i + 1));
      const albumIds = Array.from({ length: 120 }, (_, i) => uuid(base + 1000 + i + 1));
      await removeSeeded(h.sql, artistIds, albumIds);
    }
  });

  it('ranks the exact branch by ts_rank inside a lowest-id margin, not over the whole match set', async () => {
    // 2 600 tracks exact-match `qqexact person` through their artist lexemes; titles and
    // the album are trigram-distant (verified similarity 0), so only the exact and
    // artist branches contribute. Two tracks carry ten extra `qqexact` lexemes in their
    // search_doc (ts_rank 0.502 vs 0.099 for the rest, measured on this fixture shape):
    // track 1950 sits inside the lowest-id 2 000 margin and must survive the exact
    // branch's ts_rank cap despite its high id, while track 2450 sits outside the
    // margin and must not appear at all — the artist branch keeps per-artist track ids
    // only up to its own 500 lowest, so it cannot carry either boosted track.
    const artistId = uuid(970000);
    const albumId = uuid(970001);
    const base = 971000;
    try {
      await h.sql`
        INSERT INTO artists (id, name, name_key, sort_name)
        VALUES (${artistId}, 'Qqexact Person', 'qqexact person', 'Qqexact Person')
      `;
      await h.sql`
        INSERT INTO albums (id, album_artist_id, title, title_key, year)
        VALUES (${albumId}, ${artistId}, 'Mmvault Long', 'mmvault long', 2024)
      `;
      await h.sql`
        INSERT INTO tracks (
          id, album_id, title, title_key, track_no, disc_no, duration_ms, year,
          codec, container, bitrate_kbps, bitrate_mode, sample_rate_hz, channels,
          metadata_confidence, file_path, sha256, file_size, search_doc
        )
        SELECT
          ('0194d3f2-8f1a-7c3e-9b6d-' || lpad((${base} + i)::text, 12, '0'))::uuid,
          ${albumId}, 'Mmvault Tune ' || i, 'mmvault tune ' || i, i, 1, 180_000, 2024,
          'flac', 'flac', 900, 'lossless', 44_100, 2, 'high',
          'qqexact/' || i || '.flac', md5('qqexact-' || i) || md5('qqexact-salt-' || i), 4096,
          to_tsvector('simple', unaccent(
            'Mmvault Tune ' || i || ' '
            || CASE WHEN i IN (1950, 2450)
                 THEN 'qqexact qqexact qqexact qqexact qqexact qqexact qqexact qqexact qqexact qqexact '
                 ELSE '' END
            || 'mmvault long qqexact person'))
        FROM generate_series(1, 2600) AS i
      `;
      await h.sql`
        INSERT INTO track_artists (track_id, artist_id, position)
        SELECT id, ${artistId}, 0 FROM tracks WHERE album_id = ${albumId}
      `;

      // One page only (search rate limit, as above). Under the old unbounded ranking
      // both boosted tracks rank first; under the margin ranking only track 1950 does,
      // because track 2450 is outside the lowest-id margin the exact branch ranks.
      const response = await search('?types=tracks&limit=50&q=qqexact%20person');
      expect(response.status).toBe(200);
      const ids = response.body.tracks.map((track) => track.id);
      expect(ids[0]).toBe(uuid(base + 1950));
      expect(ids).not.toContain(uuid(base + 2450));
      expect(ids).toContain(uuid(base + 1));
    } finally {
      await removeSeeded(h.sql, [artistId], [albumId]);
    }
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
