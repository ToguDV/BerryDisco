import type { PlaybackEvent } from '@berrydisco/contracts';
import type { Sql } from '@berrydisco/db';
import { uuidv7 } from '@berrydisco/db';
import { errors } from '../lib/errors.js';

export async function recordPlaybackEvents(
  sql: Sql,
  events: PlaybackEvent[],
): Promise<{ accepted: number; duplicates: number }> {
  let accepted = 0;
  let duplicates = 0;

  for (const event of events) {
    const track = await sql<{ id: string }[]>`
      SELECT id FROM tracks WHERE id = ${event.trackId} LIMIT 1
    `;
    if (!track[0]) {
      duplicates += 1;
      continue;
    }
    const inserted = await sql<{ id: string }[]>`
      INSERT INTO play_events
        (id, event_id, device_id, track_id, started_at, ms_played, position_ms, completed, source)
      VALUES (
        ${uuidv7()}, ${event.eventId}, ${event.deviceId}, ${event.trackId},
        ${new Date(event.startedAt)}, ${event.msPlayed}, ${event.positionMs ?? null}, ${event.completed}, ${event.source}
      )
      ON CONFLICT (device_id, event_id) DO NOTHING
      RETURNING id
    `;
    if (inserted[0]) accepted += 1;
    else duplicates += 1;
  }

  return { accepted, duplicates };
}

export async function statsForServer(sql: Sql): Promise<{
  trackCount: number;
  albumCount: number;
  artistCount: number;
  genreCount: number;
  playlistCount: number;
  collectionCount: number;
  playEventCount: number;
  addedLast7Days: number;
  totalDurationMs: number;
  totalFileSizeBytes: number;
  featuresAnalyzedCount: number;
  featuresPendingCount: number;
  featuresFailedCount: number;
  lastPlaybackAt: string | null;
}> {
  const rows = await sql<{
    track_count: number;
    album_count: number;
    artist_count: number;
    genre_count: number;
    playlist_count: number;
    collection_count: number;
    play_event_count: number;
    added_last_7_days: number;
    total_duration_ms: string | number;
    total_file_size_bytes: string | number;
    features_analyzed_count: number;
    features_failed_count: number;
    last_playback_at: Date | string | null;
  }[]>`
    SELECT
      (SELECT count(*)::int FROM tracks) AS track_count,
      (SELECT count(*)::int FROM albums WHERE EXISTS (
        SELECT 1 FROM tracks t WHERE t.album_id = albums.id
      )) AS album_count,
      (SELECT count(*)::int FROM artists a WHERE EXISTS (
        SELECT 1 FROM track_artists ta WHERE ta.artist_id = a.id
      ) OR EXISTS (
        SELECT 1 FROM albums al WHERE al.album_artist_id = a.id
      )) AS artist_count,
      (SELECT count(*)::int FROM genres g WHERE EXISTS (
        SELECT 1 FROM tracks t WHERE t.genre_id = g.id
      )) AS genre_count,
      (SELECT count(*)::int FROM playlists) AS playlist_count,
      (SELECT count(*)::int FROM collections) AS collection_count,
      (SELECT count(*)::int FROM play_events) AS play_event_count,
      (SELECT count(*)::int FROM tracks WHERE added_at > now() - interval '7 days') AS added_last_7_days,
      (SELECT COALESCE(sum(duration_ms), 0)::bigint FROM tracks) AS total_duration_ms,
      (SELECT COALESCE(sum(file_size), 0)::bigint FROM tracks) AS total_file_size_bytes,
      (SELECT count(*)::int FROM track_features WHERE status = 'done') AS features_analyzed_count,
      -- Terminal failures only: a failed row with attempts left (FEATURES_MAX_ATTEMPTS = 3 in
      -- apps/worker/src/features/analyze.ts) is retryable and counts as pending below, so the
      -- three counters always sum to trackCount and pending never hides work still to come.
      (SELECT count(*)::int FROM track_features WHERE status = 'failed' AND attempts >= 3) AS features_failed_count,
      (SELECT max(started_at) FROM play_events) AS last_playback_at
  `;
  const row = rows[0];
  if (!row) throw errors.internal('Stats query returned no rows');
  return {
    trackCount: Number(row.track_count),
    albumCount: Number(row.album_count),
    artistCount: Number(row.artist_count),
    genreCount: Number(row.genre_count),
    playlistCount: Number(row.playlist_count),
    collectionCount: Number(row.collection_count),
    playEventCount: Number(row.play_event_count),
    addedLast7Days: Number(row.added_last_7_days),
    totalDurationMs: Number(row.total_duration_ms),
    totalFileSizeBytes: Number(row.total_file_size_bytes),
    featuresAnalyzedCount: Number(row.features_analyzed_count),
    featuresFailedCount: Number(row.features_failed_count),
    // Derived rather than counted, so the three counters always sum to trackCount even while a
    // backfill job is between its row write and the next read.
    featuresPendingCount:
      Number(row.track_count) -
      Number(row.features_analyzed_count) -
      Number(row.features_failed_count),
    lastPlaybackAt: row.last_playback_at
      ? new Date(row.last_playback_at).toISOString()
      : null,
  };
}
