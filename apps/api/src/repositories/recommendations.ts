import type {
  RecommendationList,
  RecommendationQuery,
  RecommendationRadioQuery,
} from '@berrydisco/contracts';
import type { Sql, SqlFragment } from '@berrydisco/db';
import { assembleRecommendations, FORGOTTEN_AFTER_DAYS, toRecommendationItems } from '../domain/recommendations.js';
import { errors } from '../lib/errors.js';
import { joinFragments } from '../lib/sql.js';
import { getTracksByIds } from './tracks.js';

type Fragment = SqlFragment;

/**
 * Recency weighting for the behavioural signal: `score = Σ exp(-Δt / τ)` with τ = 30 days
 * (ADR-0012). One month is long enough that last week's album still counts and short enough that
 * a phase from two years ago does not dominate the radio fill.
 */
export const PLAY_DECAY_SECONDS = 30 * 24 * 60 * 60;

/** "Nearby release year" for metadata similarity: ±10 years. */
const YEAR_PROXIMITY = 10;

/** How many genres and album artists Discovery treats as the account's taste. */
const DISCOVERY_TOP_SIGNALS = 5;

/**
 * Candidates pulled per behavioural stage before the merge. The seed is excluded and one stage can
 * duplicate another, so asking for exactly `limit` would let a tiny library return a short list
 * even when more rows exist. Capped so the query stays bounded whatever the caller asks for.
 */
function candidateLimit(limit: number): number {
  return Math.min(limit * 2, 100);
}

interface Seed {
  /** Tracks that must never appear: a track seed excludes itself, nothing else is banned. */
  excludeTrackIds: string[];
  /** The seed track whose stored embedding ranks `similar_to`, or null for album/artist seeds. */
  trackId: string | null;
  albumIds: string[];
  artistIds: string[];
  genreIds: string[];
  year: number | null;
}

async function seedFromTrack(sql: Sql, id: string): Promise<Seed> {
  const rows = await sql<
    { album_id: string; genre_id: string | null; year: number | null; album_artist_id: string }[]
  >`
    SELECT t.album_id, t.genre_id, t.year, al.album_artist_id
    FROM tracks t
    JOIN albums al ON al.id = t.album_id
    WHERE t.id = ${id}
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) throw errors.notFound('The requested track does not exist.', { resource: 'track', id });
  const credits = await sql<{ artist_id: string }[]>`
    SELECT artist_id FROM track_artists WHERE track_id = ${id} ORDER BY artist_id
  `;
  return {
    excludeTrackIds: [id],
    trackId: id,
    albumIds: [row.album_id],
    artistIds: [...new Set([row.album_artist_id, ...credits.map((credit) => credit.artist_id)])],
    genreIds: row.genre_id ? [row.genre_id] : [],
    year: row.year,
  };
}

async function seedFromAlbum(sql: Sql, id: string): Promise<Seed> {
  const rows = await sql<{ year: number | null; album_artist_id: string }[]>`
    SELECT year, album_artist_id FROM albums WHERE id = ${id} LIMIT 1
  `;
  const row = rows[0];
  if (!row) throw errors.notFound('The requested album does not exist.', { resource: 'album', id });
  const [genres, credits, trackYear] = await Promise.all([
    // `ORDER BY` before `LIMIT`: without one the "first 8 genres and 16 credited artists" the
    // seed claims would depend on whatever order Postgres happened to produce.
    sql<{ genre_id: string }[]>`
      SELECT DISTINCT genre_id FROM tracks
      WHERE album_id = ${id} AND genre_id IS NOT NULL
      ORDER BY genre_id
      LIMIT 8
    `,
    sql<{ artist_id: string }[]>`
      SELECT DISTINCT ta.artist_id
      FROM track_artists ta
      JOIN tracks t ON t.id = ta.track_id
      WHERE t.album_id = ${id}
      ORDER BY ta.artist_id
      LIMIT 16
    `,
    row.year === null
      ? sql<{ year: number | null }[]>`
          SELECT max(year) AS year FROM tracks WHERE album_id = ${id} AND year IS NOT NULL
        `
      : Promise.resolve([{ year: row.year }]),
  ]);
  return {
    excludeTrackIds: [],
    trackId: null,
    albumIds: [id],
    artistIds: [...new Set([row.album_artist_id, ...credits.map((credit) => credit.artist_id)])],
    genreIds: genres.map((genre) => genre.genre_id),
    year: trackYear[0]?.year ?? null,
  };
}

async function seedFromArtist(sql: Sql, id: string): Promise<Seed> {
  const exists = await sql<{ id: string }[]>`SELECT id FROM artists WHERE id = ${id} LIMIT 1`;
  if (!exists[0]) {
    throw errors.notFound('The requested artist does not exist.', { resource: 'artist', id });
  }
  const owned = sql`
    (al.album_artist_id = ${id} OR EXISTS (
      SELECT 1 FROM track_artists ta WHERE ta.track_id = t.id AND ta.artist_id = ${id}
    ))
  `;
  const [genres, year] = await Promise.all([
    sql<{ genre_id: string }[]>`
      SELECT t.genre_id
      FROM tracks t
      JOIN albums al ON al.id = t.album_id
      WHERE ${owned} AND t.genre_id IS NOT NULL
      GROUP BY t.genre_id
      ORDER BY count(*) DESC, t.genre_id ASC
      LIMIT ${DISCOVERY_TOP_SIGNALS}
    `,
    sql<{ year: number | null }[]>`
      SELECT t.year
      FROM tracks t
      JOIN albums al ON al.id = t.album_id
      WHERE ${owned} AND t.year IS NOT NULL
      GROUP BY t.year
      ORDER BY count(*) DESC, t.year DESC
      LIMIT 1
    `,
  ]);
  return {
    excludeTrackIds: [],
    trackId: null,
    albumIds: [],
    artistIds: [id],
    genreIds: genres.map((genre) => genre.genre_id),
    year: year[0]?.year ?? null,
  };
}

export async function resolveSeed(
  sql: Sql,
  seedType: RecommendationRadioQuery['seedType'],
  seedId: string,
): Promise<Seed> {
  switch (seedType) {
    case 'track':
      return seedFromTrack(sql, seedId);
    case 'album':
      return seedFromAlbum(sql, seedId);
    case 'artist':
      return seedFromArtist(sql, seedId);
  }
}

/**
 * Tracks that resemble the seed. One bounded query: the OR conditions are the similarity
 * predicate, the same expressions order the matches (album first, then album artist, genre, year
 * distance), and the seed track — when there is one — is filtered in SQL so it cannot eat a slot.
 *
 * Audio similarity (ADR-0012 signal 1): for a track seed with a `done` `track_features` row, the
 * matches are ordered first by cosine similarity between the seed embedding and each candidate's
 * embedding (`score DESC NULLS LAST`), then by the metadata ordering, then by id, so the order is
 * deterministic (score, metadata, id). The score is computed in the same query by a LATERAL join
 * over `track_features` keyed on the candidate track, so it is evaluated only for rows the
 * metadata predicate already produced — there is no pgvector index and no scan of every stored
 * embedding. A candidate is scored only when its row is `done` with an embedding from the same
 * analysis window as the seed (`+window<N>s` suffix; rows without the suffix are whole-decode
 * rows and compare only with each other, per the ADR-0012 amendment), and a zero-norm embedding
 * (a silent window) scores NULL instead of dividing by zero. When the seed track has no `done`
 * row, when an album/artist seed has no single track embedding, or for an unscored candidate,
 * the score is NULL for every affected row and the metadata ordering decides — today's behaviour,
 * unchanged in shape and in the `reason` each row carries.
 */
async function similarTrackIds(sql: Sql, seed: Seed, limit: number): Promise<string[]> {
  const conditions: Fragment[] = [];
  const ordering: Fragment[] = [];
  if (seed.albumIds.length > 0) {
    conditions.push(sql`t.album_id IN ${sql(seed.albumIds)}`);
    ordering.push(sql`(t.album_id IN ${sql(seed.albumIds)}) DESC`);
  }
  if (seed.artistIds.length > 0) {
    conditions.push(sql`al.album_artist_id IN ${sql(seed.artistIds)}`);
    ordering.push(sql`(al.album_artist_id IN ${sql(seed.artistIds)}) DESC`);
  }
  if (seed.genreIds.length > 0) {
    conditions.push(sql`t.genre_id IN ${sql(seed.genreIds)}`);
    ordering.push(sql`(t.genre_id IN ${sql(seed.genreIds)}) DESC NULLS LAST`);
  }
  if (seed.year !== null) {
    conditions.push(
      sql`t.year BETWEEN ${seed.year - YEAR_PROXIMITY} AND ${seed.year + YEAR_PROXIMITY}`,
    );
    ordering.push(sql`abs(COALESCE(t.year, ${seed.year}) - ${seed.year}) ASC`);
  }
  if (conditions.length === 0) return [];
  ordering.push(sql`t.title_key ASC`, sql`t.id ASC`);

  const exclusion =
    seed.excludeTrackIds.length > 0 ? sql`t.id NOT IN ${sql(seed.excludeTrackIds)}` : sql`true`;
  const rows = await sql<{ id: string }[]>`
    SELECT t.id
    FROM tracks t
    JOIN albums al ON al.id = t.album_id
    LEFT JOIN LATERAL (
      SELECT f.embedding, f.analyzer_version
      FROM track_features f
      WHERE f.track_id = ${seed.trackId} AND f.status = 'done' AND f.embedding IS NOT NULL
    ) seedf ON true
    LEFT JOIN LATERAL (
      SELECT CASE
        WHEN sum(c.value * s.value) IS NULL
          OR sum(c.value * c.value) = 0
          OR sum(s.value * s.value) = 0
        THEN NULL::float8
        ELSE sum(c.value * s.value)
          / (sqrt(sum(c.value * c.value)) * sqrt(sum(s.value * s.value)))
      END AS cosine
      FROM track_features cand
      CROSS JOIN LATERAL unnest(cand.embedding) WITH ORDINALITY AS c(value, ord)
      JOIN LATERAL unnest(seedf.embedding) WITH ORDINALITY AS s(value, ord) ON s.ord = c.ord
      WHERE cand.track_id = t.id
        AND cand.status = 'done'
        AND cand.embedding IS NOT NULL
        AND COALESCE(substring(cand.analyzer_version FROM 'window[0-9]+s$'), '')
          = COALESCE(substring(seedf.analyzer_version FROM 'window[0-9]+s$'), '')
    ) cos ON true
    WHERE (${joinFragments(sql, conditions, sql` OR `)})
      AND ${exclusion}
    ORDER BY cos.cosine DESC NULLS LAST, ${joinFragments(sql, ordering, sql`, `)}
    LIMIT ${limit}
  `;
  return rows.map((row) => row.id);
}

/**
 * `because_you_play`: tracks with the highest recency-weighted play score, evaluated as of
 * `asOf` (default now) over plays strictly before it. Exported so the offline held-out bench
 * (`scripts/bench-recommendations.ts`) scores this exact query at a past boundary instead of
 * re-implementing it — one source for the score the criterion measures.
 */
export async function mostPlayedTrackIds(
  sql: Sql,
  limit: number,
  asOf: Date = new Date(),
): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    SELECT pe.track_id AS id
    FROM play_events pe
    WHERE pe.started_at < ${asOf}
    GROUP BY pe.track_id
    ORDER BY
      sum(
        exp(-EXTRACT(EPOCH FROM (${asOf}::timestamptz - pe.started_at))::float8 / ${PLAY_DECAY_SECONDS})
      ) DESC,
      max(pe.started_at) DESC,
      pe.track_id ASC
    LIMIT ${limit}
  `;
  return rows.map((row) => row.id);
}

/** `rediscover`: owned but never played, or untouched for `FORGOTTEN_AFTER_DAYS`. */
async function staleTrackIds(sql: Sql, limit: number): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    SELECT t.id
    FROM tracks t
    LEFT JOIN LATERAL (
      SELECT max(pe.started_at) AS last_played_at
      FROM play_events pe
      WHERE pe.track_id = t.id
    ) ps ON true
    WHERE ps.last_played_at IS NULL
       OR ps.last_played_at < now() - (${FORGOTTEN_AFTER_DAYS} * interval '1 day')
    ORDER BY ps.last_played_at ASC NULLS FIRST, t.added_at ASC, t.id ASC
    LIMIT ${limit}
  `;
  return rows.map((row) => row.id);
}

export async function radio(sql: Sql, query: RecommendationRadioQuery): Promise<RecommendationList> {
  const seed = await resolveSeed(sql, query.seedType, query.seedId);
  const fill = candidateLimit(query.limit);
  const [similarIds, playedIds, staleIds] = await Promise.all([
    similarTrackIds(sql, seed, query.limit),
    mostPlayedTrackIds(sql, fill),
    staleTrackIds(sql, fill),
  ]);
  const [similar, played, stale] = await Promise.all([
    getTracksByIds(sql, similarIds),
    getTracksByIds(sql, playedIds),
    getTracksByIds(sql, staleIds),
  ]);
  return {
    items: assembleRecommendations(
      [
        { reason: 'similar_to', tracks: similar },
        { reason: 'because_you_play', tracks: played },
        { reason: 'rediscover', tracks: stale },
      ],
      query.limit,
      seed.excludeTrackIds,
    ),
  };
}

/**
 * High historical play count, no play in the window. Unlike the other surfaces this one does not
 * fall back to the library: an unplayed track is not a forgotten favourite, so an account without
 * qualifying history gets an empty list and the UI says so.
 */
export async function forgottenFavourites(
  sql: Sql,
  query: RecommendationQuery,
): Promise<RecommendationList> {
  const rows = await sql<{ id: string }[]>`
    SELECT t.id
    FROM tracks t
    JOIN LATERAL (
      SELECT count(*)::int AS play_count, max(pe.started_at) AS last_played_at
      FROM play_events pe
      WHERE pe.track_id = t.id
    ) ps ON true
    WHERE ps.play_count > 0
      AND ps.last_played_at < now() - (${FORGOTTEN_AFTER_DAYS} * interval '1 day')
    ORDER BY ps.play_count DESC, ps.last_played_at ASC, t.id ASC
    LIMIT ${query.limit}
  `;
  const tracks = await getTracksByIds(
    sql,
    rows.map((row) => row.id),
  );
  return { items: toRecommendationItems(tracks, 'rediscover', query.limit) };
}

/**
 * Never-played tracks near the account's taste: genres and album artists are ranked by the same
 * decayed play score, a match in either orders ahead of a newer unrelated row, and the newest
 * addition breaks ties. With no play history every row scores equally, so the list degrades to the
 * newest unplayed tracks — the reason the caller must label those `rediscover`, not
 * `because_you_play`, is returned as `hasHistory`.
 */
export async function discoveryMix(
  sql: Sql,
  query: RecommendationQuery,
): Promise<RecommendationList> {
  const [history, rows] = await Promise.all([
    sql<{ has_history: boolean }[]>`SELECT EXISTS (SELECT 1 FROM play_events) AS has_history`,
    sql<{ id: string }[]>`
      WITH top_genres AS (
        SELECT t.genre_id, sum(
          exp(-EXTRACT(EPOCH FROM (now() - pe.started_at))::float8 / ${PLAY_DECAY_SECONDS})
        ) AS score
        FROM play_events pe
        JOIN tracks t ON t.id = pe.track_id
        WHERE t.genre_id IS NOT NULL
        GROUP BY t.genre_id
        ORDER BY score DESC, t.genre_id ASC
        LIMIT ${DISCOVERY_TOP_SIGNALS}
      ), top_artists AS (
        SELECT al.album_artist_id AS artist_id, sum(
          exp(-EXTRACT(EPOCH FROM (now() - pe.started_at))::float8 / ${PLAY_DECAY_SECONDS})
        ) AS score
        FROM play_events pe
        JOIN tracks t ON t.id = pe.track_id
        JOIN albums al ON al.id = t.album_id
        GROUP BY al.album_artist_id
        ORDER BY score DESC, al.album_artist_id ASC
        LIMIT ${DISCOVERY_TOP_SIGNALS}
      )
      SELECT t.id
      FROM tracks t
      JOIN albums al ON al.id = t.album_id
      WHERE NOT EXISTS (SELECT 1 FROM play_events pe WHERE pe.track_id = t.id)
      ORDER BY
        (t.genre_id IN (SELECT genre_id FROM top_genres)) DESC NULLS LAST,
        (al.album_artist_id IN (SELECT artist_id FROM top_artists)) DESC NULLS LAST,
        t.added_at DESC,
        t.id ASC
      LIMIT ${query.limit}
    `,
  ]);
  const tracks = await getTracksByIds(
    sql,
    rows.map((row) => row.id),
  );
  const reason = history[0]?.has_history ? 'because_you_play' : 'rediscover';
  return { items: toRecommendationItems(tracks, reason, query.limit) };
}
