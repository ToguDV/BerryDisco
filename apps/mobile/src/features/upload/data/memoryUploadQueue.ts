import {
  byCreatedAt,
  pendingOf,
  resetForRetry,
  withAcknowledgedChunk,
  type UploadQueueStore,
} from '../domain/uploadQueue';
import {
  contentTypeForFilename,
  copyUploadTask,
  isTerminalStage,
  type NewUpload,
  type UploadTask,
} from '../domain/uploadTask';

/**
 * The queue in memory.
 *
 * Used by the state-machine and cancel-all tests, where the point is the engine's rules rather
 * than the SQL; the SQLite driver lives in `sqliteUploadQueue.ts` and implements the same
 * contract. A process kill is modelled as a *new engine over the same queue instance*: that is
 * exactly what durability buys, and it keeps the test honest about what the engine may assume.
 */
export class MemoryUploadQueue implements UploadQueueStore {
  private readonly rows = new Map<number, UploadTask>();
  private nextId = 1;

  async enqueue(upload: NewUpload, options: { openKey: string; now: number }): Promise<UploadTask> {
    for (const row of this.rows.values()) {
      if (row.filePath === upload.filePath && !isTerminalStage(row.stage)) return row;
    }
    const task: UploadTask = {
      localId: this.nextId++,
      filePath: upload.filePath,
      filename: upload.filename,
      sizeBytes: upload.sizeBytes,
      openKey: options.openKey,
      stage: 'queued',
      createdAt: options.now,
      updatedAt: options.now,
      sha256: null,
      contentType: upload.contentType ?? contentTypeForFilename(upload.filename),
      uploadId: null,
      chunkSizeBytes: null,
      chunkCount: null,
      receivedChunks: [],
      bytesAcknowledged: 0,
      importId: null,
      trackId: null,
      errorCode: null,
    };
    this.rows.set(task.localId, task);
    return task;
  }

  async all(): Promise<UploadTask[]> {
    return [...this.rows.values()].sort(byCreatedAt);
  }

  async pending(): Promise<UploadTask[]> {
    return pendingOf(await this.all());
  }

  async save(task: UploadTask, options: { now: number }): Promise<UploadTask> {
    const updated = copyUploadTask(task, { updatedAt: options.now });
    // UPDATE, not upsert: a row the user cancelled mid-transfer must not be written back. The
    // SQLite implementation's `UPDATE ... WHERE id = ?` has exactly this behaviour, and a fake
    // that re-inserts would hide the bug the tombstone exists to prevent.
    if (this.rows.has(updated.localId)) this.rows.set(updated.localId, updated);
    return updated;
  }

  async saveChunk(input: {
    task: UploadTask;
    index: number;
    chunkLength: number;
    receivedChunks: readonly number[];
    now: number;
  }): Promise<UploadTask> {
    const updated = withAcknowledgedChunk(input);
    if (this.rows.has(updated.localId)) this.rows.set(updated.localId, updated);
    return updated;
  }

  async reset(task: UploadTask, options: { now: number }): Promise<UploadTask> {
    const updated = resetForRetry(task, options.now);
    if (this.rows.has(updated.localId)) this.rows.set(updated.localId, updated);
    return updated;
  }

  async remove(localId: number): Promise<void> {
    this.rows.delete(localId);
  }

  /** Test-only: the rows as a list, for assertions that do not await. */
  get snapshot(): UploadTask[] {
    return [...this.rows.values()].sort(byCreatedAt);
  }
}
