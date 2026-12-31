import type {
  AlbumStat,
  ArtistStat,
  PlaybackResume,
  PlaybackResumeQuery,
  StatsQuery,
  TrackStat,
} from '@berrydisco/contracts';
import type { Sql, SqlFragment } from '@berrydisco/db';
import { joinFragments } from '../lib/sql.js';
import { albumExternalCoverPresent, artistImagePresent } from './browse.js';

type Fragment = SqlFragment;

/**
 * `stats.detail` aggregates (`GET /server/stats/*`) and multi-device resume
 * (`GET /server/playback`). Everything here is derived from the append-only
 * `play_events` table at read time — there are no counter columns to drift,
 * the same rule `Track.playCount` already follows.
 */

export interface StatsWindow {
  from: string | null;
  to: string | null;
}

function windowOf(query: StatsQuery): StatsWindow {
  return {
    from: query.from ? new Date(query.from).toISOString() : null,
    to: query.to ? new Date(query.to).toISOString() : null,
  };
}

/** `[from, to)` over event starts; both bounds optional. */
function windowCondition(sql: Sql, query: StatsWindow, alias: 'pe' = 'pe'): Fragment {
  const conditions: Fragment[] = [];
  if (query.from) {
    conditions.push(
      alias === 'pe'
        ? sql`pe.started_at >= ${new Date(query.from)}`
        : sql`started_at >= ${new Date(query.from)}`,
    );
  }
  if (query.to) {
    conditions.push(
      alias === 'pe'
        ? sql`pe.started_at < ${new Date(query.to)}`
        : sql`started_at < ${new Date(query.to)}`,
    );
  }
  return conditions.length ? joinFragments(sql, conditions, sql`AND`) : sql`TRUE`;
}

function sortColumn(sql: Sql, sort: StatsQuery['sort']): Fragment {
  switch (sort) {
    case 'lastPlayedAt':
      return sql`agg.last_played_at`;
    case 'totalMsPlayed':
      return sql`agg.total_ms_played`;
    default:
      return sql`agg.play_count`;
  }
}

interface TrackAggRow {
  track_id: string;
  title: string;
  album_id: string;
  album_title: string;
  album_artist_id: string;
  album_artist_name: string;
  play_count: number;
  last_played_at: Date | string;
  total_ms_played: string | number;
  completed_count: number;
  has_cover: boolean;
  has_external_cover: boolean;
}

function mapTrackStat(row: TrackAggRow): TrackStat {
  return {
    trackId: row.track_id,
    title: row.title,
    albumId: row.album_id,
    albumTitle: row.album_title,
    albumArtistId: row.album_artist_id,
    albumArtistName: row.album_artist_name,
    playCount: Number(row.play_count),
    lastPlayedAt: new Date(row.last_played_at).toISOString(),
    totalMsPlayed: Number(row.total_ms_played),
    completedCount: Number(row.completed_count),
    hasCover: Boolean(row.has_cover),
    hasExternalCover: Boolean(row.has_external_cover),
  };
}

export async function trackStats(
  sql: Sql,
  query: StatsQuery,
): Promise<{ items: TrackStat[] } & StatsWindow> {
  const window = windowOf(query);
  const rows = await sql<TrackAggRow[]>`
    WITH agg AS (
      SELECT
        pe.track_id AS id,
        count(*)::int AS play_count,
        max(pe.started_at) AS last_played_at,
        COALESCE(sum(pe.ms_played), 0)::bigint AS total_ms_played,
        count(*) FILTER (WHERE pe.completed)::int AS completed_count
      FROM play_events pe
      WHERE ${windowCondition(sql, window)}
      GROUP BY pe.track_id
    )
    SELECT
      t.id AS track_id, t.title,
      al.id AS album_id, al.title AS album_title,
      aa.id AS album_artist_id, aa.name AS album_artist_name,
      agg.play_count, agg.last_played_at, agg.total_ms_played, agg.completed_count,
      (al.cover_sha256 IS NOT NULL) AS has_cover,
      ${albumExternalCoverPresent(sql)} AS has_external_cover
    FROM agg
    JOIN tracks t ON t.id = agg.id
    JOIN albums al ON al.id = t.album_id
    JOIN artists aa ON aa.id = al.album_artist_id
    LEFT JOIN metadata_enrichments me
      ON me.entity_type = 'album' AND me.entity_id = al.id
    ORDER BY ${sortColumn(sql, query.sort)} DESC, t.id ASC
    LIMIT ${query.limit}
  `;
  return { items: rows.map(mapTrackStat), ...window };
}

interface AlbumAggRow {
  album_id: string;
  title: string;
  album_artist_id: string;
  album_artist_name: string;
  play_count: number;
  last_played_at: Date | string;
  total_ms_played: string | number;
  completed_count: number;
  played_track_count: number;
  has_cover: boolean;
  has_external_cover: boolean;
}

export async function albumStats(
  sql: Sql,
  query: StatsQuery,
): Promise<{ items: AlbumStat[] } & StatsWindow> {
  const window = windowOf(query);
  const rows = await sql<AlbumAggRow[]>`
    WITH agg AS (
      SELECT
        t.album_id AS id,
        count(*)::int AS play_count,
        max(pe.started_at) AS last_played_at,
        COALESCE(sum(pe.ms_played), 0)::bigint AS total_ms_played,
        count(*) FILTER (WHERE pe.completed)::int AS completed_count,
        count(DISTINCT pe.track_id)::int AS played_track_count
      FROM play_events pe
      JOIN tracks t ON t.id = pe.track_id
      WHERE ${windowCondition(sql, window)}
      GROUP BY t.album_id
    )
    SELECT
      al.id AS album_id, al.title,
      aa.id AS album_artist_id, aa.name AS album_artist_name,
      agg.play_count, agg.last_played_at, agg.total_ms_played,
      agg.completed_count, agg.played_track_count,
      (al.cover_sha256 IS NOT NULL) AS has_cover,
      ${albumExternalCoverPresent(sql)} AS has_external_cover
    FROM agg
    JOIN albums al ON al.id = agg.id
    JOIN artists aa ON aa.id = al.album_artist_id
    LEFT JOIN metadata_enrichments me
      ON me.entity_type = 'album' AND me.entity_id = al.id
    ORDER BY ${sortColumn(sql, query.sort)} DESC, al.id ASC
    LIMIT ${query.limit}
  `;
  return {
    items: rows.map((row) => ({
      albumId: row.album_id,
      title: row.title,
      albumArtistId: row.album_artist_id,
      albumArtistName: row.album_artist_name,
      playCount: Number(row.play_count),
      lastPlayedAt: new Date(row.last_played_at).toISOString(),
      totalMsPlayed: Number(row.total_ms_played),
      completedCount: Number(row.completed_count),
      playedTrackCount: Number(row.played_track_count),
      hasCover: Boolean(row.has_cover),
      hasExternalCover: Boolean(row.has_external_cover),
    })),
    ...window,
  };
}

/**
 * Artist identity for stats: the credited performer (`track_artists`), the
 * same identity `Track.artists` exposes, falling back to the album artist when
 * a track has no credit. A play on a twice-credited track counts for both.
 */
const creditedArtists = (sql: Sql, window: StatsWindow) => sql`
  WITH window_events AS (
    SELECT pe.track_id, pe.ms_played, pe.completed, pe.started_at
    FROM play_events pe
    WHERE ${windowCondition(sql, window)}
  ),
  credited AS (
    SELECT we.track_id, ta.artist_id, we.ms_played, we.completed, we.started_at
    FROM window_events we
    JOIN track_artists ta ON ta.track_id = we.track_id
    UNION ALL
    SELECT we.track_id, al.album_artist_id, we.ms_played, we.completed, we.started_at
    FROM window_events we
    JOIN tracks t ON t.id = we.track_id
    JOIN albums al ON al.id = t.album_id
    WHERE NOT EXISTS (
      SELECT 1 FROM track_artists ta2 WHERE ta2.track_id = we.track_id
    )
  )
`;

interface ArtistAggRow {
  artist_id: string;
  name: string;
  play_count: number;
  last_played_at: Date | string;
  total_ms_played: string | number;
  completed_count: number;
  played_track_count: number;
  has_image: boolean;
}

export async function artistStats(
  sql: Sql,
  query: StatsQuery,
): Promise<{ items: ArtistStat[] } & StatsWindow> {
  const window = windowOf(query);
  const rows = await sql<ArtistAggRow[]>`
    ${creditedArtists(sql, window)},
    agg AS (
      SELECT
        artist_id AS id,
        count(*)::int AS play_count,
        max(started_at) AS last_played_at,
        COALESCE(sum(ms_played), 0)::bigint AS total_ms_played,
        count(*) FILTER (WHERE completed)::int AS completed_count,
        count(DISTINCT track_id)::int AS played_track_count
      FROM credited
      GROUP BY artist_id
    )
    SELECT
      a.id AS artist_id, a.name,
      agg.play_count, agg.last_played_at, agg.total_ms_played,
      agg.completed_count, agg.played_track_count,
      ${artistImagePresent(sql)} AS has_image
    FROM agg
    JOIN artists a ON a.id = agg.id
    LEFT JOIN metadata_enrichments me
      ON me.entity_type = 'artist' AND me.entity_id = a.id
    ORDER BY ${sortColumn(sql, query.sort)} DESC, a.id ASC
    LIMIT ${query.limit}
  `;
  return {
    items: rows.map((row) => ({
      artistId: row.artist_id,
      name: row.name,
      playCount: Number(row.play_count),
      lastPlayedAt: new Date(row.last_played_at).toISOString(),
      totalMsPlayed: Number(row.total_ms_played),
      completedCount: Number(row.completed_count),
      playedTrackCount: Number(row.played_track_count),
      hasImage: Boolean(row.has_image),
    })),
    ...window,
  };
}

export interface YearInReviewData {
  year: number;
  from: string;
  to: string;
  playCount: number;
  totalMsPlayed: number;
  completedCount: number;
  uniqueTrackCount: number;
  uniqueAlbumCount: number;
  uniqueArtistCount: number;
  firstPlayedAt: string | null;
  lastPlayedAt: string | null;
  byMonth: { month: number; playCount: number; totalMsPlayed: number }[];
  topTracks: TrackStat[];
}

export async function yearInReviewStats(sql: Sql, year: number): Promise<YearInReviewData> {
  const from = new Date(Date.UTC(year, 0, 1));
  const to = new Date(Date.UTC(year + 1, 0, 1));
  const window: StatsWindow = { from: from.toISOString(), to: to.toISOString() };

  const totals = await sql<
    {
      play_count: number;
      total_ms_played: string | number;
      completed_count: number;
      unique_track_count: number;
      unique_album_count: number;
      first_played_at: Date | string | null;
      last_played_at: Date | string | null;
    }[]
  >`
    SELECT
      count(pe.id)::int AS play_count,
      COALESCE(sum(pe.ms_played), 0)::bigint AS total_ms_played,
      count(*) FILTER (WHERE pe.completed)::int AS completed_count,
      count(DISTINCT pe.track_id)::int AS unique_track_count,
      count(DISTINCT t.album_id)::int AS unique_album_count,
      min(pe.started_at) AS first_played_at,
      max(pe.started_at) AS last_played_at
    FROM play_events pe
    JOIN tracks t ON t.id = pe.track_id
    WHERE ${windowCondition(sql, window)}
  `;
  const row = totals[0];

  const artistRows = await sql<{ unique_artist_count: number }[]>`
    ${creditedArtists(sql, window)}
    SELECT count(DISTINCT artist_id)::int AS unique_artist_count FROM credited
  `;

  const months = await sql<
    { month: number; play_count: number; total_ms_played: string | number }[]
  >`
    SELECT
      m.month::int AS month,
      COALESCE(a.play_count, 0)::int AS play_count,
      COALESCE(a.total_ms_played, 0)::bigint AS total_ms_played
    FROM generate_series(1, 12) AS m(month)
    LEFT JOIN (
      SELECT
        extract(month FROM (pe.started_at AT TIME ZONE 'UTC'))::int AS month,
        count(*)::int AS play_count,
        sum(pe.ms_played)::bigint AS total_ms_played
      FROM play_events pe
      WHERE ${windowCondition(sql, window)}
      GROUP BY extract(month FROM (pe.started_at AT TIME ZONE 'UTC'))
    ) a ON a.month = m.month
    ORDER BY m.month ASC
  `;

  const top = await trackStats(sql, {
    ...(window.from ? { from: window.from } : {}),
    ...(window.to ? { to: window.to } : {}),
    sort: 'playCount',
    limit: 10,
  });

  return {
    year,
    from: from.toISOString(),
    to: to.toISOString(),
    playCount: Number(row?.play_count ?? 0),
    totalMsPlayed: Number(row?.total_ms_played ?? 0),
    completedCount: Number(row?.completed_count ?? 0),
    uniqueTrackCount: Number(row?.unique_track_count ?? 0),
    uniqueAlbumCount: Number(row?.unique_album_count ?? 0),
    uniqueArtistCount: Number(artistRows[0]?.unique_artist_count ?? 0),
    firstPlayedAt: row?.first_played_at ? new Date(row.first_played_at).toISOString() : null,
    lastPlayedAt: row?.last_played_at ? new Date(row.last_played_at).toISOString() : null,
    byMonth: months.map((m) => ({
      month: Number(m.month),
      playCount: Number(m.play_count),
      totalMsPlayed: Number(m.total_ms_played),
    })),
    topTracks: top.items,
  };
}

interface ResumeRow {
  device_id: string;
  track_id: string;
  position_ms: number;
  ms_played: number;
  completed: boolean;
  started_at: Date | string;
  received_at: Date | string;
  source: string;
}

/**
 * Latest event per `(deviceId, trackId)`, newest first. Ties on the client
 * clock (`startedAt`) break on the server receive time and then the row id,
 * so the answer is deterministic even for two events in the same second.
 */
export async function playbackResume(
  sql: Sql,
  query: PlaybackResumeQuery,
): Promise<PlaybackResume[]> {
  const conditions: Fragment[] = [];
  if (query.deviceId) conditions.push(sql`pe.device_id = ${query.deviceId}`);
  if (query.trackId) conditions.push(sql`pe.track_id = ${query.trackId}`);
  const where =
    conditions.length > 0 ? sql`WHERE ${joinFragments(sql, conditions, sql`AND`)}` : sql``;

  const rows = await sql<ResumeRow[]>`
    WITH latest AS (
      SELECT DISTINCT ON (pe.device_id, pe.track_id)
        pe.device_id, pe.track_id, pe.position_ms, pe.ms_played,
        pe.completed, pe.started_at, pe.received_at, pe.source
      FROM play_events pe
      ${where}
      ORDER BY pe.device_id, pe.track_id, pe.started_at DESC, pe.received_at DESC, pe.id DESC
    )
    SELECT
      device_id, track_id,
      COALESCE(position_ms, ms_played)::int AS position_ms,
      ms_played, completed, started_at, received_at, source
    FROM latest
    ORDER BY started_at DESC, received_at DESC, device_id ASC, track_id ASC
    LIMIT ${query.limit}
  `;
  return rows.map((row) => ({
    deviceId: row.device_id,
    trackId: row.track_id,
    positionMs: Number(row.position_ms),
    msPlayed: Number(row.ms_played),
    completed: row.completed,
    startedAt: new Date(row.started_at).toISOString(),
    receivedAt: new Date(row.received_at).toISOString(),
    source: row.source as PlaybackResume['source'],
  }));
}
