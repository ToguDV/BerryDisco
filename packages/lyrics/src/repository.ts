/**
 * Lyrics cache repository (ADR-0032). `track_lyrics` holds one cached answer per track: the
 * provider, its id when it has one, the instrumental flag, plain text and the raw LRC text.
 * `track_lyrics_attempts` holds the retry policy for failed lookups: `not_found` suppresses a new
 * fetch for 30 days, `unavailable` for 15 minutes. Both tables reference `tracks(id)` with
 * `ON DELETE CASCADE`, so deleting or rescanning a track removes its cache and attempt rows with
 * no orphan sweep.
 */
import type { Sql, Tx } from '@berrydisco/db';
import type { LyricsResult, LyricsSource, LyricsSourceTrack } from './providers.js';

export type LyricsAttemptOutcome = 'not_found' | 'unavailable';

export const LYRICS_NOT_FOUND_RETRY_MS = 30 * 24 * 60 * 60 * 1000;
export const LYRICS_UNAVAILABLE_RETRY_MS = 15 * 60 * 1000;

export function lyricsAttemptRetryMs(outcome: LyricsAttemptOutcome): number {
  return outcome === 'not_found' ? LYRICS_NOT_FOUND_RETRY_MS : LYRICS_UNAVAILABLE_RETRY_MS;
}

export function isLyricsAttemptFresh(
  outcome: LyricsAttemptOutcome,
  attemptedAt: Date | string,
  now: Date = new Date(),
): boolean {
  const attempted = attemptedAt instanceof Date ? attemptedAt : new Date(attemptedAt);
  if (Number.isNaN(attempted.getTime())) return false;
  return now.getTime() - attempted.getTime() < lyricsAttemptRetryMs(outcome);
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export interface StoredLyrics {
  trackId: string;
  source: LyricsSource;
  providerId: number | null;
  instrumental: boolean;
  plainLyrics: string | null;
  syncedLyrics: string | null;
  fetchedAt: string;
}

interface StoredLyricsRow {
  track_id: string;
  source: string;
  provider_id: number | null;
  instrumental: boolean;
  plain_lyrics: string | null;
  synced_lyrics: string | null;
  fetched_at: Date | string;
}

export async function getTrackLyrics(sql: Sql, trackId: string): Promise<StoredLyrics | null> {
  const rows = await sql<StoredLyricsRow[]>`
    SELECT track_id, source, provider_id, instrumental, plain_lyrics, synced_lyrics, fetched_at
    FROM track_lyrics
    WHERE track_id = ${trackId}
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) return null;
  if (row.source !== 'lrclib' && row.source !== 'lyricsovh') return null;
  return {
    trackId: row.track_id,
    source: row.source,
    providerId: typeof row.provider_id === 'number' ? row.provider_id : null,
    instrumental: row.instrumental === true,
    plainLyrics: row.plain_lyrics,
    syncedLyrics: row.synced_lyrics,
    fetchedAt: toIso(row.fetched_at),
  };
}

export interface LyricsAttempt {
  outcome: LyricsAttemptOutcome;
  attemptedAt: string;
}

export async function getTrackLyricsAttempt(
  sql: Sql,
  trackId: string,
): Promise<LyricsAttempt | null> {
  const rows = await sql<{ outcome: string; attempted_at: Date | string }[]>`
    SELECT outcome, attempted_at
    FROM track_lyrics_attempts
    WHERE track_id = ${trackId}
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) return null;
  if (row.outcome !== 'not_found' && row.outcome !== 'unavailable') return null;
  return { outcome: row.outcome, attemptedAt: toIso(row.attempted_at) };
}

/**
 * Locks the track row for the rest of the transaction. The share lock conflicts with DELETE, so
 * a concurrent track deletion either commits first (returns false, nothing is written) or waits
 * until the lyrics row commits and then removes it through the foreign key.
 */
async function lockTrack(tx: Tx, trackId: string): Promise<boolean> {
  const rows = await tx<{ id: string }[]>`
    SELECT id FROM tracks WHERE id = ${trackId} FOR KEY SHARE
  `;
  return rows.length > 0;
}

export async function storeTrackLyricsIfTrackExists(
  sql: Sql,
  trackId: string,
  result: LyricsResult,
  fetchedAt: Date = new Date(),
): Promise<boolean> {
  return sql.begin(async (tx) => {
    if (!(await lockTrack(tx, trackId))) return false;
    await tx`
      INSERT INTO track_lyrics
        (track_id, source, provider_id, instrumental, plain_lyrics, synced_lyrics, fetched_at)
      VALUES (
        ${trackId}, ${result.source}, ${result.providerId}, ${result.instrumental},
        ${result.plainLyrics}, ${result.syncedLyrics}, ${fetchedAt}
      )
      ON CONFLICT (track_id) DO UPDATE SET
        source = EXCLUDED.source,
        provider_id = EXCLUDED.provider_id,
        instrumental = EXCLUDED.instrumental,
        plain_lyrics = EXCLUDED.plain_lyrics,
        synced_lyrics = EXCLUDED.synced_lyrics,
        fetched_at = EXCLUDED.fetched_at
    `;
    return true;
  });
}

/** Records the latest failed lookup outcome for a track; false when the track no longer exists. */
export async function recordLyricsAttempt(
  sql: Sql,
  trackId: string,
  outcome: LyricsAttemptOutcome,
  attemptedAt: Date = new Date(),
): Promise<boolean> {
  return sql.begin(async (tx) => {
    if (!(await lockTrack(tx, trackId))) return false;
    await tx`
      INSERT INTO track_lyrics_attempts (track_id, outcome, attempted_at)
      VALUES (${trackId}, ${outcome}, ${attemptedAt})
      ON CONFLICT (track_id) DO UPDATE SET
        outcome = EXCLUDED.outcome,
        attempted_at = EXCLUDED.attempted_at
    `;
    return true;
  });
}

export async function clearLyricsAttempt(sql: Sql | Tx, trackId: string): Promise<void> {
  await sql`DELETE FROM track_lyrics_attempts WHERE track_id = ${trackId}`;
}

interface LyricsSourceRow {
  title: string;
  artist: string;
  duration_ms: number | null;
}

/**
 * What a lyrics lookup is allowed to send: the track's stored title, its credited artist (album
 * artist fallback, the same identity `Track.artists` exposes) and its duration. No album title,
 * ISRC, path or id leaves the server.
 */
export async function getLyricsSource(
  sql: Sql,
  trackId: string,
): Promise<LyricsSourceTrack | null> {
  const rows = await sql<LyricsSourceRow[]>`
    SELECT t.title,
           COALESCE((
             SELECT a.name
             FROM track_artists ta
             JOIN artists a ON a.id = ta.artist_id
             WHERE ta.track_id = t.id
             ORDER BY ta.position, a.name
             LIMIT 1
           ), aa.name) AS artist,
           t.duration_ms
    FROM tracks t
    JOIN albums al ON al.id = t.album_id
    JOIN artists aa ON aa.id = al.album_artist_id
    WHERE t.id = ${trackId}
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) return null;
  return {
    title: row.title,
    artist: row.artist,
    durationMs: typeof row.duration_ms === 'number' && row.duration_ms > 0 ? row.duration_ms : 0,
  };
}
