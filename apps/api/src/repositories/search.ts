import type { Album, Artist, SearchQuery, SearchResults, Track } from '@berrydisco/contracts';
import type { Sql, SqlFragment } from '@berrydisco/db';
import { errors } from '../lib/errors.js';
import { decodeCursor, encodeCursor, queryFingerprint } from '../lib/pagination.js';
import {
  albumExternalCoverPresent,
  artistImagePresent,
  mapAlbum,
  mapArtist,
  type RawAlbumRow,
  type RawArtistRow,
} from './browse.js';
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
 * roughly 2 500 scored rows in the worst case). Candidate generation is bounded in
 * the same sense: every branch first fetches at most four times its cap through an
 * index-ordered scan (see below), so no branch computes a rank or a distance for
 * the whole match set. The small `albums`/`artists` dimension tables may still be
 * hashed or scanned once per search (similarity itself is evaluated only for
 * candidate rows).
 *
 * The bound is a recall decision and is deliberate: a row outside every branch cap cannot
 * appear in the results, and deep cursor paging ends when the capped candidate set is
 * exhausted (`nextCursor` becomes null). Scores themselves are unchanged for every retained
 * row — the caps only decide which rows are retained. For a misspelling that means the best
 * title-trigram neighbours are kept (the expected row in the load fixture's
 * `Bench Trak 12345` query is the closest title), but a row whose final score would have
 * beaten a retained row through its album/artist components can now be cut before scoring.
 *
 * Retention inside each branch is deterministic (the API promises ties break on id),
 * and bounded by an index-ordered margin fetch of four times the cap:
 *
 * - Exact branch: the margin is the `LIMIT 2000` lowest-id rows of the `tsquery`
 *   match set (`exact_margin`), and inside it the cap keeps the best 500 by
 *   `ts_rank` with an `id` tiebreak. `ts_rank` is computed for at most 2 000 rows
 *   instead of the whole match set — for the load fixture's `Bench Artist`, which
 *   matches all 20 000 rows, the margin fetch is a primary-key index scan that
 *   stops after 2 000 matches (measured locally: 13.2 ms against 72.2 ms for the
 *   sort-everything-match form, docs/qa/LOAD_TEST.md §7.5). When the match set is
 *   no larger than the margin the retention is exactly the old `ts_rank` top 500;
 *   beyond the margin a high-`ts_rank` row with a high id can now be cut before
 *   scoring (where `ts_rank` ties across the catalogue the margin already collapsed
 *   retention to the lowest ids, so this extends that disclosed case). The planner
 *   picks the margin's plan per query: a primary-key scan stopping after 2 000
 *   matches when matches are dense, a GIN bitmap scan plus a top-N sort by id over
 *   the matches when they are sparse.
 * - Trigram branches: the GiST KNN scan returns its margin in distance order, but
 *   rows at equal distance come back in index order, so a flat `ORDER BY distance
 *   LIMIT margin` followed by a `(distance, id)` re-sort keeps membership
 *   plan-dependent whenever a distance tie straddles the margin cut (measured
 *   locally with 3 000 identical `title_key`s: the retained 500 differed between
 *   the GiST plan and a sequential-scan plan). `trigramCandidateCtes` therefore
 *   completes the tie: it reads the boundary distance (the cap-th row of the
 *   margin in `(distance, id)` order) and, only when the margin's last distance
 *   equals it — the tie may straddle the cut — fetches the cap lowest-id rows at
 *   exactly that distance through a primary-key-ordered scan, then keeps the cap
 *   best by `(distance, id)` over margin ∪ tie-fetch. When no tie straddles the
 *   cut the tie fetch is limited to zero rows and costs nothing. The extra fetch
 *   is paid only for a tie group wider than the margin, and scans in id order
 *   until `cap` tied rows are found.
 */
const TRACK_CANDIDATE_CAP = 500;
/** Albums kept by the tracks group's album-trigram branch, closest titles first. */
const TRACK_ALBUM_BRANCH_CAP = 100;
/** Artists kept by the tracks group's artist-trigram branch, closest names first. */
const TRACK_ARTIST_BRANCH_CAP = 20;
/** Tracks kept per matched artist in that branch (by `track_artists` index order). */
const TRACK_ARTIST_TRACKS_CAP = 500;

/**
 * The margin + tie-completion CTEs of one capped trigram branch (see the `TRACK_CANDIDATE_CAP`
 * comment). `cap` is the branch cap, the margin is four times it, and the selected CTE holds
 * the cap best rows by `(distance, id)` — deterministically, including when a distance tie
 * straddles the margin cut. Ordering the GiST scan by `(distance, id)` directly would lose
 * the ordered scan (measured locally as a sequential scan plus a top-N sort of every `%`
 * match), so determinism is restored by completing the boundary tie instead: the tie fetch
 * (`LIMIT 0` unless the margin's last distance is the boundary distance) returns the cap
 * lowest-id rows at the boundary distance, which is every tied row that could enter the cap.
 */
function trigramCandidateCtes(
  sql: Sql,
  term: string,
  spec: {
    marginCte: Fragment;
    rankedCte: Fragment;
    boundaryCte: Fragment;
    tieCte: Fragment;
    selectedCte: Fragment;
    table: Fragment;
    idExpr: Fragment;
    keyExpr: Fragment;
    tieTable: Fragment;
    tieIdExpr: Fragment;
    tieKeyExpr: Fragment;
    cap: number;
  },
): Fragment {
  const margin = spec.cap * 4;
  return sql`
    ${spec.marginCte} AS MATERIALIZED (
      SELECT ${spec.idExpr} AS id, ${spec.keyExpr} <-> unaccent(${term}) AS dist
      FROM ${spec.table}
      WHERE ${spec.keyExpr} % unaccent(${term})
      ORDER BY ${spec.keyExpr} <-> unaccent(${term})
      LIMIT ${margin}
    ),
    ${spec.rankedCte} AS MATERIALIZED (
      SELECT id, dist, row_number() OVER (ORDER BY dist, id) AS rn FROM ${spec.marginCte}
    ),
    ${spec.boundaryCte} AS MATERIALIZED (
      SELECT (SELECT dist FROM ${spec.rankedCte} WHERE rn = ${spec.cap}) AS bdist,
             (SELECT max(dist) FROM ${spec.marginCte}) AS lastdist,
             (SELECT count(*)::int FROM ${spec.marginCte}) AS n
    ),
    ${spec.tieCte} AS MATERIALIZED (
      SELECT t2.id, b.bdist AS dist FROM ${spec.boundaryCte} b
      CROSS JOIN LATERAL (
        SELECT ${spec.tieIdExpr} AS id FROM ${spec.tieTable}
        WHERE ${spec.tieKeyExpr} <-> unaccent(${term}) = b.bdist
        ORDER BY ${spec.tieIdExpr}
        LIMIT (CASE WHEN b.n = ${margin} AND b.lastdist = b.bdist THEN ${spec.cap} ELSE 0 END)
      ) t2
    ),
    ${spec.selectedCte} AS MATERIALIZED (
      SELECT id FROM (
        SELECT id, dist FROM ${spec.marginCte}
        UNION
        SELECT id, dist FROM ${spec.tieCte}
      ) nearest
      ORDER BY nearest.dist, nearest.id
      LIMIT ${spec.cap}
    )`;
}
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
    exact_margin AS MATERIALIZED (
      SELECT t.id, t.search_doc FROM tracks t
      WHERE t.search_doc @@ websearch_to_tsquery('simple', unaccent(${term}))
      ORDER BY t.id
      LIMIT ${TRACK_CANDIDATE_CAP * 4}
    ),
    exact_cand AS MATERIALIZED (
      SELECT m.id FROM exact_margin m
      ORDER BY ts_rank(m.search_doc, websearch_to_tsquery('simple', unaccent(${term}))) DESC, m.id
      LIMIT ${TRACK_CANDIDATE_CAP}
    ),
    ${trigramCandidateCtes(sql, term, {
      marginCte: sql`title_margin`,
      rankedCte: sql`title_ranked`,
      boundaryCte: sql`title_b`,
      tieCte: sql`title_tie`,
      selectedCte: sql`title_cand`,
      table: sql`tracks t`,
      idExpr: sql`t.id`,
      keyExpr: sql`t.title_key`,
      tieTable: sql`tracks tt`,
      tieIdExpr: sql`tt.id`,
      tieKeyExpr: sql`tt.title_key`,
      cap: TRACK_CANDIDATE_CAP,
    })},
    ${trigramCandidateCtes(sql, term, {
      marginCte: sql`album_margin`,
      rankedCte: sql`album_ranked`,
      boundaryCte: sql`album_b`,
      tieCte: sql`album_tie`,
      selectedCte: sql`album_sel`,
      table: sql`albums al2`,
      idExpr: sql`al2.id`,
      keyExpr: sql`al2.title_key`,
      tieTable: sql`albums alt`,
      tieIdExpr: sql`alt.id`,
      tieKeyExpr: sql`alt.title_key`,
      cap: TRACK_ALBUM_BRANCH_CAP,
    })},
    album_cand AS MATERIALIZED (
      SELECT t.id
      FROM albums al JOIN tracks t ON t.album_id = al.id
      WHERE al.id IN (SELECT id FROM album_sel)
      ORDER BY t.title_key <-> unaccent(${term}), t.id
      LIMIT ${TRACK_CANDIDATE_CAP}
    ),
    ${trigramCandidateCtes(sql, term, {
      marginCte: sql`artist_margin`,
      rankedCte: sql`artist_ranked`,
      boundaryCte: sql`artist_b`,
      tieCte: sql`artist_tie`,
      selectedCte: sql`artist_sel`,
      table: sql`artists a2`,
      idExpr: sql`a2.id`,
      keyExpr: sql`a2.name_key`,
      tieTable: sql`artists at`,
      tieIdExpr: sql`at.id`,
      tieKeyExpr: sql`at.name_key`,
      cap: TRACK_ARTIST_BRANCH_CAP,
    })},
    artist_cand AS MATERIALIZED (
      SELECT ta.track_id AS id
      FROM artist_sel matched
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
           ${albumExternalCoverPresent(sql)} AS has_external_cover,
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
    LEFT JOIN metadata_enrichments me
      ON me.entity_type = 'album' AND me.entity_id = al.id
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
           ${artistImagePresent(sql)} AS has_image,
           p.score, NULL AS sort_value, 1 AS total
    FROM page p
    JOIN artists a ON a.id = p.id
    JOIN LATERAL (
      SELECT count(*)::int AS album_count FROM albums al WHERE al.album_artist_id = a.id
    ) ac ON true
    JOIN LATERAL (
      SELECT count(*)::int AS track_count FROM track_artists ta WHERE ta.artist_id = a.id
    ) tc ON true
    LEFT JOIN metadata_enrichments me
      ON me.entity_type = 'artist' AND me.entity_id = a.id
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
