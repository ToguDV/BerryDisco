/**
 * `tags.write` job handler (ADR-0015).
 *
 * The HTTP request commits the index and enqueues this job; the file is written
 * here, off the request path. The revision recorded at PATCH time is compared
 * again before the rename, so a slow write can never overwrite a newer edit.
 */
import { stat } from 'node:fs/promises';
import type { Sql } from '@berrydisco/db';
import { resolveLibraryPath, sha256File } from '@berrydisco/fs';
import type { WorkerContext } from './import.js';
import {
  normaliseValues,
  TagWriteUnsupported,
  type TagValues,
} from './tags/plan.js';
import { classifyFileError, TagWriteError, writeTagsAtomic } from './tags/write.js';

export const TAG_WRITE_STALE_MS = 10 * 60 * 1000;

/**
 * How often the reaper runs (ADR-0015 §4). The ADR bounds a lost `tags.write` to "more than ten
 * minutes old", so the sweep has to be much shorter than `TAG_WRITE_STALE_MS` for the bound to
 * hold: with a one-minute cadence a row is re-sent at eleven minutes worst case. It is deliberately
 * separate from the six-hourly `library.gc` sweep.
 */
export const TAG_WRITE_REAP_INTERVAL_MS = 60 * 1000;

export type TagWriteOutcome =
  | 'written'
  | 'superseded'
  | 'skipped'
  | 'unsupported'
  | 'failed';

interface TrackTagRow {
  id: string;
  file_path: string;
  sha256: string;
  tag_write_status: string;
  tag_write_revision: number;
  title: string;
  track_no: number;
  disc_no: number;
  year: number | null;
  album_title: string;
  album_artist_name: string;
  genre_name: string | null;
  artists: unknown;
}

async function loadTrack(sql: Sql, trackId: string): Promise<TrackTagRow | null> {
  const rows = await sql<TrackTagRow[]>`
    SELECT t.id, t.file_path, t.sha256, t.tag_write_status, t.tag_write_revision,
           t.title, t.track_no, t.disc_no, t.year,
           al.title AS album_title, aa.name AS album_artist_name, g.name AS genre_name,
           COALESCE((
             SELECT json_agg(a.name ORDER BY ta.position, a.name)
             FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
             WHERE ta.track_id = t.id
           ), '[]'::json) AS artists
    FROM tracks t
    JOIN albums al ON al.id = t.album_id
    JOIN artists aa ON aa.id = al.album_artist_id
    LEFT JOIN genres g ON g.id = t.genre_id
    WHERE t.id = ${trackId}
  `;
  return rows[0] ?? null;
}

function valuesFor(row: TrackTagRow): TagValues {
  const credits =
    Array.isArray(row.artists) && row.artists.length > 0
      ? (row.artists as string[])
      : [row.album_artist_name];
  return normaliseValues({
    title: row.title,
    artists: credits,
    albumArtist: row.album_artist_name,
    album: row.album_title,
    year: row.year,
    trackNo: row.track_no,
    discNo: row.disc_no,
    genre: row.genre_name,
  });
}

async function setStatus(
  sql: Sql,
  trackId: string,
  status: 'pending' | 'failed' | 'unsupported',
  code: string | null,
): Promise<void> {
  await sql`
    UPDATE tracks
    SET tag_write_status = ${status}, tag_write_error = ${code},
        tag_write_sha256 = NULL, tag_write_claimed_at = NULL
    WHERE id = ${trackId}
  `;
}

export async function writeTrackTags(
  ctx: WorkerContext,
  trackId: string,
  revision: number,
  retryCount: number,
  retryLimit: number,
): Promise<TagWriteOutcome> {
  // Claim the row. `tag_write_status = 'written'` means a newer or equal job has
  // already produced these bytes, and `tag_write_revision > revision` means a
  // newer edit is queued behind a newer job.
  const claimed = await ctx.sql<{ id: string }[]>`
    UPDATE tracks
    SET tag_write_status = 'running', tag_write_error = NULL, tag_write_claimed_at = now()
    WHERE id = ${trackId}
      AND tag_write_status IN ('pending', 'failed', 'none')
      AND tag_write_revision <= ${revision}
    RETURNING id
  `;
  if (!claimed[0]) return 'skipped';

  const row = await loadTrack(ctx.sql, trackId);
  if (!row) return 'skipped';

  let path: string;
  try {
    path = await resolveLibraryPath(ctx.libraryRoot, row.file_path);
  } catch {
    await setStatus(ctx.sql, trackId, 'failed', 'file_missing');
    return 'failed';
  }

  const values = valuesFor(row);
  const previousSha = row.sha256;
  let outcome: TagWriteOutcome = 'written';

  try {
    const result = await writeTagsAtomic({
      path,
      values,
      beforeCommit: async ({ sha256 }) => {
        if (sha256 === previousSha) return;
        const taken = await ctx.sql<{ id: string }[]>`
          SELECT id FROM tracks WHERE sha256 = ${sha256} AND id <> ${trackId}
          UNION ALL
          SELECT track_id AS id FROM track_content_hashes
          WHERE sha256 = ${sha256} AND track_id <> ${trackId}
          LIMIT 1
        `;
        if (taken[0]) {
          throw new TagWriteError(
            'duplicate_content',
            false,
            'The rewritten file would collide with another track.',
          );
        }
        const intent = await ctx.sql<{ id: string }[]>`
          UPDATE tracks SET tag_write_sha256 = ${sha256}, tag_write_claimed_at = now()
          WHERE id = ${trackId} AND tag_write_revision = ${revision}
          RETURNING id
        `;
        if (!intent[0]) {
          throw new TagWriteError(
            'superseded',
            true,
            'A newer tag edit arrived while the file was being written.',
          );
        }
      },
    });

    const committed = await ctx.sql.begin(async (tx) => {
      const updated = await tx<{ tag_write_status: string }[]>`
        UPDATE tracks SET
          sha256 = ${result.sha256},
          file_size = ${result.sizeBytes},
          tag_write_status = CASE WHEN tag_write_revision = ${revision} THEN 'written' ELSE 'pending' END,
          tag_write_error = NULL,
          tag_write_sha256 = NULL,
          tag_write_at = now(),
          updated_at = now()
        WHERE id = ${trackId} AND sha256 = ${previousSha}
        RETURNING tag_write_status
      `;
      if (!updated[0]) return null;
      // The previous digest stays resolvable so a pre-edit copy is still
      // recognised as this track (ADR-0015 §3).
      if (previousSha !== result.sha256) {
        await tx`
          INSERT INTO track_content_hashes (sha256, track_id)
          VALUES (${previousSha}, ${trackId})
          ON CONFLICT (sha256) DO UPDATE
            SET track_id = EXCLUDED.track_id, superseded_at = now()
        `;
      }
      await tx`DELETE FROM track_content_hashes WHERE sha256 = ${result.sha256}`;
      return updated[0].tag_write_status;
    });

    // `pending` means a newer revision is queued; `null` means a concurrent write
    // of the same bytes already committed. Either way this job is done.
    if (committed !== 'written') outcome = 'superseded';
    ctx.logger.info(
      { trackId, revision, sha256: result.sha256, bytes: result.sizeBytes, outcome },
      'tags.write finished',
    );
    return outcome;
  } catch (error) {
    if (error instanceof TagWriteUnsupported) {
      await setStatus(ctx.sql, trackId, 'unsupported', error.code);
      ctx.logger.info({ trackId, code: error.code }, 'tags.write unsupported');
      return 'unsupported';
    }
    const failure = classifyFileError(error);
    const exhausted = retryCount + 1 >= retryLimit;
    if (!failure.retryable || exhausted) {
      await setStatus(ctx.sql, trackId, 'failed', failure.code);
      ctx.logger.warn(
        { trackId, code: failure.code, err: error, retryCount },
        'tags.write failed',
      );
      return 'failed';
    }
    await ctx.sql`
      UPDATE tracks
      SET tag_write_status = 'pending', tag_write_error = ${failure.code},
          tag_write_sha256 = NULL
      WHERE id = ${trackId} AND tag_write_revision = ${revision}
    `;
    ctx.logger.warn({ trackId, code: failure.code, retryCount }, 'tags.write will retry');
    throw error;
  }
}

export interface StaleTagWrites {
  requeued: { trackId: string; revision: number }[];
  adopted: number;
  reverted: number;
  failed: number;
}

interface StaleRow {
  id: string;
  file_path: string;
  sha256: string;
  tag_write_status: string;
  tag_write_revision: number;
  tag_write_sha256: string | null;
}

/**
 * Re-queues edits whose job never ran (enqueue failure, worker crash) and
 * resolves the one crash window this design cannot close: the file was renamed
 * but the digest update did not commit. `tag_write_sha256` records what the
 * in-flight write was about to produce, so the file itself says which side won.
 */
export async function reapTagWrites(ctx: WorkerContext): Promise<StaleTagWrites> {
  const result: StaleTagWrites = { requeued: [], adopted: 0, reverted: 0, failed: 0 };
  const rows = await ctx.sql<StaleRow[]>`
    SELECT id, file_path, sha256, tag_write_status, tag_write_revision, tag_write_sha256
    FROM tracks
    WHERE (
      tag_write_status = 'pending'
      AND updated_at < now() - make_interval(secs => ${TAG_WRITE_STALE_MS / 1000})
    ) OR (
      tag_write_status = 'running'
      AND (tag_write_claimed_at IS NULL
           OR tag_write_claimed_at < now() - make_interval(secs => ${TAG_WRITE_STALE_MS / 1000}))
    )
    ORDER BY updated_at
    LIMIT 200
  `;

  for (const row of rows) {
    if (row.tag_write_status === 'running' && row.tag_write_sha256) {
      let actual: string | null = null;
      try {
        const path = await resolveLibraryPath(ctx.libraryRoot, row.file_path);
        actual = await sha256File(path);
        if (actual === row.tag_write_sha256) {
          const info = await stat(path);
          await ctx.sql.begin(async (tx) => {
            await tx`
              UPDATE tracks SET
                sha256 = ${actual}, file_size = ${info.size}, tag_write_status = 'written',
                tag_write_error = NULL, tag_write_sha256 = NULL, tag_write_at = now(),
                updated_at = now()
              WHERE id = ${row.id} AND sha256 = ${row.sha256}
            `;
            if (row.sha256 !== actual) {
              await tx`
                INSERT INTO track_content_hashes (sha256, track_id)
                VALUES (${row.sha256}, ${row.id})
                ON CONFLICT (sha256) DO UPDATE
                  SET track_id = EXCLUDED.track_id, superseded_at = now()
              `;
            }
            await tx`DELETE FROM track_content_hashes WHERE sha256 = ${actual}`;
          });
          result.adopted += 1;
          continue;
        }
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') {
          await setStatus(ctx.sql, row.id, 'failed', 'file_missing');
          result.failed += 1;
          continue;
        }
      }
      if (actual !== row.sha256) {
        await setStatus(ctx.sql, row.id, 'failed', 'unknown_content');
        result.failed += 1;
        continue;
      }
      result.reverted += 1;
    }
    await ctx.sql`
      UPDATE tracks
      SET tag_write_status = 'pending', tag_write_sha256 = NULL, tag_write_claimed_at = NULL
      WHERE id = ${row.id} AND tag_write_status IN ('pending', 'running')
    `;
    result.requeued.push({ trackId: row.id, revision: row.tag_write_revision });
  }

  if (rows.length > 0) ctx.logger.info(result, 'tags.write reaper finished');
  return result;
}
