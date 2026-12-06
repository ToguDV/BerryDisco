import {
  failureRetryable,
  type ApiFailure,
  type ErrorCode,
  type ServerFailure,
  type UploadErrorCode,
} from '@/core/errors/apiFailure';

import { isUploadSourceFailure, type UploadFileSource } from './uploadFileSource';
import {
  isAbortableGateway,
  isFailedImport,
  isTerminalImport,
  replayImportId,
  type ImportState,
  type UploadGateway,
  type UploadSession,
} from './uploadGateway';
import type { UploadKeepAlive } from './uploadKeepAlive';
import type { UploadQueueStore } from './uploadQueue';
import {
  contentTypeForFilename,
  copyUploadTask,
  isTerminalStage,
  missingChunks,
  uploadNotificationLabel,
  type NewUpload,
  type UploadTask,
} from './uploadTask';

/** Defaults that used to live in the Flutter constructor, now one documented object. */
export const uploadEngineDefaults = {
  /** AC-08: two files in flight. Two, not four: a phone on a home uplink gains nothing from more. */
  maxConcurrent: 2,
  /** Attempts per network step before the row is failed. */
  attempts: 3,
  retryDelayMs: 500,
  /** `API.md` §7.1: every second for the first ten seconds, then every five. */
  pollDelaysMs: [1_000, 5_000] as readonly number[],
  maxPolls: 120,
} as const;

export type UploadEngineDeps = {
  gateway: UploadGateway;
  queue: UploadQueueStore;
  files: UploadFileSource;
  keepAlive?: UploadKeepAlive;
  /** Epoch ms, UTC. Injected so a test does not depend on the wall clock. */
  now?: () => number;
  /** UUIDv7 generator; the row's `openKey` is minted once, here. */
  newId?: () => string;
  /**
   * Told about a failure no screen can show, so the app surfaces it once. The failure envelope
   * is passed when there is one: its `details.reason` is the difference between the generic
   * conflict copy and "That upload was corrupted."
   */
  onFailure?: (code: UploadErrorCode, failure?: ApiFailure) => void;
  maxConcurrent?: number;
  attempts?: number;
  retryDelayMs?: number;
  pollDelaysMs?: readonly number[];
  maxPolls?: number;
  /** Injected so a test never waits for a retry or a poll. */
  sleep?: (milliseconds: number) => Promise<void>;
};

const IDLE_KEEP_ALIVE: UploadKeepAlive = {
  begin: async () => undefined,
  update: async () => undefined,
  end: async () => undefined,
};

/**
 * The upload state machine.
 *
 * It owns the only route from a file on disk to a track on the server:
 * digest → `POST /uploads` → missing chunk `PUT`s → `complete` → poll the import. It has no
 * widget and no timer of its own, so a screen can come and go while it runs, and the queue
 * (SQLite) outlives the process.
 *
 * Resume rule, which is the whole point of this class: the persisted row is a hint and
 * `GET /uploads/{id}` is the truth. After a kill the engine asks the server which indexes it
 * stored and sends only the rest, so the bytes already on the server are never sent again
 * (AC-09).
 */
export class UploadEngine {
  readonly gateway: UploadGateway;
  private readonly queue: UploadQueueStore;
  private readonly files: UploadFileSource;
  private readonly keepAlive: UploadKeepAlive;
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly onFailure: (code: UploadErrorCode, failure?: ApiFailure) => void;
  private readonly maxConcurrent: number;
  private readonly attempts: number;
  private readonly retryDelayMs: number;
  private readonly pollDelaysMs: readonly number[];
  private readonly maxPolls: number;
  private readonly sleep: (milliseconds: number) => Promise<void>;

  private currentTasks: readonly UploadTask[] = [];
  private readonly listeners = new Set<() => void>();

  private pumping = false;
  private stopped = false;
  private disposed = false;

  /**
   * Local ids "Stop all" removed. A coroutine from the cancelled batch may still be unwinding;
   * it must never write one of these rows back into the queue.
   */
  private readonly stoppedIds = new Set<number>();
  private uploadLimit: number | null = null;
  private limitFetched = false;
  /** Local ids that already re-created their session once, so a bad server cannot loop us. */
  private readonly reopened = new Set<number>();

  constructor(deps: UploadEngineDeps) {
    this.gateway = deps.gateway;
    this.queue = deps.queue;
    this.files = deps.files;
    this.keepAlive = deps.keepAlive ?? IDLE_KEEP_ALIVE;
    this.now = deps.now ?? (() => Date.now());
    this.newId = deps.newId ?? (() => String(Date.now()));
    this.onFailure = deps.onFailure ?? (() => undefined);
    this.maxConcurrent = deps.maxConcurrent ?? uploadEngineDefaults.maxConcurrent;
    this.attempts = deps.attempts ?? uploadEngineDefaults.attempts;
    this.retryDelayMs = deps.retryDelayMs ?? uploadEngineDefaults.retryDelayMs;
    this.pollDelaysMs = deps.pollDelaysMs ?? uploadEngineDefaults.pollDelaysMs;
    this.maxPolls = deps.maxPolls ?? uploadEngineDefaults.maxPolls;
    this.sleep =
      deps.sleep ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  }

  /** The queue as of the last persisted change; what a screen renders. */
  get tasks(): readonly UploadTask[] {
    return this.currentTasks;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Adds a file and returns the row (an existing row for the same path wins). */
  async enqueue(upload: NewUpload): Promise<UploadTask> {
    const task = await this.queue.enqueue(
      upload.contentType === undefined || upload.contentType === null
        ? { ...upload, contentType: contentTypeForFilename(upload.filename) }
        : upload,
      { openKey: this.newId(), now: this.now() },
    );
    this.stoppedIds.delete(task.localId);
    await this.emit();
    return task;
  }

  /** Drops a row and tells the server to discard its staged chunks. */
  async cancel(localId: number): Promise<void> {
    for (const task of await this.queue.all()) {
      if (task.localId !== localId) continue;
      const uploadId = task.uploadId;
      await this.queue.remove(localId);
      if (uploadId !== null) {
        // Best effort: the session expires on its own after 48 h idle.
        await this.gateway.cancel(uploadId).catch(() => undefined);
      }
      break;
    }
    await this.emit();
  }

  /**
   * "Stop all": the whole folder, not one file at a time.
   *
   * It stops rather than hides. The transfer in flight is aborted through the gateway, the
   * persisted rows are deleted so a restart does not resume them, every open session is
   * discarded with the documented `DELETE /uploads/{id}` (`API.md` §7.1), and the keep-alive is
   * stopped. Rows already `importing` are left alone: their bytes are on the server and the
   * import is queued, so that track will appear whether or not the phone keeps polling.
   *
   * Returns how many rows it stopped, so the sheet can leave one settled line.
   */
  async cancelAll(): Promise<number> {
    this.stopped = true;
    if (isAbortableGateway(this.gateway)) this.gateway.abortInFlight();

    let stopped = 0;
    for (const task of await this.queue.all()) {
      if (isTerminalStage(task.stage)) continue;
      if (task.stage === 'importing') continue;
      stopped += 1;
      this.stoppedIds.add(task.localId);
      const uploadId = task.uploadId;
      await this.queue.remove(task.localId);
      if (uploadId !== null) {
        await this.gateway.cancel(uploadId).catch(() => undefined);
      }
    }
    await this.keepAlive.end();
    await this.emit();
    return stopped;
  }

  /** Puts a failed row back in the queue. The digest is kept: it is the dedupe key (AC-23). */
  async retry(localId: number): Promise<void> {
    for (const task of await this.queue.all()) {
      if (task.localId !== localId) continue;
      this.reopened.delete(localId);
      await this.queue.reset(task, { now: this.now() });
      break;
    }
    await this.emit();
  }

  /** Stops after the in-flight chunk, the way a process kill would. */
  stop(): void {
    this.stopped = true;
  }

  /**
   * Works the queue once. Safe to call repeatedly; a second concurrent call is a no-op, which is
   * what keeps a screen rebuild from starting a second transfer.
   */
  async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    this.stopped = false;
    this.limitFetched = false;
    try {
      const pending = await this.queue.pending();
      await this.emit();
      if (pending.length === 0) {
        await this.keepAlive.end();
        return;
      }
      await this.keepAlive.begin(uploadNotificationLabel(pending));
      for (let index = 0; index < pending.length; index += this.maxConcurrent) {
        if (this.stopped) return;
        const batch = pending.slice(index, index + this.maxConcurrent);
        await Promise.all(batch.map((task) => this.runOne(task)));
        await this.emit();
      }
    } finally {
      this.pumping = false;
      await this.emit();
      if (!this.stopped) {
        const remaining = await this.queue.pending();
        if (remaining.length === 0) await this.keepAlive.end();
      }
    }
  }

  /** Releases the listeners. Called when the controller that owns the engine is disposed. */
  dispose(): void {
    this.disposed = true;
    this.stopped = true;
    this.listeners.clear();
  }

  // ---------------------------------------------------------------------------
  // One file.
  // ---------------------------------------------------------------------------

  private async runOne(start: UploadTask): Promise<void> {
    let task = start;
    if (isTerminalStage(task.stage)) return;
    try {
      // The file is the payload: if it moved or changed size, the row's declared size and
      // digest are both wrong and no amount of retrying fixes that.
      const length = await this.files.length(task.filePath);
      if (length === null) {
        await this.fail(task, 'file_unreadable');
        return;
      }
      if (length !== task.sizeBytes) {
        await this.fail(task, 'file_changed');
        return;
      }

      const limit = await this.uploadLimitBytes();
      if (limit !== null && task.sizeBytes > limit) {
        // AC-10: refuse before the first byte, with the code the server would have answered.
        await this.fail(task, 'payload_too_large');
        return;
      }

      if (task.sha256 === null) {
        task = await this.save({ ...task, stage: 'hashing' });
        // One emit before the CPU work, so the row says `Checking` while it runs instead of
        // appearing to do nothing (the row copy is `DESIGN.md` §5.4).
        await this.emit();
        const digest = await this.files.sha256(task.filePath);
        if (this.stopped) return;
        task = await this.save({ ...task, sha256: digest });
      }

      if (this.stopped) return;
      task = await this.session(task);
      if (isTerminalStage(task.stage)) return;

      task = await this.sendChunks(task);
      // A kill between the last chunk and `complete` stops here; the next launch re-reads the
      // session and completes it.
      if (isTerminalStage(task.stage) || this.stopped) return;

      await this.finish(task);
    } catch (error) {
      if (this.stopped) return;
      if (isUploadSourceFailure(error)) {
        // The file became unreadable between the length check and a chunk read.
        await this.fail(task, error.code);
        return;
      }
      if (isApiFailure(error)) {
        await this.handleFailure(task, error);
        return;
      }
      // An unexpected exception must not take the rest of the batch down.
      await this.fail(task, 'internal_error');
    } finally {
      if (!this.stopped) this.reopened.delete(task.localId);
    }
  }

  /** Opens or reconciles the server session. */
  private async session(task: UploadTask): Promise<UploadTask> {
    const uploadId = task.uploadId;
    if (uploadId === null) {
      const session = await this.retryCall(() =>
        this.gateway.open({
          filename: task.filename,
          sizeBytes: task.sizeBytes,
          idempotencyKey: task.openKey,
          sha256: task.sha256,
          contentType: task.contentType,
        }),
      );
      if (session.alreadyExists) {
        await this.markDuplicate(task, session.existingTrackId);
        return copyUploadTask(task, { stage: 'duplicate' });
      }
      return this.save({
        ...task,
        stage: 'uploading',
        uploadId: session.uploadId,
        chunkSizeBytes: session.chunkSizeBytes,
        chunkCount: session.chunkCount,
        receivedChunks: [...session.receivedChunks],
        bytesAcknowledged: acknowledgedBytes(session, task.sizeBytes),
      });
    }
    // Resuming: the server's received list replaces the persisted one.
    const session = await this.retryCall(() => this.gateway.inspect(uploadId));
    if (session.alreadyExists) {
      await this.markDuplicate(task, session.existingTrackId);
      return copyUploadTask(task, { stage: 'duplicate' });
    }
    return this.save({
      ...task,
      stage: 'uploading',
      chunkSizeBytes: session.chunkSizeBytes,
      chunkCount: session.chunkCount,
      receivedChunks: [...session.receivedChunks],
      bytesAcknowledged: acknowledgedBytes(session, task.sizeBytes),
    });
  }

  /** Sends the indexes the server does not have, ascending, one at a time. */
  private async sendChunks(task: UploadTask): Promise<UploadTask> {
    const uploadId = task.uploadId;
    const chunkSize = task.chunkSizeBytes;
    if (uploadId === null || chunkSize === null || chunkSize <= 0) {
      throw { kind: 'server', status: 0, code: 'internal_error', details: {} } satisfies ServerFailure;
    }
    let current = task;
    for (const index of missingChunks(current)) {
      if (this.stopped) return current;
      const offset = index * chunkSize;
      const remaining = current.sizeBytes - offset;
      if (remaining <= 0) break;
      const length = Math.min(remaining, chunkSize);
      const bytes = await this.files.read(current.filePath, offset, length);
      const contentRange = `bytes ${offset}-${offset + bytes.length - 1}/${current.sizeBytes}`;
      await this.retryCall(() =>
        this.gateway.putChunk({ uploadId, index, contentRange, bytes }),
      );
      if (this.stopped) return current;
      current = await this.queue.saveChunk({
        task: current,
        index,
        chunkLength: bytes.length,
        receivedChunks: [...current.receivedChunks, index],
        now: this.now(),
      });
      await this.emit();
    }
    return current;
  }

  /** `complete`, then poll the import to a terminal state. */
  private async finish(task: UploadTask): Promise<void> {
    const uploadId = task.uploadId;
    if (uploadId === null) {
      await this.fail(task, 'internal_error');
      return;
    }
    const knownImportId = task.importId;
    let state: ImportState;
    let current: UploadTask;

    if (knownImportId === null) {
      state = await this.complete(task, uploadId);
      current = await this.save({
        ...task,
        stage: 'importing',
        importId: state.importId,
        bytesAcknowledged: task.sizeBytes,
      });
    } else {
      current = await this.save({
        ...task,
        stage: 'importing',
        importId: knownImportId,
        bytesAcknowledged: task.sizeBytes,
      });
      state = await this.retryCall(() => this.gateway.importState(knownImportId));
    }
    if (this.stopped) return;

    for (let poll = 0; poll < this.maxPolls && !isTerminalImport(state); poll += 1) {
      const delay =
        this.pollDelaysMs[Math.min(poll, this.pollDelaysMs.length - 1)] ??
        this.pollDelaysMs[this.pollDelaysMs.length - 1] ??
        0;
      await this.sleep(delay);
      if (this.stopped) return;
      const importId = current.importId;
      if (importId === null) return;
      state = await this.retryCall(() => this.gateway.importState(importId));
      current = await this.save({
        ...current,
        trackId: state.trackId,
        errorCode: state.errorCode,
      });
      await this.emit();
    }

    if (!isTerminalImport(state)) {
      // Still running after the poll budget: leave the row `importing` and let a later pump (or
      // the next launch) pick it up. Not a failure — the worker may simply be busy, and the
      // import id is persisted.
      return;
    }
    if (isFailedImport(state)) {
      await this.fail(current, state.errorCode ?? 'import_failed');
      return;
    }
    await this.save({ ...current, stage: 'done', trackId: state.trackId });
  }

  /** `POST /uploads/{id}/complete`, tolerating the replay of an accepted one. */
  private async complete(task: UploadTask, uploadId: string): Promise<ImportState> {
    try {
      return await this.retryCall(() =>
        this.gateway.complete(uploadId, { idempotencyKey: task.openKey, sha256: task.sha256 }),
      );
    } catch (error) {
      // A kill between `complete`'s 202 and the local commit leaves a session the server already
      // considers completed; the replay answers 409 with the import id, which is all we need to
      // keep polling (`API.md` §7.1).
      if (isApiFailure(error) && error.kind === 'server') {
        const existing = replayImportId(error);
        if (existing !== null) {
          return { importId: existing, status: 'running', progress: 0, trackId: null, errorCode: null };
        }
      }
      throw error;
    }
  }

  // ---------------------------------------------------------------------------
  // Failures.
  // ---------------------------------------------------------------------------

  private async handleFailure(stale: UploadTask, failure: ApiFailure): Promise<void> {
    // The local variable can be older than the row: a chunk is acknowledged in `sendChunks`, and
    // a failure on the *next* chunk travels out of that method. Reading the row back is what
    // keeps the acknowledged indexes and bytes on a rate limit, instead of resetting them to
    // what the session said before the first chunk.
    const task = await this.latest(stale);
    if (failure.kind === 'server' && failure.code === 'rate_limited') {
      // Not a failure: the server asked the client to wait. The row keeps its session and the
      // bytes already acknowledged, and goes back to the queue. Failing it here is how a
      // 1,000-file import became 1,000 red rows.
      await this.save({ ...task, stage: 'queued', errorCode: null });
      return;
    }
    if (failure.kind === 'server') {
      if (failure.code === 'duplicate_track') {
        const existing = failure.details.existingTrackId;
        await this.markDuplicate(task, typeof existing === 'string' ? existing : null);
        return;
      }
      if (
        failure.code === 'not_found' &&
        task.uploadId !== null &&
        !this.reopened.has(task.localId)
      ) {
        // The session expired or the server forgot it (48 h idle, or a restart that lost the
        // staging directory). Re-create it exactly once and restart from byte 0, which is
        // honest: the staged bytes are gone.
        this.reopened.add(task.localId);
        const reopened = await this.save(
          copyUploadTask(task, { stage: 'queued', clearRemote: true, clearError: true }),
        );
        await this.runOne(reopened);
        return;
      }
    }
    const code = failure.kind === 'server' ? (failure.code ?? 'internal_error') : 'internal_error';
    await this.fail(task, code, failure);
  }

  private async fail(stale: UploadTask, code: UploadErrorCode, failure?: ApiFailure): Promise<void> {
    const task = await this.latest(stale);
    await this.save({ ...task, stage: 'failed', errorCode: code });
    this.onFailure(code, failure);
  }

  /** The persisted row for a local id, or the value in hand when it is already gone. */
  private async latest(task: UploadTask): Promise<UploadTask> {
    const rows = await this.queue.all();
    return rows.find((row) => row.localId === task.localId) ?? task;
  }

  private async markDuplicate(task: UploadTask, trackId: string | null): Promise<void> {
    await this.save({
      ...task,
      stage: 'duplicate',
      trackId,
      bytesAcknowledged: task.sizeBytes,
    });
  }

  // ---------------------------------------------------------------------------
  // Plumbing.
  // ---------------------------------------------------------------------------

  /**
   * Runs `call`, retrying only what a retry can fix: a 5xx, a 429, or no answer at all. A
   * deterministic 4xx fails immediately (`API.md` §5, "Client action").
   */
  private async retryCall<T>(call: () => Promise<T>): Promise<T> {
    let attempt = 0;
    for (;;) {
      try {
        return await call();
      } catch (error) {
        attempt += 1;
        if (!isApiFailure(error) || !failureRetryable(error) || attempt >= this.attempts || this.stopped) {
          throw error;
        }
        // Linear, not exponential: three attempts over 1.5 s is a blip, not a backoff policy.
        await this.sleep(this.retryDelayMs * attempt);
      }
    }
  }

  private async uploadLimitBytes(): Promise<number | null> {
    if (this.limitFetched) return this.uploadLimit;
    this.limitFetched = true;
    try {
      this.uploadLimit = await this.gateway.maxUploadBytes();
    } catch {
      // A server that will not tell us its limits does not block the upload; the server-side
      // 413 still lands on the row.
      this.uploadLimit = null;
    }
    return this.uploadLimit;
  }

  private async save(task: UploadTask): Promise<UploadTask> {
    // A cancelled batch is gone. Without this, a coroutine that was waiting on a retry when
    // "Stop all" was pressed would write its row back and the upload would resume by itself.
    if (this.stoppedIds.has(task.localId)) return task;
    return this.queue.save(task, { now: this.now() });
  }

  private async emit(): Promise<void> {
    if (this.disposed) return;
    const all = await this.queue.all();
    if (this.disposed) return;
    this.currentTasks = all;
    for (const listener of this.listeners) listener();
    const pending = all.filter((task) => !isTerminalStage(task.stage));
    if (pending.length === 0) return;
    await this.keepAlive.update(uploadNotificationLabel(pending));
  }
}

/** Bytes the server already holds, from the indexes it reports. */
function acknowledgedBytes(session: UploadSession, sizeBytes: number): number {
  let total = 0;
  for (const index of session.receivedChunks) {
    const offset = index * session.chunkSizeBytes;
    const remaining = sizeBytes - offset;
    if (remaining <= 0) continue;
    total += Math.min(remaining, session.chunkSizeBytes);
  }
  return total;
}

/** Narrows a thrown value to the client's failure taxonomy without importing `failureOf`. */
export function isApiFailure(error: unknown): error is ApiFailure {
  if (!error || typeof error !== 'object' || !('kind' in error)) return false;
  const kind = (error as { kind?: unknown }).kind;
  return kind === 'server' || kind === 'network' || kind === 'input';
}

/** Exported for the controller's failure surface: a code is all the row keeps. */
export function isServerCode(code: UploadErrorCode): code is ErrorCode {
  return code !== 'file_changed' && code !== 'file_unreadable';
}
