/**
 * One downloaded track, and the four states it can be in.
 *
 * `ADR-0007` fixes the vocabulary (`queued|downloading|ready|failed`) and the rule that a
 * download is explicit: nothing is pre-buffered, and deleting a local copy never touches the
 * server. The record carries a **copy** of the fields the offline screen must render, because a
 * downloaded album has to be nameable with the server stopped; every field is a server value at
 * the moment the download was queued, never a locally derived one.
 *
 * The transitions are pure and total over the states they accept; an illegal one throws, because
 * a `ready` row with no file is the bug this module exists to make impossible.
 */

export type DownloadStage = 'queued' | 'downloading' | 'ready' | 'failed';

export const DOWNLOAD_STAGES: readonly DownloadStage[] = [
  'queued',
  'downloading',
  'ready',
  'failed',
];

/** The server fields a downloaded album needs to render offline. Nothing is invented. */
export type DownloadMetadata = {
  trackId: string;
  albumId: string;
  title: string;
  /** Joined credited artists, as the row shows them. */
  artistsLine: string;
  albumTitle: string;
  durationMs: number;
  discNo: number;
  trackNo: number;
  /** Container extension, used for the local file name (`flac`, `mp3`, …). */
  container: string;
};

export type DownloadRecord = DownloadMetadata & {
  stage: DownloadStage;
  /** Bytes on disk once `ready`; 0 before. */
  sizeBytes: number;
  /** The local file the player loads; null until `ready`. */
  localUri: string | null;
  /** Contract error code (`not_found`, `network`, …) when the attempt failed. */
  errorCode: string | null;
  /** When the file finished downloading. The eviction tie-breaker when never played. */
  completedAt: number | null;
  /** When the local file was last played. Eviction keeps the most recent. */
  lastPlayedAt: number | null;
  createdAt: number;
  updatedAt: number;
};

export function isTerminalStage(stage: DownloadStage): boolean {
  return stage === 'ready' || stage === 'failed';
}

/** A new row: `queued`, nothing on disk, no error. */
export function newDownload(
  metadata: DownloadMetadata,
  now: number,
): DownloadRecord {
  return {
    ...metadata,
    stage: 'queued',
    sizeBytes: 0,
    localUri: null,
    errorCode: null,
    completedAt: null,
    lastPlayedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

/** `queued` or `failed` → `downloading`. A retry is the same transition as a first attempt. */
export function startDownload(record: DownloadRecord, now: number): DownloadRecord {
  if (record.stage === 'downloading') return record;
  if (record.stage === 'ready') {
    throw new Error(`download ${record.trackId} is already ready`);
  }
  return { ...record, stage: 'downloading', errorCode: null, updatedAt: now };
}

/** `downloading` → `ready`. The only transition that may set `localUri`. */
export function finishDownload(
  record: DownloadRecord,
  input: { localUri: string; sizeBytes: number; now: number },
): DownloadRecord {
  if (record.stage !== 'downloading') {
    throw new Error(`download ${record.trackId} cannot finish from ${record.stage}`);
  }
  return {
    ...record,
    stage: 'ready',
    localUri: input.localUri,
    sizeBytes: input.sizeBytes,
    errorCode: null,
    completedAt: input.now,
    updatedAt: input.now,
  };
}

/** Any non-`ready` attempt → `failed`. A ready file is never demoted by a later failure. */
export function failDownload(
  record: DownloadRecord,
  input: { errorCode: string; now: number },
): DownloadRecord {
  if (record.stage === 'ready') return record;
  return {
    ...record,
    stage: 'failed',
    localUri: null,
    sizeBytes: 0,
    errorCode: input.errorCode,
    updatedAt: input.now,
  };
}

/**
 * `downloading` → `failed` with `interrupted`: the attempt belonged to a process that is no
 * longer running (the engine saves `downloading` before the transfer, so a kill leaves exactly
 * this row). Without this step the row is invisible — no pass selects it, `keepOffline` skips
 * it as in-flight and the manager draws only `ready`/`failed` — and unrecoverable except by
 * deleting the app data. A partial file is never claimed: `localUri` and the byte count go.
 */
export function failInterruptedDownload(record: DownloadRecord, now: number): DownloadRecord {
  if (record.stage !== 'downloading') return record;
  return {
    ...record,
    stage: 'failed',
    localUri: null,
    sizeBytes: 0,
    errorCode: 'interrupted',
    updatedAt: now,
  };
}

/**
 * `ready` → `failed` when the file the row points at is no longer on disk (a remove/eviction
 * interrupted between file and row, or storage cleared outside the app). The row stops claiming
 * a playable copy; the stream route takes over and the manager offers a retry. This is the one
 * transition allowed to demote `ready`, and only on evidence the file is gone.
 */
export function failMissingFile(record: DownloadRecord, now: number): DownloadRecord {
  if (record.stage !== 'ready') return record;
  return {
    ...record,
    stage: 'failed',
    localUri: null,
    sizeBytes: 0,
    errorCode: 'file_missing',
    updatedAt: now,
  };
}

/** `failed` → `queued`: the file never landed, so nothing is thrown away. */
export function retryDownload(record: DownloadRecord, now: number): DownloadRecord {
  if (record.stage !== 'failed') return record;
  return { ...record, stage: 'queued', errorCode: null, updatedAt: now };
}

/** Stamps a play of the local file. Eviction uses it; nothing else reads it. */
export function markDownloadPlayed(record: DownloadRecord, now: number): DownloadRecord {
  if (record.stage !== 'ready') return record;
  return { ...record, lastPlayedAt: now, updatedAt: now };
}

/** Whether the player may use this record instead of the stream route. */
export function isPlayableOffline(record: DownloadRecord | undefined): record is DownloadRecord {
  return record !== undefined && record.stage === 'ready' && record.localUri !== null;
}
