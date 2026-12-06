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

async function chunksFor(sql: Sql, uploadId: string): Promise<number[]> {
  const rows = await sql<{ idx: number }[]>`
    SELECT idx FROM upload_chunks WHERE upload_id = ${uploadId} ORDER BY idx ASC
  `;
  return rows.map((row) => row.idx);
}

export async function getUploadRecord(sql: Sql, id: string): Promise<UploadRecord | null> {
  const rows = await sql<RawUploadRow[]>`
    SELECT id, status, original_filename, declared_size, bytes_received, content_type,
           sha256_declared, sha256_actual, chunk_size, chunk_count, album_hint,
           created_at, expires_at, completed_at, duplicate_track_id, error_code
    FROM uploads WHERE id = ${id}
  `;
  const row = rows[0];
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
  const row = await getUploadRecord(sql, id);
  if (!row) throw errors.internal('Upload session was not stored');
  return row;
}

export async function touchUpload(sql: Sql, id: string, bytesReceived: number): Promise<void> {
  await sql`
    UPDATE uploads
    SET bytes_received = ${bytesReceived}, expires_at = now() + interval '48 hours'
    WHERE id = ${id}
  `;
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

export async function recordChunk(
  sql: Sql,
  uploadId: string,
  index: number,
  size: number,
  sha256: string,
): Promise<'stored' | 'existing-identical' | 'existing-different'> {
  const existing = await sql<{ sha256: string; size: number }[]>`
    SELECT sha256, size FROM upload_chunks WHERE upload_id = ${uploadId} AND idx = ${index}
  `;
  if (existing[0]) {
    return existing[0].sha256 === sha256 && Number(existing[0].size) === size
      ? 'existing-identical'
      : 'existing-different';
  }
  await sql`
    INSERT INTO upload_chunks (upload_id, idx, size, sha256)
    VALUES (${uploadId}, ${index}, ${size}, ${sha256})
    ON CONFLICT (upload_id, idx) DO NOTHING
  `;
  const rows = await sql<{ size: string | number }[]>`
    SELECT COALESCE(sum(size), 0) AS size FROM upload_chunks WHERE upload_id = ${uploadId}
  `;
  await touchUpload(sql, uploadId, Number(rows[0]?.size ?? 0));
  return 'stored';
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
  await sql`
    INSERT INTO import_jobs (id, upload_id, status, progress)
    VALUES (${id}, ${uploadId}, 'queued', 0)
  `;
  const rows = await sql<RawImportRow[]>`
    SELECT ${selectImportJob(sql)} FROM import_jobs WHERE id = ${id}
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
