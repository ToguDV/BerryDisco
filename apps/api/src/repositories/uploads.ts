import { CHUNK_SIZE_BYTES, type ImportJob, type ImportWarning, type UploadSession } from '@berrydisco/contracts';
import type { Sql, SqlFragment } from '@berrydisco/db';
import { jsonValue, uuidv7 } from '@berrydisco/db';
import { errors } from '../lib/errors.js';
import { iso, requiredIso } from '../lib/time.js';

interface RawUploadRow {
  id: string;
  status: string;
  original_filename: string;
  declared_size: number | string | bigint;
  bytes_received: number | string | bigint;
  content_type: string | null;
  sha256_declared: string | null;
  sha256_actual: string | null;
  chunk_size: number;
  chunk_count: number;
  album_hint: unknown;
  created_at: Date | string;
  expires_at: Date | string;
  completed_at: Date | string | null;
  duplicate_track_id: string | null;
  error_code: string | null;
}

export interface UploadRecord extends RawUploadRow {
  receivedChunks: number[];
}

/**
 * An upload session without its chunk list. The chunk write path validates every
 * request against this row and never reads `receivedChunks`, so it must not pay
 * for the chunk query: one statement, not two, on the hottest route in the API.
 */
export type UploadState = RawUploadRow;

async function chunksFor(sql: Sql, uploadId: string): Promise<number[]> {
  const rows = await sql<{ idx: number }[]>`
    SELECT idx FROM upload_chunks WHERE upload_id = ${uploadId} ORDER BY idx ASC
  `;
  return rows.map((row) => row.idx);
}

export async function getUploadState(sql: Sql, id: string): Promise<UploadState | null> {
  const rows = await sql<RawUploadRow[]>`
    SELECT id, status, original_filename, declared_size, bytes_received, content_type,
           sha256_declared, sha256_actual, chunk_size, chunk_count, album_hint,
           created_at, expires_at, completed_at, duplicate_track_id, error_code
    FROM uploads WHERE id = ${id}
  `;
  return rows[0] ?? null;
}

/** The session plus the resume list `GET /uploads/{id}` and `/complete` need. */
export async function getUploadRecord(sql: Sql, id: string): Promise<UploadRecord | null> {
  const row = await getUploadState(sql, id);
  if (!row) return null;
  return { ...row, receivedChunks: await chunksFor(sql, id) };
}

export function mapUploadSession(row: UploadRecord): UploadSession {
  return {
    uploadId: row.id,
    status: row.status as UploadSession['status'],
    chunkSizeBytes: CHUNK_SIZE_BYTES,
    chunkCount: row.chunk_count,
    receivedBytes: Number(row.bytes_received),
    receivedChunks: row.receivedChunks,
    alreadyExists: Boolean(row.duplicate_track_id),
    existingTrackId: row.duplicate_track_id,
    sha256: row.sha256_declared,
    createdAt: requiredIso(row.created_at),
    expiresAt: requiredIso(row.expires_at),
  };
}

export async function createUploadRecord(
  sql: Sql,
  input: {
    id?: string;
    filename: string;
    sizeBytes: number;
    contentType?: string | null;
    sha256?: string | null;
    albumHint?: unknown;
    chunkCount: number;
    status?: string;
    duplicateTrackId?: string | null;
  },
): Promise<UploadRecord> {
  const id = input.id ?? uuidv7();
  const chunkSize = 8_388_608;
  await sql`
    INSERT INTO uploads
      (id, status, original_filename, declared_size, content_type, sha256_declared,
       chunk_size, chunk_count, album_hint, expires_at, duplicate_track_id)
    VALUES (
      ${id}, ${input.status ?? 'open'}, ${input.filename}, ${input.sizeBytes},
      ${input.contentType ?? null}, ${input.sha256 ?? null}, ${chunkSize}, ${input.chunkCount},
      ${input.albumHint ? sql.json(jsonValue(input.albumHint)) : null},
      now() + interval '48 hours', ${input.duplicateTrackId ?? null}
    )
  `;
  const row = await getUploadState(sql, id);
  if (!row) throw errors.internal('Upload session was not stored');
  // A session created by this call has no chunks: the resume list is empty by
  // construction, so the chunk query is not worth a round trip.
  return { ...row, receivedChunks: [] };
}

export async function markUploadExpired(sql: Sql, id: string): Promise<void> {
  await sql`UPDATE uploads SET status = 'expired' WHERE id = ${id} AND status = 'open'`;
}

export async function markUploadCancelled(sql: Sql, id: string): Promise<void> {
  await sql`UPDATE uploads SET status = 'cancelled' WHERE id = ${id} AND status = 'open'`;
}

export async function markUploadCompleted(
  sql: Sql,
  id: string,
  sha256Actual: string,
  duplicateTrackId: string | null,
): Promise<void> {
  await sql`
    UPDATE uploads
    SET status = 'completed', sha256_actual = ${sha256Actual}, completed_at = now(),
        duplicate_track_id = ${duplicateTrackId}
    WHERE id = ${id}
  `;
}

/**
 * Undo the completion `markUploadCompleted` committed when the `import.upload`
 * send failed (audit 2026-12-20 PERSIST-A2). A chunk session goes back to
 * `open` so the client's retry with the same Idempotency-Key completes it; a
 * one-shot `POST /imports` session is `cancelled` because it has no resumable
 * identity and the caller removes its staged file. Without this the upload was
 * `completed` with an import job that nothing would ever run, and every retry
 * answered 409 `upload_already_completed`.
 */
export async function resetUploadCompletion(
  sql: Sql,
  id: string,
  status: 'open' | 'cancelled',
): Promise<void> {
  await sql`
    UPDATE uploads
    SET status = ${status}, completed_at = NULL
    WHERE id = ${id} AND status = 'completed'
  `;
}

/**
 * Run `work` inside one transaction on a connection the caller already owns.
 *
 * `sql.begin()` takes a fresh connection from the pool. Inside `withIdempotency`
 * the request already holds its connection for the key's advisory lock and
 * overlapping same-key deliveries each hold one, so asking the pool for a second
 * one is how a pool of `DATABASE_POOL_MAX` connections starves; `reserve()`'s
 * connection does not expose `begin()`, hence the explicit statements. The
 * callback must do all its SQL on `sql` (the connection it was given).
 */
export async function inTransaction<T>(sql: Sql, work: () => Promise<T>): Promise<T> {
  await sql.unsafe('BEGIN');
  try {
    const result = await work();
    await sql.unsafe('COMMIT');
    return result;
  } catch (error) {
    await sql.unsafe('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

export type ChunkWriteOutcome =
  | { outcome: 'stored'; bytesReceived: number }
  | { outcome: 'existing-identical' }
  | { outcome: 'existing-different' };

interface ChunkWriteRow {
  stored: boolean;
  bytes_received: string | number | null;
  existing_sha256: string | null;
  existing_size: number | null;
}

/**
 * Record one chunk in a single statement.
 *
 * The previous shape cost a chunk write seven statements — the session SELECT and its
 * chunk list, a chunk SELECT, a duplicate SELECT inside `recordChunk`, the INSERT, a
 * `sum(size)` over every chunk of the session and an UPDATE — and the `sum(size)` made
 * a session O(chunks²): 500 files of 6 chunks is ~29 000 statements. Here the INSERT
 * and the counter bump are one statement (so a crash cannot leave a stored chunk that
 * `bytes_received` does not know about), the counter is incremental instead of a
 * re-aggregation, and the same round trip reports the digest already stored for this
 * index, which is what a retried index has to be compared against. Nothing about
 * `bytes_received` depends on the number of chunks.
 */
export async function storeChunk(
  sql: Sql,
  uploadId: string,
  index: number,
  size: number,
  sha256: string,
): Promise<ChunkWriteOutcome> {
  const rows = await sql<ChunkWriteRow[]>`
    WITH inserted AS (
      INSERT INTO upload_chunks (upload_id, idx, size, sha256)
      VALUES (${uploadId}, ${index}, ${size}, ${sha256})
      ON CONFLICT (upload_id, idx) DO NOTHING
      RETURNING size
    ), bumped AS (
      UPDATE uploads
      SET bytes_received = bytes_received + COALESCE((SELECT size FROM inserted), 0),
          expires_at = now() + interval '48 hours'
      WHERE id = ${uploadId} AND EXISTS (SELECT 1 FROM inserted)
      RETURNING bytes_received
    )
    SELECT (SELECT size FROM inserted) IS NOT NULL AS stored,
           (SELECT bytes_received FROM bumped) AS bytes_received,
           (SELECT sha256 FROM upload_chunks
             WHERE upload_id = ${uploadId} AND idx = ${index}) AS existing_sha256,
           (SELECT size FROM upload_chunks
             WHERE upload_id = ${uploadId} AND idx = ${index}) AS existing_size
  `;
  const row = rows[0];
  if (!row) throw errors.internal('Chunk write returned no row');
  if (row.stored) return { outcome: 'stored', bytesReceived: Number(row.bytes_received) };

  // A conflicting row that this statement's snapshot cannot see was committed by a
  // concurrent writer of the same index while `ON CONFLICT` waited for it. One more
  // statement takes a fresh snapshot; without it a retried index could be answered
  // `chunk_mismatch` although the bytes are identical.
  const existing =
    row.existing_sha256 === null
      ? (
          await sql<{ sha256: string; size: number }[]>`
            SELECT sha256, size FROM upload_chunks WHERE upload_id = ${uploadId} AND idx = ${index}
          `
        )[0]
      : { sha256: row.existing_sha256, size: Number(row.existing_size) };
  if (!existing) return { outcome: 'existing-different' };
  return existing.sha256 === sha256 && Number(existing.size) === size
    ? { outcome: 'existing-identical' }
    : { outcome: 'existing-different' };
}

export interface RawImportRow {
  id: string;
  upload_id: string | null;
  status: string;
  progress: number;
  track_id: string | null;
  warnings: ImportWarning[];
  error_code: string | null;
  error_message: string | null;
  created_at: Date | string;
  started_at: Date | string | null;
  finished_at: Date | string | null;
  attempts: number;
}

/** Explicit column list (AGENTS.md §5): `SELECT *` would follow a schema change silently. */
const selectImportJob = (sql: Sql): SqlFragment => sql`
  id, upload_id, status, progress, track_id, warnings, error_code, error_message,
  created_at, started_at, finished_at, attempts
`;

export function mapImportJob(row: RawImportRow): ImportJob {
  return {
    importId: row.id,
    uploadId: row.upload_id,
    status: row.status as ImportJob['status'],
    progress: row.progress,
    trackId: row.track_id,
    warnings: row.warnings ?? [],
    error: row.error_code
      ? { code: row.error_code as NonNullable<ImportJob['error']>['code'], message: row.error_message ?? 'Import failed.' }
      : null,
    createdAt: requiredIso(row.created_at),
    startedAt: iso(row.started_at),
    finishedAt: iso(row.finished_at),
  };
}

export async function createImportJob(
  sql: Sql,
  uploadId: string | null,
): Promise<RawImportRow> {
  const id = uuidv7();
  const rows = await sql<RawImportRow[]>`
    INSERT INTO import_jobs (id, upload_id, status, progress)
    VALUES (${id}, ${uploadId}, 'queued', 0)
    RETURNING ${selectImportJob(sql)}
  `;
  if (!rows[0]) throw errors.internal('Import job was not stored');
  return rows[0];
}

export async function getImportJob(sql: Sql, id: string): Promise<ImportJob | null> {
  const rows = await sql<RawImportRow[]>`
    SELECT ${selectImportJob(sql)} FROM import_jobs WHERE id = ${id}
  `;
  return rows[0] ? mapImportJob(rows[0]) : null;
}

/**
 * Every requested import state, in the order the ids were asked for.
 *
 * One statement for the whole batch: `GET /imports?ids=` replaces one
 * `GET /imports/{id}` per importing row, and a loop of N queries would only move
 * the cost from the network to the database. The SQL sort (`id`) makes the reply
 * deterministic; the map back onto `ids` is what puts the jobs in request order,
 * the same way `getTracksByIds` does. An id with no row is simply absent.
 */
export async function listImportJobs(sql: Sql, ids: readonly string[]): Promise<ImportJob[]> {
  if (ids.length === 0) return [];
  const rows = await sql<RawImportRow[]>`
    SELECT ${selectImportJob(sql)} FROM import_jobs WHERE id IN ${sql([...ids])} ORDER BY id ASC
  `;
  const byId = new Map(rows.map((row) => [row.id, mapImportJob(row)]));
  return ids
    .map((id) => byId.get(id))
    .filter((job): job is ImportJob => Boolean(job));
}

export async function markImportRunning(sql: Sql, id: string): Promise<void> {
  await sql`
    UPDATE import_jobs
    SET status = 'running', progress = GREATEST(progress, 5), started_at = COALESCE(started_at, now()),
        attempts = attempts + 1
    WHERE id = ${id}
  `;
}

export async function updateImportProgress(sql: Sql, id: string, progress: number): Promise<void> {
  await sql`
    UPDATE import_jobs SET progress = ${Math.min(99, Math.max(0, progress))}
    WHERE id = ${id} AND status = 'running'
  `;
}

export async function finishImportJob(
  sql: Sql,
  id: string,
  input: {
    status: 'succeeded' | 'failed' | 'partial';
    trackId?: string | null;
    warnings?: ImportWarning[];
    errorCode?: string | null;
    errorMessage?: string | null;
  },
): Promise<void> {
  await sql`
    UPDATE import_jobs
    SET status = ${input.status},
        progress = ${input.status === 'failed' ? 100 : 100},
        track_id = ${input.trackId ?? null},
        warnings = ${sql.json(input.warnings ?? [])},
        error_code = ${input.errorCode ?? null},
        error_message = ${input.errorMessage ?? null},
        finished_at = now()
    WHERE id = ${id}
  `;
}

/** Open sessions that have not expired: the basis of the 64-at-once cap (API.md §11). */
export async function countOpenUploadSessions(sql: Sql): Promise<number> {
  const rows = await sql<{ count: number }[]>`
    SELECT count(*)::int AS count FROM uploads WHERE status = 'open' AND expires_at > now()
  `;
  return Number(rows[0]?.count ?? 0);
}
