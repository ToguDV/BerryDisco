/**
 * Postgres access for `soulseek_downloads` (migration 0013, ADR-0031). Shared by the API (list,
 * read, create, cancel, confirm, retry) and the worker (every state transition). Explicit column
 * lists only; the mapping to the contract is a pure function.
 */
import type {
  SoulseekDownload,
  SoulseekDownloadStatus,
  SoulseekDownloadWarning,
} from '@berrydisco/contracts';
import { SOULSEEK_ACTIVE_STATUSES } from '@berrydisco/contracts';
import { uuidv7, type Sql, type SqlFragment } from '@berrydisco/db';
import type { NormalizedSoulseekResult } from './normalize.js';

export interface RawSoulseekDownloadRow {
  id: string;
  status: SoulseekDownloadStatus;
  progress: number;
  search_id: string;
  result_id: string;
  username: string;
  remote_filename: string;
  display_filename: string;
  folder: string;
  extension: string;
  size_bytes: number | string | bigint;
  bytes_transferred: number | string | bigint;
  bitrate_kbps: number | null;
  duration_ms: number | null;
  sample_rate_hz: number | null;
  bit_depth: number | null;
  lossless: boolean;
  batch_id: string | null;
  transfer_id: string | null;
  upload_id: string | null;
  import_id: string | null;
  track_id: string | null;
  attempts: number;
  already_in_library: boolean;
  warnings: unknown;
  error_code: string | null;
  error_message: string | null;
  confirmed_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
  finished_at: Date | string | null;
}

function asIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function asNullableIso(value: Date | string | null): string | null {
  return value === null ? null : asIso(value);
}

function decodeWarnings(value: unknown): SoulseekDownloadWarning[] {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const warnings: SoulseekDownloadWarning[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    if (record.code !== 'suspected_lossy_source') continue;
    const message =
      typeof record.message === 'string' && record.message.trim().length > 0
        ? record.message.trim()
        : 'This lossless file looks like it was made from a lossy source.';
    const cutoff =
      typeof record.detectedCutoffHz === 'number' && Number.isFinite(record.detectedCutoffHz)
        ? Math.max(0, Math.round(record.detectedCutoffHz))
        : null;
    warnings.push({ code: 'suspected_lossy_source', message, detectedCutoffHz: cutoff });
  }
  return warnings;
}

export function mapSoulseekDownload(row: RawSoulseekDownloadRow): SoulseekDownload {
  return {
    downloadId: row.id,
    status: row.status,
    progress: Math.min(100, Math.max(0, Math.round(Number(row.progress)))),
    searchId: row.search_id,
    resultId: row.result_id,
    username: row.username,
    filename: row.display_filename,
    folder: row.folder,
    format: row.extension,
    sizeBytes: Number(row.size_bytes),
    bytesTransferred: Number(row.bytes_transferred),
    bitrateKbps: row.bitrate_kbps === null ? null : Number(row.bitrate_kbps),
    durationMs: row.duration_ms === null ? null : Number(row.duration_ms),
    sampleRateHz: row.sample_rate_hz === null ? null : Number(row.sample_rate_hz),
    bitDepth: row.bit_depth === null ? null : Number(row.bit_depth),
    lossless: Boolean(row.lossless),
    warnings: decodeWarnings(row.warnings),
    error:
      row.error_code === null
        ? null
        : {
            code: row.error_code as NonNullable<SoulseekDownload['error']>['code'],
            message: row.error_message ?? 'The download failed.',
          },
    trackId: row.track_id,
    alreadyInLibrary: Boolean(row.already_in_library),
    createdAt: asIso(row.created_at),
    finishedAt: asNullableIso(row.finished_at),
  };
}

const selectSoulseekDownload = (sql: Sql): SqlFragment => sql`
  id, status, progress, search_id, result_id, username, remote_filename, display_filename,
  folder, extension, size_bytes, bytes_transferred, bitrate_kbps, duration_ms, sample_rate_hz,
  bit_depth, lossless, batch_id, transfer_id, upload_id, import_id, track_id, attempts,
  already_in_library, warnings, error_code, error_message, confirmed_at, created_at, updated_at,
  finished_at
`;

export async function getSoulseekDownload(
  sql: Sql,
  id: string,
): Promise<RawSoulseekDownloadRow | null> {
  const rows = await sql<RawSoulseekDownloadRow[]>`
    SELECT ${selectSoulseekDownload(sql)} FROM soulseek_downloads WHERE id = ${id}
  `;
  return rows[0] ?? null;
}

export async function listSoulseekDownloads(
  sql: Sql,
  limit: number,
): Promise<RawSoulseekDownloadRow[]> {
  return sql<RawSoulseekDownloadRow[]>`
    SELECT ${selectSoulseekDownload(sql)}
    FROM soulseek_downloads
    ORDER BY created_at DESC, id DESC
    LIMIT ${limit}
  `;
}

export async function findActiveSoulseekDownloadByResult(
  sql: Sql,
  resultId: string,
): Promise<RawSoulseekDownloadRow | null> {
  const rows = await sql<RawSoulseekDownloadRow[]>`
    SELECT ${selectSoulseekDownload(sql)}
    FROM soulseek_downloads
    WHERE result_id = ${resultId} AND status IN ${sql([...SOULSEEK_ACTIVE_STATUSES])}
    ORDER BY created_at DESC
    LIMIT 1
  `;
  return rows[0] ?? null;
}

export async function countActiveSoulseekDownloads(sql: Sql): Promise<number> {
  const rows = await sql<{ count: number }[]>`
    SELECT count(*)::int AS count
    FROM soulseek_downloads
    WHERE status IN ${sql([...SOULSEEK_ACTIVE_STATUSES])}
  `;
  return Number(rows[0]?.count ?? 0);
}

export interface CreateSoulseekDownloadInput {
  searchId: string;
  result: NormalizedSoulseekResult;
}

export async function createSoulseekDownload(
  sql: Sql,
  input: CreateSoulseekDownloadInput,
): Promise<RawSoulseekDownloadRow> {
  const id = uuidv7();
  const { result } = input;
  const rows = await sql<RawSoulseekDownloadRow[]>`
    INSERT INTO soulseek_downloads (
      id, status, progress, search_id, result_id, username, remote_filename, display_filename,
      folder, extension, size_bytes, bitrate_kbps, duration_ms, sample_rate_hz, bit_depth, lossless
    ) VALUES (
      ${id}, 'queued', 0, ${input.searchId}, ${result.id}, ${result.username},
      ${result.remoteFilename}, ${result.filename}, ${result.folder}, ${result.format},
      ${result.sizeBytes}, ${result.bitrateKbps}, ${result.durationMs}, ${result.sampleRateHz},
      ${result.bitDepth}, ${result.lossless}
    )
    RETURNING ${selectSoulseekDownload(sql)}
  `;
  if (!rows[0]) throw new Error('soulseek_download_not_stored');
  return rows[0];
}

export async function deleteSoulseekDownload(sql: Sql, id: string): Promise<void> {
  await sql`DELETE FROM soulseek_downloads WHERE id = ${id}`;
}

/** Idempotent cancel: an already-cancelled row is returned; a terminal non-cancelled one is not touched. */
export async function cancelSoulseekDownloadRow(
  sql: Sql,
  id: string,
): Promise<RawSoulseekDownloadRow | null> {
  const rows = await sql<RawSoulseekDownloadRow[]>`
    UPDATE soulseek_downloads
    SET status = 'cancelled', finished_at = COALESCE(finished_at, now()), updated_at = now()
    WHERE id = ${id}
      AND status IN ('queued', 'downloading', 'validating', 'awaiting_confirmation', 'cancelled')
    RETURNING ${selectSoulseekDownload(sql)}
  `;
  return rows[0] ?? null;
}

export async function resetSoulseekDownloadForRetry(
  sql: Sql,
  id: string,
): Promise<RawSoulseekDownloadRow | null> {
  const rows = await sql<RawSoulseekDownloadRow[]>`
    UPDATE soulseek_downloads
    SET status = 'queued', progress = 0, bytes_transferred = 0, batch_id = NULL, transfer_id = NULL,
        upload_id = NULL, import_id = NULL, track_id = NULL, already_in_library = false,
        warnings = '[]'::jsonb, error_code = NULL, error_message = NULL, confirmed_at = NULL,
        finished_at = NULL, attempts = attempts + 1, updated_at = now()
    WHERE id = ${id} AND status IN ('failed', 'cancelled')
    RETURNING ${selectSoulseekDownload(sql)}
  `;
  return rows[0] ?? null;
}

export async function confirmSoulseekDownloadRow(
  sql: Sql,
  id: string,
): Promise<RawSoulseekDownloadRow | null> {
  const rows = await sql<RawSoulseekDownloadRow[]>`
    UPDATE soulseek_downloads
    SET status = 'importing', progress = 0, confirmed_at = now(), updated_at = now()
    WHERE id = ${id} AND status = 'awaiting_confirmation'
    RETURNING ${selectSoulseekDownload(sql)}
  `;
  return rows[0] ?? null;
}

export async function revertSoulseekDownloadConfirm(
  sql: Sql,
  id: string,
): Promise<void> {
  await sql`
    UPDATE soulseek_downloads
    SET status = 'awaiting_confirmation', confirmed_at = NULL, updated_at = now()
    WHERE id = ${id} AND status = 'importing' AND upload_id IS NULL
  `;
}
