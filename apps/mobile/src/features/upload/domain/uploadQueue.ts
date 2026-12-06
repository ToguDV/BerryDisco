import {
  copyUploadTask,
  isTerminalStage,
  type NewUpload,
  type UploadTask,
} from './uploadTask';

/**
 * The persisted queue.
 *
 * SQLite, not memory: the M2 exit criterion is that a 500 MB upload survives a process kill,
 * and an in-memory list cannot (ADR-0007, `ROADMAP.md` M2). Every write here is one statement,
 * because a half-written row is a corrupt resume.
 *
 * The persisted chunk list is a *hint*: on resume the engine asks `GET /uploads/{id}` and
 * replaces it with `receivedChunks`, which is the server's authoritative answer.
 */
export type UploadQueueStore = {
  /**
   * Enqueues a file, or returns the existing non-terminal row for the same path so a double tap
   * cannot upload a file twice.
   */
  enqueue(upload: NewUpload, options: { openKey: string; now: number }): Promise<UploadTask>;
  /** Every row, oldest first, terminal ones included. */
  all(): Promise<UploadTask[]>;
  /** Rows the engine still has work for, oldest first. */
  pending(): Promise<UploadTask[]>;
  /** Persists a row's state: stage, remote ids, error code. */
  save(task: UploadTask, options: { now: number }): Promise<UploadTask>;
  /**
   * Persists an acknowledged chunk together with the derived byte count.
   *
   * One UPDATE per acknowledged chunk: the index and the byte count move together, so a kill
   * cannot leave a row that claims a chunk it never stored.
   */
  saveChunk(input: {
    task: UploadTask;
    index: number;
    chunkLength: number;
    receivedChunks: readonly number[];
    now: number;
  }): Promise<UploadTask>;
  /** Puts a failed row back to `queued` and forgets its remote state; keeps the digest. */
  reset(task: UploadTask, options: { now: number }): Promise<UploadTask>;
  /** Removes a row (the user cancelled the upload). */
  remove(localId: number): Promise<void>;
};

/**
 * The row a failed upload becomes when it is put back in the queue.
 *
 * `sha256` and `openKey` survive on purpose: the digest is the dedupe key (AC-23) and the open
 * key is what makes the replayed `POST /uploads` return the same session instead of a second
 * one. Remote ids, acknowledged bytes and the error do not.
 */
export function resetForRetry(task: UploadTask, now: number): UploadTask {
  return copyUploadTask(task, {
    stage: 'queued',
    clearRemote: true,
    clearError: true,
    clearTrack: true,
    updatedAt: now,
  });
}

/** The row after one chunk is acknowledged; one object, so the UPDATE writes one version. */
export function withAcknowledgedChunk(input: {
  task: UploadTask;
  index: number;
  chunkLength: number;
  receivedChunks: readonly number[];
  now: number;
}): UploadTask {
  const unique = new Set<number>(input.receivedChunks);
  unique.add(input.index);
  return copyUploadTask(input.task, {
    stage: 'uploading',
    receivedChunks: [...unique].sort((a, b) => a - b),
    bytesAcknowledged: input.task.bytesAcknowledged + input.chunkLength,
    updatedAt: input.now,
  });
}

/** Oldest first, `created_at` then `id`: the batch order the sheet draws and the engine works. */
export function byCreatedAt(a: UploadTask, b: UploadTask): number {
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.localId - b.localId;
}

export function pendingOf(tasks: readonly UploadTask[]): UploadTask[] {
  return tasks.filter((task) => !isTerminalStage(task.stage));
}
