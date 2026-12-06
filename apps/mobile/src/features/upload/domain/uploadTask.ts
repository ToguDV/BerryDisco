/**
 * Where one file is in the upload pipeline.
 *
 * The names are the ones `design/DESIGN.md` §5.3/§5.4 put on a row, minus `cancelled`, which
 * removes the row. They are persisted, so changing one is a migration, not a rename.
 */
export const UPLOAD_STAGES = [
  'queued',
  'hashing',
  'uploading',
  'importing',
  'done',
  'duplicate',
  'failed',
] as const;

export type UploadStage = (typeof UPLOAD_STAGES)[number];

export function uploadStageFromStorage(value: string): UploadStage {
  // A value written by a newer build is re-attempted rather than silently abandoned, and the
  // resume path asks the server what it already has anyway (ADR-0007).
  return (UPLOAD_STAGES as readonly string[]).includes(value) ? (value as UploadStage) : 'queued';
}

export function isTerminalStage(stage: UploadStage): boolean {
  return stage === 'done' || stage === 'duplicate' || stage === 'failed';
}

export function hasRemoteState(stage: UploadStage): boolean {
  return stage === 'uploading' || stage === 'importing';
}

/** One file in the persisted queue. */
export type UploadTask = {
  /** SQLite row id. Local only; never sent to the server. */
  localId: number;
  /** Absolute path of the user's file. The client never moves or copies it (ADR-0005). */
  filePath: string;
  filename: string;
  sizeBytes: number;
  /** `Idempotency-Key` of `POST /uploads`, generated once at enqueue. */
  openKey: string;
  stage: UploadStage;
  /** Epoch ms, UTC. */
  createdAt: number;
  updatedAt: number;
  sha256: string | null;
  contentType: string | null;
  uploadId: string | null;
  /** Chunk size the server dictated (8 MiB in the reference configuration). */
  chunkSizeBytes: number | null;
  chunkCount: number | null;
  /** Indexes the server acknowledged. Never assumed to be contiguous. */
  receivedChunks: number[];
  /** Bytes acknowledged by the server, not bytes written to a socket. */
  bytesAcknowledged: number;
  importId: string | null;
  trackId: string | null;
  /** Wire value of the failure code, for logs and the technical disclosure. */
  errorCode: string | null;
};

export type NewUpload = {
  filePath: string;
  filename: string;
  sizeBytes: number;
  contentType?: string | null;
};

/** Acknowledged bytes over expected bytes, 0–1. */
export function uploadProgress(task: UploadTask): number {
  if (task.sizeBytes <= 0) return 1;
  return Math.min(1, Math.max(0, task.bytesAcknowledged / task.sizeBytes));
}

/** The indexes that still need a `PUT`, ascending. */
export function missingChunks(task: UploadTask): number[] {
  const total = task.chunkCount ?? 0;
  const received = new Set(task.receivedChunks);
  const missing: number[] = [];
  for (let index = 0; index < total; index += 1) {
    if (!received.has(index)) missing.push(index);
  }
  return missing;
}

/** Declared content type from the extension; a hint only, the server verifies the container. */
export function contentTypeForFilename(filename: string): string | null {
  const dot = filename.lastIndexOf('.');
  if (dot < 0 || dot === filename.length - 1) return null;
  switch (filename.slice(dot + 1).toLowerCase()) {
    case 'flac':
      return 'audio/flac';
    case 'mp3':
      return 'audio/mpeg';
    case 'm4a':
    case 'mp4':
      return 'audio/mp4';
    case 'aac':
      return 'audio/aac';
    case 'ogg':
    case 'oga':
      return 'audio/ogg';
    case 'opus':
      return 'audio/opus';
    case 'wav':
      return 'audio/wav';
    case 'aiff':
    case 'aif':
      return 'audio/aiff';
    default:
      return null;
  }
}

export function copyUploadTask(
  task: UploadTask,
  changes: Partial<UploadTask> & { clearRemote?: boolean; clearError?: boolean; clearTrack?: boolean },
): UploadTask {
  const remote = changes.clearRemote
    ? { uploadId: null, chunkSizeBytes: null, chunkCount: null, receivedChunks: [], bytesAcknowledged: 0, importId: null }
    : {};
  return {
    ...task,
    ...remote,
    ...changes,
    trackId: changes.clearTrack ? null : (changes.trackId ?? task.trackId),
    errorCode: changes.clearError ? null : (changes.errorCode ?? task.errorCode),
  };
}

/**
 * The foreground-notification line. A count and a percentage, nothing else:
 * `Uploading 2 of 4 · 36%`, `Uploads finished`, `Idle`.
 */
export function uploadNotificationLabel(tasks: readonly UploadTask[]): string {
  if (tasks.length === 0) return 'Idle';
  if (tasks.every((task) => isTerminalStage(task.stage))) return 'Uploads finished';
  const expected = tasks.reduce((total, task) => total + Math.max(0, task.sizeBytes), 0);
  const acknowledged = tasks.reduce(
    (total, task) =>
      total +
      (task.stage === 'done' || task.stage === 'duplicate'
        ? Math.max(0, task.sizeBytes)
        : Math.min(Math.max(0, task.bytesAcknowledged), Math.max(0, task.sizeBytes))),
    0,
  );
  const percent = expected <= 0 ? 0 : Math.floor((acknowledged * 100) / expected);
  const finished = tasks.filter((task) => isTerminalStage(task.stage)).length;
  const position = Math.min(finished + 1, tasks.length);
  return `Uploading ${position} of ${tasks.length} · ${percent}%`;
}
