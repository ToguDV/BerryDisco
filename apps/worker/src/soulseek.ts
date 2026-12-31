/**
 * Soulseek download worker pipeline (ADR-0031).
 *
 * `soulseek_downloads` holds the durable state; slskd is only asked to fetch a file and report
 * its transfer. This module advances one row per call (and all active rows on a two-second
 * sweep):
 *
 *   queued -> downloading -> validating -> [awaiting_confirmation] -> importing -> succeeded
 *                                              |                        |
 *                                              +--- failed / cancelled  +--- failed
 *
 * Validation reuses `detectAudio`, `preflightTrackLimits` and `ensureImportableAudio` (ADR-0025)
 * before a file is allowed into the import pipeline. A suspicious lossless file is held in
 * `awaiting_confirmation` with an advisory warning; a confirmed file is turned into a synthetic
 * `uploads` row + `import.upload` job, so indexing, FLAC repair, dedupe, metadata and enrichment
 * run through the exact same path as a client upload. A rejected file leaves no track behind.
 */
import { open, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { copyFile, unlink } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import type { AppConfig } from '@berrydisco/config';
import { soulseekStagingDir } from '@berrydisco/config';
import type { SoulseekDownloadWarning } from '@berrydisco/contracts';
import { findTrackIdByContentHash, QUEUES, uuidv7, type Sql } from '@berrydisco/db';
import {
  detectAudio,
  extensionOf,
  sanitizeDisplayFilename,
  sha256File,
  UnsupportedCodecError,
} from '@berrydisco/fs';
import {
  getSoulseekDownload,
  SoulseekUnavailableError,
  type RawSoulseekDownloadRow,
  type SlskdTransfer,
  type SoulseekClient,
} from '@berrydisco/soulseek';
import type { WorkerContext } from './import.js';
import { DamagedFileError, ensureImportableAudio, IntegrityUnavailableError } from './audio-integrity.js';
import { preflightTrackLimits } from './metadata.js';
import { detectSuspectedLossySource } from './lossy-detector.js';

export const SOULSEEK_SWEEP_INTERVAL_MS = 2_000;
export const SOULSEEK_CONFIRMATION_TTL_MS = 48 * 60 * 60 * 1000;
const TRANSFER_MISSING_GRACE_MS = 10 * 60 * 1000;
const VALIDATING_FILE_GRACE_MS = 5 * 60 * 1000;
const SUSPECTED_LOSSY_MESSAGE = 'This lossless file looks like it was made from a lossy source.';

type DownloadStatus = RawSoulseekDownloadRow['status'];
type DownloadErrorCode = NonNullable<
  import('@berrydisco/contracts').SoulseekDownload['error']
>['code'];

interface TransitionPatch {
  progress?: number;
  bytesTransferred?: number;
  batchId?: string;
  transferId?: string;
  uploadId?: string;
  importId?: string;
  trackId?: string;
  alreadyInLibrary?: boolean;
  warnings?: SoulseekDownloadWarning[];
  errorCode?: DownloadErrorCode;
  errorMessage?: string;
}

const SELECT_COLUMNS = (sql: Sql) => sql`
  id, status, progress, search_id, result_id, username, remote_filename, display_filename,
  folder, extension, size_bytes, bytes_transferred, bitrate_kbps, duration_ms, sample_rate_hz,
  bit_depth, lossless, batch_id, transfer_id, upload_id, import_id, track_id, attempts,
  already_in_library, warnings, error_code, error_message, confirmed_at, created_at, updated_at,
  finished_at
`;

interface ImportJobRow {
  status: string;
  progress: number;
  track_id: string | null;
  error_code: string | null;
  error_message: string | null;
}

function clampProgress(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}

function errorMessageForFailure(reason: string | undefined): string {
  switch (reason) {
    case 'peer_offline':
      return 'The peer is offline.';
    case 'rejected':
      return 'The peer rejected the download.';
    case 'duplicate':
      return 'The companion already has this download.';
    default:
      return 'The peer could not accept the download.';
  }
}

function failureMessageForState(state: string): string {
  if (state.includes('Cancelled')) return 'The download was cancelled.';
  if (state.includes('TimedOut')) return 'The download timed out.';
  if (state.includes('Rejected')) return 'The peer rejected the download.';
  return 'The download failed.';
}

async function transition(
  ctx: WorkerContext,
  id: string,
  from: DownloadStatus,
  to: DownloadStatus,
  patch: TransitionPatch = {},
): Promise<RawSoulseekDownloadRow | null> {
  const terminal = to === 'succeeded' || to === 'failed' || to === 'cancelled';
  const warningsJson = patch.warnings === undefined ? null : ctx.sql.json(patch.warnings as never);
  const progress = patch.progress === undefined ? null : clampProgress(patch.progress);
  const bytes = patch.bytesTransferred === undefined ? null : Math.max(0, Math.trunc(patch.bytesTransferred));
  const rows = await ctx.sql<RawSoulseekDownloadRow[]>`
    UPDATE soulseek_downloads SET
      status = ${to},
      progress = COALESCE(${progress}::integer, progress),
      bytes_transferred = COALESCE(${bytes}::bigint, bytes_transferred),
      batch_id = COALESCE(${patch.batchId ?? null}::uuid, batch_id),
      transfer_id = COALESCE(${patch.transferId ?? null}::uuid, transfer_id),
      upload_id = COALESCE(${patch.uploadId ?? null}::uuid, upload_id),
      import_id = COALESCE(${patch.importId ?? null}::uuid, import_id),
      track_id = COALESCE(${patch.trackId ?? null}::uuid, track_id),
      already_in_library = COALESCE(${patch.alreadyInLibrary ?? null}::boolean, already_in_library),
      warnings = COALESCE(${warningsJson}::jsonb, warnings),
      error_code = CASE WHEN ${to} = 'failed' THEN ${patch.errorCode ?? 'internal_error'} ELSE error_code END,
      error_message = CASE WHEN ${to} = 'failed' THEN ${patch.errorMessage ?? 'The download failed.'} ELSE error_message END,
      updated_at = now(),
      finished_at = CASE WHEN ${terminal} THEN now() ELSE finished_at END
    WHERE id = ${id} AND status = ${from}
    RETURNING ${SELECT_COLUMNS(ctx.sql)}
  `;
  return rows[0] ?? null;
}

function stagingDirectory(ctx: WorkerContext, downloadId: string): string {
  return join(soulseekStagingDir(ctx.config), downloadId);
}

function stagedAudioPath(ctx: WorkerContext, row: RawSoulseekDownloadRow): string {
  return join(stagingDirectory(ctx, row.id), `source.${row.extension}`);
}

async function cleanStaging(ctx: WorkerContext, downloadId: string): Promise<void> {
  await rm(stagingDirectory(ctx, downloadId), { recursive: true, force: true }).catch(() => undefined);
}

async function failDownload(
  ctx: WorkerContext,
  row: RawSoulseekDownloadRow,
  code: DownloadErrorCode,
  message: string,
  from: DownloadStatus = row.status,
): Promise<void> {
  await cleanStaging(ctx, row.id);
  await transition(ctx, row.id, from, 'failed', { errorCode: code, errorMessage: message });
}

function uploadFilenameFor(row: RawSoulseekDownloadRow): string {
  const sanitized = sanitizeDisplayFilename(row.display_filename || `track.${row.extension}`);
  return extensionOf(sanitized) === row.extension
    ? sanitized
    : `${sanitized.replace(/\.[^./\\]*$/, '')}.${row.extension}`;
}

async function readHeader(path: string, bytes = 4096): Promise<Buffer> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function moveFile(source: string, destination: string): Promise<void> {
  try {
    await rename(source, destination);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    await copyFile(source, destination);
    await unlink(source);
  }
}

async function findTransfer(
  client: SoulseekClient,
  batchId: string,
): Promise<SlskdTransfer | null> {
  const transfers = await client.listDownloads();
  return transfers.find((transfer) => transfer.batchId === batchId) ?? null;
}

async function enqueueSyntheticImport(
  ctx: WorkerContext,
  row: RawSoulseekDownloadRow,
  from: DownloadStatus,
  sourcePath: string,
  sha256: string,
  sizeBytes: number,
): Promise<void> {
  // Dedupe before creating an upload row: a downloaded file that matches a known digest succeeds
  // with that track and writes no second file into the library (P1, `tracks.sha256` unique).
  const existingTrackId = await findTrackIdByContentHash(ctx.sql, sha256);
  if (existingTrackId) {
    await cleanStaging(ctx, row.id);
    await transition(ctx, row.id, from, 'succeeded', {
      progress: 100,
      trackId: existingTrackId,
      alreadyInLibrary: true,
    });
    return;
  }

  const uploadId = uuidv7();
  const importId = uuidv7();
  const uploadDir = join(ctx.inboxRoot, uploadId);
  await mkdir(uploadDir, { recursive: true, mode: 0o750 });
  const partPath = join(uploadDir, '0.part');
  try {
    await moveFile(sourcePath, partPath);
  } catch (error) {
    await cleanStaging(ctx, row.id);
    await failDownload(ctx, row, 'import_failed', 'The validated file could not be staged for import.', from);
    ctx.logger.warn({ downloadId: row.id, err: error }, 'soulseek import staging failed');
    return;
  }
  await cleanStaging(ctx, row.id);

  let createdUpload = false;
  try {
    await ctx.sql.begin(async (tx) => {
      const txSql = tx as unknown as Sql;
      const updated = await txSql<{ id: string }[]>`
        UPDATE soulseek_downloads
        SET status = 'importing', progress = 0, upload_id = ${uploadId}, import_id = ${importId},
            updated_at = now()
        WHERE id = ${row.id} AND status = ${from}
        RETURNING id
      `;
      if (!updated[0]) throw new Error('soulseek_state_changed');
      await txSql`
        INSERT INTO uploads (
          id, status, original_filename, declared_size, content_type, chunk_size, chunk_count,
          bytes_received, sha256_declared, sha256_actual, expires_at, completed_at
        ) VALUES (
          ${uploadId}, 'completed', ${uploadFilenameFor(row)}, ${sizeBytes}, NULL,
          ${8_388_608}, 1, ${sizeBytes}, ${sha256}, ${sha256},
          now() + interval '48 hours', now()
        )
      `;
      await txSql`
        INSERT INTO import_jobs (id, upload_id, status, progress)
        VALUES (${importId}, ${uploadId}, 'queued', 0)
      `;
      createdUpload = true;
    });
  } catch (error) {
    await rm(uploadDir, { recursive: true, force: true }).catch(() => undefined);
    await cleanStaging(ctx, row.id);
    if (error instanceof Error && error.message === 'soulseek_state_changed') return;
    ctx.logger.warn({ downloadId: row.id, err: error }, 'soulseek import row staging failed');
    await failDownload(ctx, row, 'internal_error', 'The import could not be prepared.', from);
    return;
  }
  if (!createdUpload) return;

  try {
    if (!ctx.enqueue) throw new Error('enqueue_unavailable');
    await ctx.enqueue(QUEUES.importUpload, { importId, uploadId });
  } catch (error) {
    ctx.logger.error({ downloadId: row.id, importId, err: error }, 'soulseek import enqueue failed');
    await ctx.sql`
      UPDATE import_jobs SET status = 'failed', progress = 100, error_code = 'import_failed',
        error_message = 'The import job could not be queued.', finished_at = now()
      WHERE id = ${importId}
    `;
    await rm(uploadDir, { recursive: true, force: true }).catch(() => undefined);
    await transition(ctx, row.id, 'importing', 'failed', {
      errorCode: 'internal_error',
      errorMessage: 'The import job could not be queued.',
    });
  }
}

interface ValidatedFile {
  sha256: string;
  sizeBytes: number;
  detected: ReturnType<typeof detectAudio>;
}

async function validateStagedFile(
  ctx: WorkerContext,
  row: RawSoulseekDownloadRow,
  path: string,
): Promise<{ outcome: 'ok'; file: ValidatedFile } | { outcome: 'failed'; code: DownloadErrorCode; message: string }> {
  const filename = uploadFilenameFor(row);
  try {
    const header = await readHeader(path);
    const detected = detectAudio(filename, header, {
      allowTranscodeCodecs: ctx.config.TRANSCODE_ENABLED,
    });
    await preflightTrackLimits(path, ctx.config.maxTrackDurationSec);
    const importable = await ensureImportableAudio({
      source: path,
      container: detected.container,
      codec: detected.codec,
      binary: ctx.config.ffmpegPath || 'ffmpeg',
      threads: ctx.config.MEDIA_THREADS,
      maxDurationSec: ctx.config.maxTrackDurationSec,
    });
    if (importable.repaired) {
      await rm(path, { force: true });
      await rename(importable.path, path);
    }
    return {
      outcome: 'ok',
      file: { sha256: importable.sha256, sizeBytes: importable.size, detected },
    };
  } catch (error) {
    if (error instanceof UnsupportedCodecError) {
      return { outcome: 'failed', code: 'unsupported_codec', message: error.message };
    }
    if (error instanceof DamagedFileError) {
      return {
        outcome: 'failed',
        code: 'file_damaged',
        message: 'The downloaded file is damaged and could not be repaired.',
      };
    }
    if (error instanceof IntegrityUnavailableError) {
      return {
        outcome: 'failed',
        code: 'import_failed',
        message: 'The downloaded file could not be validated.',
      };
    }
    if (error instanceof Error) {
      if (error.message === 'track_too_long') {
        return { outcome: 'failed', code: 'track_too_long', message: 'The track exceeds limits.maxTrackDurationSec.' };
      }
      if (error.message === 'sample_rate_too_high') {
        return { outcome: 'failed', code: 'sample_rate_too_high', message: 'The sample rate exceeds 768 kHz.' };
      }
      if (error.message === 'channels_unsupported') {
        return { outcome: 'failed', code: 'channels_unsupported', message: 'The track has more than 8 channels.' };
      }
      if (error.message === 'parse_timeout') {
        return { outcome: 'failed', code: 'import_failed', message: 'Reading the file metadata timed out.' };
      }
    }
    return { outcome: 'failed', code: 'import_failed', message: 'The file could not be validated.' };
  }
}

async function handleValidating(ctx: WorkerContext, row: RawSoulseekDownloadRow): Promise<void> {
  const target = stagedAudioPath(ctx, row);
  let stagedExists = await stat(target).then((info) => info.isFile()).catch(() => false);
  if (!stagedExists) {
    const batchId = row.batch_id;
    if (!batchId) {
      await failDownload(ctx, row, 'download_failed', 'The download has no companion batch.');
      return;
    }
    const root = resolve(ctx.config.soulseekDownloadsDir);
    const batchDir = resolve(root, batchId);
    if (!batchDir.startsWith(root + sep)) {
      await failDownload(ctx, row, 'download_failed', 'The download directory is invalid.');
      return;
    }
    let entries: string[] = [];
    try {
      const listing = await readdir(batchDir, { withFileTypes: true });
      entries = listing.filter((entry) => entry.isFile() && !entry.name.startsWith('.')).map((entry) => entry.name);
    } catch {
      entries = [];
    }
    if (entries.length === 0) {
      const age = Date.now() - new Date(row.updated_at).getTime();
      if (age > VALIDATING_FILE_GRACE_MS) {
        await failDownload(ctx, row, 'download_failed', 'The downloaded file could not be found.');
      }
      return;
    }
    const source = join(batchDir, entries[0]!);
    const info = await stat(source);
    if (info.size !== Number(row.size_bytes)) {
      await failDownload(ctx, row, 'size_mismatch', 'The downloaded file size does not match the peer-reported size.');
      await rm(batchDir, { recursive: true, force: true }).catch(() => undefined);
      return;
    }
    await mkdir(dirname(target), { recursive: true, mode: 0o750 }).catch(() => undefined);
    await mkdir(stagingDirectory(ctx, row.id), { recursive: true, mode: 0o750 }).catch(() => undefined);
    try {
      await moveFile(source, target);
      await rm(batchDir, { recursive: true, force: true }).catch(() => undefined);
    } catch (error) {
      ctx.logger.warn({ downloadId: row.id, err: error }, 'soulseek staged move failed');
      await failDownload(ctx, row, 'import_failed', 'The downloaded file could not be staged.');
      return;
    }
    stagedExists = true;
  }
  if (!stagedExists) return;

  const validated = await validateStagedFile(ctx, row, target);
  if (validated.outcome === 'failed') {
    await failDownload(ctx, row, validated.code, validated.message);
    return;
  }

  const detection = await detectSuspectedLossySource({
    path: target,
    container: validated.file.detected.container,
    codec: validated.file.detected.codec,
    binary: ctx.config.ffmpegPath || 'ffmpeg',
    threads: ctx.config.MEDIA_THREADS,
    maxDurationSec: ctx.config.maxTrackDurationSec,
  });
  if (!detection.evaluated) {
    ctx.logger.warn({ downloadId: row.id }, 'soulseek lossy-source detector could not evaluate the file');
  }
  if (detection.suspected) {
    const warning: SoulseekDownloadWarning = {
      code: 'suspected_lossy_source',
      message: SUSPECTED_LOSSY_MESSAGE,
      detectedCutoffHz: detection.detectedCutoffHz,
    };
    await transition(ctx, row.id, 'validating', 'awaiting_confirmation', {
      progress: 100,
      bytesTransferred: validated.file.sizeBytes,
      warnings: [warning],
    });
    return;
  }
  await enqueueSyntheticImport(
    ctx,
    row,
    'validating',
    target,
    validated.file.sha256,
    validated.file.sizeBytes,
  );
}

async function handleImporting(ctx: WorkerContext, row: RawSoulseekDownloadRow): Promise<void> {
  if (!row.upload_id || !row.import_id) {
    const target = stagedAudioPath(ctx, row);
    const info = await stat(target).catch(() => null);
    if (!info || !info.isFile()) {
      await failDownload(ctx, row, 'import_failed', 'The staged download is missing.');
      return;
    }
    let sha256: string;
    try {
      sha256 = await sha256File(target);
    } catch {
      await failDownload(ctx, row, 'import_failed', 'The staged download could not be read.');
      return;
    }
    await enqueueSyntheticImport(ctx, row, 'importing', target, sha256, info.size);
    return;
  }

  const jobs = await ctx.sql<ImportJobRow[]>`
    SELECT status, progress, track_id, error_code, error_message
    FROM import_jobs WHERE id = ${row.import_id}
  `;
  const job = jobs[0];
  if (!job) {
    const age = Date.now() - new Date(row.updated_at).getTime();
    if (age > TRANSFER_MISSING_GRACE_MS) {
      await failDownload(ctx, row, 'import_failed', 'The import job is gone.');
    }
    return;
  }
  if (job.status === 'queued' || job.status === 'running') {
    await transition(ctx, row.id, 'importing', 'importing', { progress: clampProgress(job.progress) });
    return;
  }
  if (job.status === 'succeeded' || job.status === 'partial') {
    await cleanStaging(ctx, row.id);
    await transition(ctx, row.id, 'importing', 'succeeded', {
      progress: 100,
      ...(job.track_id ? { trackId: job.track_id } : {}),
    });
    return;
  }
  const allowed: ReadonlySet<string> = new Set([
    'unsupported_codec',
    'file_damaged',
    'import_failed',
    'duplicate_track',
    'internal_error',
  ]);
  const code: DownloadErrorCode =
    job.error_code && allowed.has(job.error_code) && job.error_code !== 'duplicate_track'
      ? (job.error_code as DownloadErrorCode)
      : 'import_failed';
  await cleanStaging(ctx, row.id);
  await transition(ctx, row.id, 'importing', 'failed', {
    progress: 100,
    errorCode: code,
    errorMessage: job.error_message ?? 'The file could not be imported.',
  });
}

// The pg-boss kick and the two-second sweep can both reach the same row; a second concurrent
// slskd enqueue gets 429 from the companion's single-request limiter and, worse, can collide
// with the first one's batch insert as a 409. Serialise per download inside this process.
const advancesInFlight = new Set<string>();

/**
 * Advances one download record by one step. Safe to call repeatedly and from both the pg-boss
 * kick and the periodic sweep: every transition is conditional on the status it observed.
 */
export async function advanceSoulseekDownload(
  ctx: WorkerContext,
  downloadId: string,
): Promise<void> {
  if (advancesInFlight.has(downloadId)) return;
  advancesInFlight.add(downloadId);
  try {
    await advanceSoulseekDownloadOnce(ctx, downloadId);
  } finally {
    advancesInFlight.delete(downloadId);
  }
}

async function advanceSoulseekDownloadOnce(
  ctx: WorkerContext,
  downloadId: string,
): Promise<void> {
  const client = ctx.soulseek;
  if (!client) return;
  const row = await getSoulseekDownload(ctx.sql, downloadId);
  if (!row) return;
  switch (row.status) {
    case 'queued': {
      let batchId = row.batch_id;
      if (!batchId) {
        batchId = uuidv7();
        const updated = await transition(ctx, row.id, 'queued', 'queued', { batchId });
        if (!updated) return;
        row.batch_id = batchId;
      }
      let accepted = false;
      let failureReason: string | undefined;
      try {
        let result = await client.enqueueDownload({
          batchId,
          searchId: row.search_id,
          username: row.username,
          filename: row.remote_filename,
          sizeBytes: Number(row.size_bytes),
        });
        if (!result.enqueued && result.failures.some((failure) => failure.message === 'duplicate')) {
          // A previous attempt reached slskd before the connection dropped; a batch already
          // there is our download, not a failure. The companion may not have written the
          // transfer rows yet, so do not require them here: `downloading` looks the transfer
          // up (with its own grace period) instead of failing the record on this 409.
          result = { enqueued: true, failures: [] };
        }
        accepted = result.enqueued;
        failureReason = result.failures[0]?.message;
      } catch (error) {
        if (error instanceof SoulseekUnavailableError) {
          ctx.logger.warn({ downloadId, reason: error.reason }, 'soulseek companion unavailable; download stays queued');
          return;
        }
        ctx.logger.warn({ downloadId, err: error }, 'soulseek enqueue failed');
        await failDownload(ctx, row, 'download_failed', 'The companion rejected the download request.');
        return;
      }
      if (!accepted) {
        await failDownload(ctx, row, 'download_failed', errorMessageForFailure(failureReason));
        return;
      }
      await transition(ctx, row.id, 'queued', 'downloading', { batchId });
      return;
    }
    case 'downloading': {
      const batchId = row.batch_id;
      if (!batchId) {
        await failDownload(ctx, row, 'download_failed', 'The download has no companion batch.');
        return;
      }
      let transfer: SlskdTransfer | null;
      try {
        transfer = await findTransfer(client, batchId);
      } catch (error) {
        if (error instanceof SoulseekUnavailableError) {
          ctx.logger.warn({ downloadId, reason: error.reason }, 'soulseek companion unavailable; download stays in flight');
          return;
        }
        throw error;
      }
      if (!transfer) {
        const age = Date.now() - new Date(row.updated_at).getTime();
        if (age > TRANSFER_MISSING_GRACE_MS) {
          await failDownload(ctx, row, 'download_failed', 'The download is no longer tracked by the companion.');
        }
        return;
      }
      if (transfer.state === 'Completed, Succeeded') {
        await transition(ctx, row.id, 'downloading', 'validating', {
          progress: 100,
          bytesTransferred: Number(row.size_bytes),
          transferId: transfer.id,
        });
        const current = await getSoulseekDownload(ctx.sql, row.id);
        if (current?.status === 'validating') await handleValidating(ctx, current);
        return;
      }
      if (transfer.state.includes('Completed')) {
        await failDownload(ctx, row, 'download_failed', failureMessageForState(transfer.state), 'downloading');
        return;
      }
      const size = Math.max(1, Number(row.size_bytes));
      const bytes = Math.min(size, Math.max(0, Math.trunc(transfer.bytesTransferred)));
      await transition(ctx, row.id, 'downloading', 'downloading', {
        progress: Math.min(99, Math.floor((bytes / size) * 100)),
        bytesTransferred: bytes,
        transferId: transfer.id,
      });
      return;
    }
    case 'validating':
      await handleValidating(ctx, row);
      return;
    case 'awaiting_confirmation': {
      if (row.confirmed_at) {
        const updated = await transition(ctx, row.id, 'awaiting_confirmation', 'importing', { progress: 0 });
        if (updated) await handleImporting(ctx, updated);
        return;
      }
      const age = Date.now() - new Date(row.updated_at).getTime();
      if (age > SOULSEEK_CONFIRMATION_TTL_MS) {
        await failDownload(ctx, row, 'confirmation_expired', 'The download expired before it was confirmed.');
      }
      return;
    }
    case 'importing':
      await handleImporting(ctx, row);
      return;
    case 'succeeded':
    case 'failed':
    case 'cancelled':
      return;
  }
}

/** Sweeps every active row and removes staging directories nothing owns any more. */
export async function advanceActiveSoulseekDownloads(ctx: WorkerContext): Promise<void> {
  if (!ctx.soulseek) return;
  const rows = await ctx.sql<{ id: string }[]>`
    SELECT id FROM soulseek_downloads
    WHERE status IN ('queued', 'downloading', 'validating', 'awaiting_confirmation', 'importing')
    ORDER BY created_at ASC
    LIMIT 50
  `;
  for (const row of rows) {
    try {
      await advanceSoulseekDownload(ctx, row.id);
    } catch (error) {
      ctx.logger.warn({ downloadId: row.id, err: error }, 'soulseek download advance failed');
    }
  }
  await cleanupOrphanStaging(ctx);
}

async function cleanupOrphanStaging(ctx: WorkerContext): Promise<void> {
  const root = soulseekStagingDir(ctx.config);
  let entries: string[];
  try {
    const listing = await readdir(root, { withFileTypes: true });
    entries = listing.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return;
  }
  for (const downloadId of entries) {
    const row = await getSoulseekDownload(ctx.sql, downloadId).catch(() => null);
    if (!row) {
      await rm(join(root, downloadId), { recursive: true, force: true }).catch(() => undefined);
      continue;
    }
    if (!['validating', 'awaiting_confirmation', 'importing'].includes(row.status)) {
      await rm(join(root, downloadId), { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

export interface SoulseekSweepTimer {
  readonly intervalMs: number;
  stop: () => void;
}

export function startSoulseekSweep(
  ctx: WorkerContext,
  intervalMs: number = SOULSEEK_SWEEP_INTERVAL_MS,
): SoulseekSweepTimer {
  const run = (): void => {
    void advanceActiveSoulseekDownloads(ctx).catch((error: unknown) => {
      ctx.logger.warn({ err: error }, 'soulseek sweep failed');
    });
  };
  run();
  const timer = setInterval(run, intervalMs);
  timer.unref?.();
  return { intervalMs, stop: () => clearInterval(timer) };
}

/** Re-export for tests that need the config-derived path without importing config helpers. */
export function soulseekStagingFor(config: AppConfig, downloadId: string): string {
  return join(soulseekStagingDir(config), downloadId);
}
