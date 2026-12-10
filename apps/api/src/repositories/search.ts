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
 * Candidate generation is index-driven and, for the tracks group, bounded per branch
 * (see `TRACK_CANDIDATE_CAP`); scoring joins are candidate-driven. Each group first collects the rows that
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

/**
 * Per-branch candidate caps for the tracks group (10x the maximum page size of 50).
 *
 * Before this bound, a query whose trigram branch matched a large share of the library scored
 * every match plus a correlated `LATERAL` per candidate: on the 20k load fixture (`docs/qa/
 * LOAD_TEST.md` §7.5) `Bench Track 12345` produced 19 980 candidates and the scoring pass cost
 * 770 ms of a 990.9 ms p95. Each branch now keeps only its best `TRACK_CANDIDATE_CAP` rows
 * (exact branch by `ts_rank`, trigram branches by `<->` distance through the GiST indexes of
 * migration 0008). Album/artist similarity is computed only for rows that survive a
 * branch cap. The scoring joins are candidate-driven rather than hash joins over the
 * whole tables: `scored` restricts `tracks` with `WHERE t.id IN (SELECT id FROM
 * candidate)` and looks its album up by primary key through a `LATERAL`, and
 * `track_artist_sim` restricts `track_artists` the same way, so on a 20 000-track
 * scratch catalogue both run as primary-key index scans looped once per candidate
 * (975 loops for `Bench Track 12345`), with no sequential scan or hash build over
 * `tracks`/`track_artists` (docs/qa/LOAD_TEST.md §7.5). The exact branch likewise
 * takes its `tsquery` as a direct parameter instead of through the `q` CTE, which
 * keeps the GIN index on the plan (through the CTE the planner seq-scanned `tracks`
 * for the same query in the full statement). Scoring work therefore scales with the
 * capped candidate set (at most 500 rows per branch, 1 000 for the artist branch,
 * roughly 2 500 scored rows in the worst case) — with two stated exceptions: the
 * exact branch still sorts its GIN match set by `ts_rank` before its cap when
 * `ts_rank` ties across the catalogue, and the small `albums`/`artists` dimension
 * tables may be hashed or scanned once per search (similarity itself is evaluated
 * only for candidate rows).
 *
 * The bound is a recall decision and is deliberate: a row outside every branch cap cannot
 * appear in the results, and deep cursor paging ends when the capped candidate set is
 * exhausted (`nextCursor` becomes null). Scores themselves are unchanged for every retained
 * row — the caps only decide which rows are retained. For a misspelling that means the best
 * title-trigram neighbours are kept (the expected row in the load fixture's
 * `Bench Trak 12345` query is the closest title), but a row whose final score would have
 * beaten a retained row through its album/artist components can now be cut before scoring.
 *
 * The exact branch's cap is kept by `ts_rank` with an `id` tiebreak, so for a correctly
 * spelled query whose vector matches more than the cap (the load fixture's `Bench Artist`
 * matches the whole catalogue, where every `ts_rank` ties) retention collapses to the
 * lowest ids and is score-blind, and the branch pays a top-N sort of its match set; a row
 * its title similarity would have promoted can be cut there. The trigram branches fetch a
 * margin of close rows through the GiST KNN scan and re-sort by `(distance, id)`: ordering
 * the GiST scan by `(distance, id)` directly loses the ordered scan (measured locally as a
 * sequential scan plus top-N sort of every `%` match), while the re-sort keeps membership
 * deterministic *within* the fetched margin. The margin cut itself is not id-ordered: the
 * inner queries order by distance alone, so if the tie group at the margin boundary
 * (the 2 000th/2 001st title row, the 400th/401st album row) is wider than the margin,
 * which tied rows enter the margin is left to the index scan's order and the retained
 * rows can differ between executions or plans. Membership is therefore deterministic
 * only when no distance tie straddles the margin cut.
 */
const TRACK_CANDIDATE_CAP = 500;
/** Albums kept by the tracks group's album-trigram branch, closest titles first. */
const TRACK_ALBUM_BRANCH_CAP = 100;
/** Artists kept by the tracks group's artist-trigram branch, closest names first. */
const TRACK_ARTIST_BRANCH_CAP = 20;
/** Tracks kept per matched artist in that branch (by `track_artists` index order). */
const TRACK_ARTIST_TRACKS_CAP = 500;
/** Total tracks kept by the artist branch across all matched artists. */
const TRACK_ARTIST_CANDIDATE_CAP = 1000;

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

  // The trigram branches and the exact branch take the term as a direct parameter,
  // not through the `q` CTE: with the term behind a CTE scan the planner estimates the
  // `<->` KNN branches from an unknown selectivity and picks a bitmap scan plus a
  // top-N sort of every match instead of the ordered GiST scan, and seq-scans `tracks`
  // for the exact branch instead of using its GIN index (both measured locally,
  // docs/qa/LOAD_TEST.md section 7.5). The `q` CTE is still used for scoring, where
  // no ordering or index selectivity is at stake.
  const rows = await sql<(RawTrackRow & { score: number })[]>`
    WITH q AS (
      SELECT unaccent(${term})::text AS term,
             websearch_to_tsquery('simple', unaccent(${term})) AS tsq
    ),
    exact_cand AS MATERIALIZED (
      SELECT t.id FROM tracks t
      WHERE t.search_doc @@ websearch_to_tsquery('simple', unaccent(${term}))
      ORDER BY ts_rank(t.search_doc, websearch_to_tsquery('simple', unaccent(${term}))) DESC, t.id
      LIMIT ${TRACK_CANDIDATE_CAP}
    ),
    title_cand AS MATERIALIZED (
      SELECT id FROM (
        SELECT t.id, t.title_key <-> unaccent(${term}) AS dist
        FROM tracks t
        WHERE t.title_key % unaccent(${term})
        ORDER BY t.title_key <-> unaccent(${term})
        LIMIT ${TRACK_CANDIDATE_CAP * 4}
      ) nearest
      ORDER BY nearest.dist, nearest.id
      LIMIT ${TRACK_CANDIDATE_CAP}
    ),
    album_cand AS MATERIALIZED (
      SELECT t.id
      FROM albums al JOIN tracks t ON t.album_id = al.id
      WHERE al.id IN (
        SELECT id FROM (
          SELECT al2.id, al2.title_key <-> unaccent(${term}) AS dist
          FROM albums al2
          WHERE al2.title_key % unaccent(${term})
          ORDER BY al2.title_key <-> unaccent(${term})
          LIMIT ${TRACK_ALBUM_BRANCH_CAP * 4}
        ) nearest
        ORDER BY nearest.dist, nearest.id
        LIMIT ${TRACK_ALBUM_BRANCH_CAP}
      )
      ORDER BY t.title_key <-> unaccent(${term}), t.id
      LIMIT ${TRACK_CANDIDATE_CAP}
    ),
    artist_cand AS MATERIALIZED (
      SELECT ta.track_id AS id
      FROM (
        SELECT id FROM (
          SELECT a2.id, a2.name_key <-> unaccent(${term}) AS dist
          FROM artists a2
          WHERE a2.name_key % unaccent(${term})
          ORDER BY a2.name_key <-> unaccent(${term})
          LIMIT ${TRACK_ARTIST_BRANCH_CAP * 4}
        ) nearest
        ORDER BY nearest.dist, nearest.id
        LIMIT ${TRACK_ARTIST_BRANCH_CAP}
      ) matched
      CROSS JOIN LATERAL (
        SELECT track_id FROM track_artists
        WHERE artist_id = matched.id
        ORDER BY track_id
        LIMIT ${TRACK_ARTIST_TRACKS_CAP}
      ) ta
      ORDER BY ta.track_id
      LIMIT ${TRACK_ARTIST_CANDIDATE_CAP}
    ),
    candidate AS (
      SELECT id FROM exact_cand
      UNION
      SELECT id FROM title_cand
      UNION
      SELECT id FROM album_cand
      UNION
      SELECT id FROM artist_cand
    ),
    track_artist_sim AS MATERIALIZED (
      SELECT ta.track_id, max(similarity(unaccent(a.name), q.term)) AS sim
      FROM track_artists ta
      JOIN artists a ON a.id = ta.artist_id
      CROSS JOIN q
      WHERE ta.track_id IN (SELECT id FROM candidate)
      GROUP BY ta.track_id
    ),
    scored AS (
      SELECT t.id,
             round((
               (CASE WHEN t.search_doc @@ q.tsq THEN ts_rank(t.search_doc, q.tsq) ELSE 0 END) * 4
               + similarity(unaccent(t.title), q.term)
               + similarity(unaccent(al.title), q.term) * 0.5
               + coalesce(arts.sim, 0) * 0.5
             )::numeric, 6)::float8 AS score
      FROM tracks t
      CROSS JOIN LATERAL (
        SELECT al2.title FROM albums al2 WHERE al2.id = t.album_id LIMIT 1
      ) al
      CROSS JOIN q
      LEFT JOIN track_artist_sim arts ON arts.track_id = t.id
      WHERE t.id IN (SELECT id FROM candidate)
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
