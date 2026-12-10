import type { Album, Artist, SearchQuery, SearchResults, Track } from '@berrydisco/contracts';
import type { Sql, SqlFragment } from '@berrydisco/db';
import { errors } from '../lib/errors.js';
import { decodeCursor, encodeCursor, queryFingerprint } from '../lib/pagination.js';
import { mapAlbum, mapArtist, type RawAlbumRow, type RawArtistRow } from './browse.js';
import { FROM_TRACK, SELECT_TRACK, mapTrack, type RawTrackRow } from './tracks.js';

type Fragment = SqlFragment;
type SearchType = SearchQuery['types'][number];

type SearchCursors = NonNullable<SearchResults['nextCursors']>;

interface GroupPage<T> {
  items: T[];
  nextCursor: string | null;
}

/**
 * The value the ranking is built from: NFKC, lower-cased, inner whitespace collapsed. The
 * response echoes it so a client can show what the server actually searched for, and the cursor
 * fingerprint is computed from it, so `"  Aphex   Twin "` and `"aphex twin"` share a page chain.
 */
export function normaliseSearchTerm(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Continuation for one group. The score is rounded before it is stored in the cursor
 * (`::numeric, 6`) so this equality test is exact rather than a float-coincidence.
 */
function cursorCondition(
  sql: Sql,
  scoreExpr: Fragment,
  idExpr: Fragment,
  cursor: string | null,
  fingerprint: string,
): Fragment | null {
  if (!cursor) return null;
  const payload = decodeCursor(cursor, fingerprint);
  if (typeof payload.k !== 'number') {
    throw errors.invalidRequest('The cursor is not a valid pagination token.', {
      reason: 'invalid_cursor',
    });
  }
  return sql`(${scoreExpr} < ${payload.k} OR (${scoreExpr} = ${payload.k} AND ${idExpr} > ${payload.id}))`;
}

function fingerprintOf(term: string, query: SearchQuery, page: SearchType): string {
  // The group is the fingerprint, not the requested `types` set: a grouped page issues one
  // cursor per group and the documented continuation (API.md §6) sends it back with `types`
  // restricted to that group, so the set it was issued under must not be part of the hash.
  return queryFingerprint({ q: term, limit: query.limit, page });
}

/**
 * `GET /search` — ranked, grouped, typo-tolerant.
 *
 * Candidate generation is index-driven; scoring is not. Each group first collects the rows that
 * either match the `tsvector` (GIN, accent-folded at write time) or clear the `pg_trgm`
 * similarity threshold on an indexed key (`tracks.title_key`, `albums.title_key`,
 * `artists.name_key`), and only those rows are scored. A misspelling therefore does not turn the
 * whole library into a sequential scan, and `ts_rank` alone is not asked to be typo-tolerant.
 */
export async function searchLibrary(sql: Sql, query: SearchQuery): Promise<SearchResults> {
  const term = normaliseSearchTerm(query.q);
  const types = new Set<SearchType>(query.types);
  const page = query.types.length === 1 ? (query.types[0] as SearchType) : null;

  const [tracks, albums, artists] = await Promise.all([
    types.has('tracks')
      ? searchTracks(sql, term, query, page === 'tracks')
      : Promise.resolve<GroupPage<Track>>({ items: [], nextCursor: null }),
    types.has('albums')
      ? searchAlbums(sql, term, query, page === 'albums')
      : Promise.resolve<GroupPage<Album>>({ items: [], nextCursor: null }),
    types.has('artists')
      ? searchArtists(sql, term, query, page === 'artists')
      : Promise.resolve<GroupPage<Artist>>({ items: [], nextCursor: null }),
  ]);

  const nextCursors: SearchCursors = {};
  if (types.has('tracks')) nextCursors.tracks = tracks.nextCursor;
  if (types.has('albums')) nextCursors.albums = albums.nextCursor;
  if (types.has('artists')) nextCursors.artists = artists.nextCursor;

  return {
    query: term,
    tracks: tracks.items,
    albums: albums.items,
    artists: artists.items,
    nextCursors,
  };
}

async function searchTracks(
  sql: Sql,
  term: string,
  query: SearchQuery,
  continuing: boolean,
): Promise<GroupPage<Track>> {
  const cursor = continuing ? (query.cursor ?? null) : null;
  const where = cursorCondition(
    sql,
    sql`s.score`,
    sql`s.id`,
    cursor,
    fingerprintOf(term, query, 'tracks'),
  );

  const rows = await sql<(RawTrackRow & { score: number })[]>`
    WITH q AS (
      SELECT unaccent(${term})::text AS term,
             websearch_to_tsquery('simple', unaccent(${term})) AS tsq
    ),
    candidate AS (
      SELECT t.id FROM tracks t CROSS JOIN q WHERE t.search_doc @@ q.tsq
      UNION
      SELECT t.id FROM tracks t CROSS JOIN q WHERE t.title_key % q.term
      UNION
      SELECT t.id FROM albums al JOIN tracks t ON t.album_id = al.id CROSS JOIN q
      WHERE al.title_key % q.term
      UNION
      SELECT ta.track_id
      FROM artists a JOIN track_artists ta ON ta.artist_id = a.id CROSS JOIN q
      WHERE a.name_key % q.term
    ),
    scored AS (
      SELECT t.id,
             round((
               (CASE WHEN t.search_doc @@ q.tsq THEN ts_rank(t.search_doc, q.tsq) ELSE 0 END) * 4
               + similarity(unaccent(t.title), q.term)
               + similarity(unaccent(al.title), q.term) * 0.5
               + coalesce(arts.sim, 0) * 0.5
             )::numeric, 6)::float8 AS score
      FROM candidate c
      JOIN tracks t ON t.id = c.id
      JOIN albums al ON al.id = t.album_id
      CROSS JOIN q
      LEFT JOIN LATERAL (
        SELECT max(similarity(unaccent(a.name), q.term)) AS sim
        FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
        WHERE ta.track_id = t.id
      ) arts ON true
    ),
    page AS (
      SELECT s.id, s.score FROM scored s
      ${where ? sql`WHERE ${where}` : sql``}
      ORDER BY s.score DESC, s.id ASC
      LIMIT ${query.limit + 1}
    )
    SELECT ${SELECT_TRACK(sql)}, p.score
    ${FROM_TRACK(sql)}
    JOIN page p ON p.id = t.id
    ORDER BY p.score DESC, t.id ASC
  `;

  const hasMore = rows.length > query.limit;
  const items = hasMore ? rows.slice(0, query.limit) : rows;
  const last = items[items.length - 1];
  return {
    items: items.map(mapTrack),
    nextCursor: hasMore && last
      ? encodeCursor({ k: last.score, id: last.id, q: fingerprintOf(term, query, 'tracks') })
      : null,
  };
}

async function searchAlbums(
  sql: Sql,
  term: string,
  query: SearchQuery,
  continuing: boolean,
): Promise<GroupPage<Album>> {
  const cursor = continuing ? (query.cursor ?? null) : null;
  const where = cursorCondition(
    sql,
    sql`s.score`,
    sql`s.id`,
    cursor,
    fingerprintOf(term, query, 'albums'),
  );

  const rows = await sql<(RawAlbumRow & { score: number })[]>`
    WITH q AS (
      SELECT unaccent(${term})::text AS term,
             websearch_to_tsquery('simple', unaccent(${term})) AS tsq
    ),
    candidate AS (
      SELECT al.id FROM albums al CROSS JOIN q WHERE al.search_doc @@ q.tsq
      UNION
      SELECT al.id FROM albums al CROSS JOIN q WHERE al.title_key % q.term
      UNION
      SELECT al.id FROM albums al JOIN artists aa ON aa.id = al.album_artist_id CROSS JOIN q
      WHERE aa.name_key % q.term
    ),
    scored AS (
      SELECT al.id,
             round((
               (CASE WHEN al.search_doc @@ q.tsq THEN ts_rank(al.search_doc, q.tsq) ELSE 0 END) * 4
               + similarity(unaccent(al.title), q.term)
               + similarity(unaccent(aa.name), q.term) * 0.5
             )::numeric, 6)::float8 AS score
      FROM candidate c
      JOIN albums al ON al.id = c.id
      JOIN artists aa ON aa.id = al.album_artist_id
      CROSS JOIN q
      WHERE EXISTS (SELECT 1 FROM tracks t WHERE t.album_id = al.id)
    ),
    page AS (
      SELECT s.id, s.score FROM scored s
      ${where ? sql`WHERE ${where}` : sql``}
      ORDER BY s.score DESC, s.id ASC
      LIMIT ${query.limit + 1}
    )
    SELECT al.id, al.title, al.album_artist_id, aa.name AS album_artist_name, al.year,
           al.cover_sha256, agg.track_count::int, agg.duration_ms, agg.added_at,
           p.score, NULL AS sort_value, 1 AS total
    FROM page p
    JOIN albums al ON al.id = p.id
    JOIN artists aa ON aa.id = al.album_artist_id
    JOIN LATERAL (
      SELECT count(*)::int AS track_count,
             COALESCE(sum(t.duration_ms), 0)::bigint AS duration_ms,
             max(t.added_at) AS added_at
      FROM tracks t WHERE t.album_id = al.id
    ) agg ON true
    ORDER BY p.score DESC, al.id ASC
  `;

  const hasMore = rows.length > query.limit;
  const items = hasMore ? rows.slice(0, query.limit) : rows;
  const last = items[items.length - 1];
  return {
    items: items.map(mapAlbum),
    nextCursor: hasMore && last
      ? encodeCursor({ k: last.score, id: last.id, q: fingerprintOf(term, query, 'albums') })
      : null,
  };
}

async function searchArtists(
  sql: Sql,
  term: string,
  query: SearchQuery,
  continuing: boolean,
): Promise<GroupPage<Artist>> {
  const cursor = continuing ? (query.cursor ?? null) : null;
  const where = cursorCondition(
    sql,
    sql`s.score`,
    sql`s.id`,
    cursor,
    fingerprintOf(term, query, 'artists'),
  );

  const rows = await sql<(RawArtistRow & { score: number })[]>`
    WITH q AS (
      SELECT unaccent(${term})::text AS term,
             websearch_to_tsquery('simple', unaccent(${term})) AS tsq
    ),
    candidate AS (
      SELECT a.id FROM artists a CROSS JOIN q WHERE a.search_doc @@ q.tsq
      UNION
      SELECT a.id FROM artists a CROSS JOIN q WHERE a.name_key % q.term
    ),
    scored AS (
      SELECT a.id,
             round((
               (CASE WHEN a.search_doc @@ q.tsq THEN ts_rank(a.search_doc, q.tsq) ELSE 0 END) * 4
               + similarity(unaccent(a.name), q.term)
             )::numeric, 6)::float8 AS score
      FROM candidate c
      JOIN artists a ON a.id = c.id
      CROSS JOIN q
      WHERE (
        EXISTS (SELECT 1 FROM albums al WHERE al.album_artist_id = a.id)
        OR EXISTS (SELECT 1 FROM track_artists ta WHERE ta.artist_id = a.id)
      )
    ),
    page AS (
      SELECT s.id, s.score FROM scored s
      ${where ? sql`WHERE ${where}` : sql``}
      ORDER BY s.score DESC, s.id ASC
      LIMIT ${query.limit + 1}
    )
    SELECT a.id, a.name, a.sort_name, ac.album_count::int, tc.track_count::int,
           p.score, NULL AS sort_value, 1 AS total
    FROM page p
    JOIN artists a ON a.id = p.id
    JOIN LATERAL (
      SELECT count(*)::int AS album_count FROM albums al WHERE al.album_artist_id = a.id
    ) ac ON true
    JOIN LATERAL (
      SELECT count(*)::int AS track_count FROM track_artists ta WHERE ta.artist_id = a.id
    ) tc ON true
    ORDER BY p.score DESC, a.id ASC
  `;

  const hasMore = rows.length > query.limit;
  const items = hasMore ? rows.slice(0, query.limit) : rows;
  const last = items[items.length - 1];
  return {
    items: items.map(mapArtist),
    nextCursor: hasMore && last
      ? encodeCursor({ k: last.score, id: last.id, q: fingerprintOf(term, query, 'artists') })
      : null,
  };
}
