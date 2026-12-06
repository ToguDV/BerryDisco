import type { UploadRow } from '@berrydisco/contracts';

/**
 * Every number the upload drawer and the shell need, in one loop.
 *
 * The drawer used to make five `filter`/`reduce` passes over the same rows, plus two
 * more in `upload-copy.ts`, on every snapshot the engine emits — at 10 Hz that is 70k
 * visits a second for a 1000 file selection, before React does anything. The counts are
 * pure, so they live here with one pass and one test.
 *
 * Error codes the drawer offers a retry for. A file that failed for a reason retrying
 * cannot fix (`file_missing`, `unsupported_codec`) keeps its line and offers no button.
 */
export const RETRYABLE_ERROR_CODES: ReadonlySet<string> = new Set([
  'network_unreachable',
  'auth_required',
  'upload_session_lost',
  'import_timeout',
  'import_failed',
  'checksum_mismatch',
  'file_changed',
  'internal_error',
  'insufficient_storage',
]);

/** Bytes are still moving: the row counts as activity in the topbar and the sidebar. */
const ACTIVE: ReadonlySet<UploadRow['status']> = new Set<UploadRow['status']>([
  'queued',
  'hashing',
  'uploading',
  'importing',
]);

/**
 * A "Stop all" stops these. An `importing` row is not one of them: its bytes are on the
 * server and the import is already queued (`lib/upload-copy.ts` `stoppableCount`).
 */
const STOPPABLE: ReadonlySet<UploadRow['status']> = new Set<UploadRow['status']>([
  'queued',
  'hashing',
  'uploading',
]);

export interface UploadSummary {
  doneCount: number;
  activeCount: number;
  failedCount: number;
  expectedBytes: number;
  sentBytes: number;
  /** Ids a `Retry failed` press would send, in list order. */
  retryableIds: string[];
  /** How many rows a `Stop all` would actually stop. */
  stopperCount: number;
  /** `sentBytes / expectedBytes`, clamped to `0..1`; `0` when nothing is expected. */
  aggregate: number;
}

export function summariseUploads(rows: readonly UploadRow[]): UploadSummary {
  let doneCount = 0;
  let activeCount = 0;
  let failedCount = 0;
  let expectedBytes = 0;
  let sentBytes = 0;
  let stopperCount = 0;
  const retryableIds: string[] = [];

  for (const row of rows) {
    if (ACTIVE.has(row.status)) activeCount += 1;
    if (STOPPABLE.has(row.status)) stopperCount += 1;
    if (row.status === 'done') doneCount += 1;
    if (row.status === 'failed') {
      failedCount += 1;
      if (row.errorCode !== null && RETRYABLE_ERROR_CODES.has(row.errorCode)) retryableIds.push(row.id);
    }
    expectedBytes += row.sizeBytes;
    // The wire can report one chunk more than the size it announced; the bar must not
    // read 102% and the footer must not claim more bytes were sent than exist.
    sentBytes += Math.min(Math.max(row.receivedBytes, 0), row.sizeBytes);
  }

  return {
    doneCount,
    activeCount,
    failedCount,
    expectedBytes,
    sentBytes,
    retryableIds,
    stopperCount,
    aggregate: expectedBytes > 0 ? Math.min(1, sentBytes / expectedBytes) : 0,
  };
}
