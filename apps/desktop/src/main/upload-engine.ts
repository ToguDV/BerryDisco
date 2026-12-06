import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, open, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import type {
  ImportJob,
  UploadRow,
  UploadSession,
} from '@berrydisco/contracts';
import {
  AbortedError,
  ApiClient,
  NetworkError,
  SignedOutError,
  type ApiResponse,
} from './api-client.js';
import type { SessionManager } from './session-manager.js';

const DEFAULT_ALLOWED_EXTENSIONS = [
  'flac',
  'mp3',
  'm4a',
  'aac',
  'ogg',
  'opus',
  'wav',
  'aiff',
];
const CHUNK_FALLBACK = 8_388_608;
const CONCURRENCY = 2;
const FILE = 'uploads.json';
const MAX_FILES_PER_ADD = 2000;
/** Attempts per request before a file waits for the window instead of failing. */
const MAX_ATTEMPTS = 3;
/** Exponential backoff for a 5xx or a dropped socket. */
const RETRY_BASE_MS = 900;
const RETRY_MAX_MS = 30_000;
/** Never hold a timer longer than this; the gate is re-checked instead. */
const MAX_WAIT_SLICE_MS = 60_000;
/** Used when a 429 arrives without `Retry-After`. */
const UNKNOWN_RATE_LIMIT_WAIT_MS = 5_000;

const MIME: Record<string, string> = {
  flac: 'audio/flac',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  opus: 'audio/opus',
  wav: 'audio/wav',
  aiff: 'audio/aiff',
};

type FailureStage = 'hash' | 'upload' | 'import';

interface StoredUpload extends UploadRow {
  idempotencyKey: string;
  completeKey: string;
  uploadId: string | null;
  importId: string | null;
  chunkSizeBytes: number;
  receivedChunks: number[];
  importStartedAt: string | null;
  failedStage: FailureStage | null;
  /** Epoch ms before which this row must not be started (`Retry-After`). */
  retryAt: number | null;
  albumHint?: { album?: string; albumArtist?: string; year?: number };
}

interface PersistedQueue {
  version: 1;
  rows: StoredUpload[];
}

class UploadFailure extends Error {
  constructor(
    readonly code: string,
    readonly stage: FailureStage,
  ) {
    super(code);
    this.name = 'UploadFailure';
  }
}

class CancelledError extends Error {
  constructor() {
    super('cancelled');
    this.name = 'CancelledError';
  }
}

/**
 * The server said "wait". This is not a failure: the row goes back to the queue
 * and waits, because a 429 that failed a file permanently is how a 1,000-file
 * import turned into 1,000 red rows (ADR-0004 amendment).
 */
class RateLimitedError extends Error {
  constructor(readonly retryAfterMs: number) {
    super('rate_limited');
    this.name = 'RateLimitedError';
  }
}

const PENDING_STATUSES = new Set<StoredUpload['status']>([
  'queued',
  'hashing',
  'uploading',
]);

function nowIso(): string {
  return new Date().toISOString();
}

function extensionOf(path: string): string {
  return extname(path).slice(1).toLowerCase();
}

function errorCodeOf(error: unknown): string {
  if (error instanceof UploadFailure) return error.code;
  if (error instanceof CancelledError) return 'cancelled';
  if (error instanceof SignedOutError) return 'auth_required';
  if (error instanceof NetworkError) return error.code;
  return 'internal_error';
}

function failureStageOf(error: unknown): FailureStage {
  return error instanceof UploadFailure ? error.stage : 'upload';
}

function existingTrackId(response: ApiResponse): string | null {
  const details = response.error?.details;
  const value = details?.existingTrackId;
  return typeof value === 'string' ? value : null;
}

async function hashFile(
  path: string,
  sizeBytes: number,
  onProgress: (ratio: number) => void,
  isCancelled: () => boolean,
): Promise<string> {
  const hash = createHash('sha256');
  let read = 0;
  const stream = createReadStream(path, { highWaterMark: 1024 * 1024 });
  for await (const chunk of stream) {
    if (isCancelled()) {
      stream.destroy();
      throw new CancelledError();
    }
    hash.update(chunk as Buffer);
    read += (chunk as Buffer).length;
    onProgress(sizeBytes > 0 ? Math.min(1, read / sizeBytes) : 0);
  }
  return hash.digest('hex');
}

async function readChunk(path: string, start: number, length: number): Promise<Buffer> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(length);
    let offset = 0;
    while (offset < length) {
      const { bytesRead } = await handle.read(buffer, offset, length - offset, start + offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset !== length) throw new UploadFailure('file_changed', 'upload');
    return buffer;
  } finally {
    await handle.close();
  }
}

async function expandPaths(paths: string[]): Promise<string[]> {
  const out: string[] = [];
  const walk = async (path: string, depth: number): Promise<void> => {
    if (out.length >= MAX_FILES_PER_ADD || depth > 16) return;
    const linkInfo = await lstat(path).catch(() => null);
    if (!linkInfo || linkInfo.isSymbolicLink()) return;
    const info = await stat(path).catch(() => null);
    if (!info) return;
    if (info.isDirectory()) {
      const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        await walk(join(path, entry.name), depth + 1);
      }
      return;
    }
    if (info.isFile()) out.push(resolve(path));
  };
  for (const path of paths) await walk(resolve(path), 0);
  return out.slice(0, MAX_FILES_PER_ADD);
}

/**
 * Resumable upload engine. Owns file handles, the persisted queue and the import
 * poller, so a renderer reload or navigation never cancels a transfer.
 */
export interface UploadEngineOptions {
  /** Files in flight. Two, because the limit this protects is the server's. */
  concurrency?: number;
  maxAttempts?: number;
  retryBaseMs?: number;
}

export class UploadEngine {
  private rows: StoredUpload[] = [];
  private active = new Set<string>();
  private polling = new Set<string>();
  private removed = new Set<string>();
  private emitTimer: NodeJS.Timeout | null = null;
  private persistTimer: NodeJS.Timeout | null = null;
  private pumpTimer: NodeJS.Timeout | null = null;
  private pumpTimerAt = 0;
  private readonly sleeps = new Set<NodeJS.Timeout>();
  private abort = new AbortController();
  /** Bumped by `cancelAll`: a continuation from an older generation must stop. */
  private epoch = 0;
  /** Epoch ms before which no request is sent, from the last 429. */
  private gateUntil = 0;
  private readonly concurrency: number;
  private readonly maxAttempts: number;
  private readonly retryBaseMs: number;
  private loaded = false;
  private listeners = new Set<(rows: UploadRow[]) => void>();

  constructor(
    private readonly directory: string,
    private readonly api: ApiClient,
    private readonly session: SessionManager,
    options: UploadEngineOptions = {},
  ) {
    this.concurrency = Math.max(1, options.concurrency ?? CONCURRENCY);
    this.maxAttempts = Math.max(1, options.maxAttempts ?? MAX_ATTEMPTS);
    this.retryBaseMs = Math.max(1, options.retryBaseMs ?? RETRY_BASE_MS);
  }

  async init(): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    try {
      const parsed = JSON.parse(await readFile(join(this.directory, FILE), 'utf8')) as PersistedQueue;
      if (Array.isArray(parsed.rows)) {
        this.rows = parsed.rows.map((row) => this.normalize(row));
      }
    } catch {
      this.rows = [];
    }
    this.loaded = true;
    for (const row of this.rows) {
      // The old engine failed a row when a 429 exhausted its retries, so an
      // interrupted import is on disk as a wall of `rate_limited` failures.
      // Nothing is wrong with those files: put them back in the queue.
      if (row.errorCode === 'rate_limited') {
        row.status = 'queued';
        row.errorCode = null;
        row.failedStage = null;
        row.retryAt = null;
      }
      if (row.status === 'hashing' || row.status === 'uploading') {
        row.status = 'queued';
        row.failedStage = null;
      } else if (row.status === 'importing' && !row.importId) {
        row.status = 'failed';
        row.errorCode = 'import_failed';
        row.failedStage = 'import';
      }
    }
    await this.persistNow();
  }

  private normalize(row: StoredUpload): StoredUpload {
    return {
      ...row,
      idempotencyKey: row.idempotencyKey || randomUUID(),
      completeKey: row.completeKey || randomUUID(),
      uploadId: row.uploadId ?? null,
      importId: row.importId ?? null,
      chunkSizeBytes: row.chunkSizeBytes || CHUNK_FALLBACK,
      receivedChunks: Array.isArray(row.receivedChunks) ? row.receivedChunks : [],
      importStartedAt: row.importStartedAt ?? null,
      failedStage: row.failedStage ?? null,
      retryAt: typeof row.retryAt === 'number' ? row.retryAt : null,
      errorCode: row.errorCode ?? null,
      trackId: row.trackId ?? null,
      trackTitle: row.trackTitle ?? null,
      existingTrackId: row.existingTrackId ?? null,
      sha256: row.sha256 ?? null,
      bytesSent: row.bytesSent ?? 0,
      receivedBytes: row.receivedBytes ?? 0,
      progress: row.progress ?? 0,
      resets: row.resets ?? 0,
    };
  }

  onChange(listener: (rows: UploadRow[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  list(): UploadRow[] {
    return this.rows.filter((row) => !this.removed.has(row.id)).map((row) => this.publicRow(row));
  }

  private publicRow(row: StoredUpload): UploadRow {
    return {
      id: row.id,
      serverUrl: row.serverUrl,
      path: row.path,
      filename: row.filename,
      sizeBytes: row.sizeBytes,
      sha256: row.sha256,
      status: row.status,
      errorCode: row.errorCode,
      trackId: row.trackId,
      trackTitle: row.trackTitle,
      existingTrackId: row.existingTrackId,
      bytesSent: row.bytesSent,
      receivedBytes: row.receivedBytes,
      progress: row.progress,
      resets: row.resets,
      retryAfterMs: row.retryAt === null ? null : Math.max(0, row.retryAt - Date.now()),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private emit(): void {
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      const snapshot = this.list();
      for (const listener of this.listeners) listener(snapshot);
    }, 180);
  }

  private schedulePersist(): void {
    if (!this.loaded || this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persistNow();
    }, 700);
  }

  async persistNow(): Promise<void> {
    if (!this.loaded) return;
    const target = join(this.directory, FILE);
    const temp = `${target}.${randomUUID()}.tmp`;
    const payload: PersistedQueue = { version: 1, rows: this.rows };
    await writeFile(temp, `${JSON.stringify(payload)}\n`, { mode: 0o600 });
    await rename(temp, target);
  }

  async close(): Promise<void> {
    if (this.emitTimer) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.clearTimers();
    await this.persistNow();
  }

  private clearTimers(): void {
    if (this.pumpTimer) {
      clearTimeout(this.pumpTimer);
      this.pumpTimer = null;
      this.pumpTimerAt = 0;
    }
    for (const timer of this.sleeps) clearTimeout(timer);
    this.sleeps.clear();
  }

  /**
   * A cancellable delay. `cancelAll` clears these, which is what keeps a 429
   * backoff from waking up and resurrecting an upload the user stopped.
   */
  private wait(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    const signal = this.abort.signal;
    if (signal.aborted) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const done = (): void => {
        this.sleeps.delete(timer);
        signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, Math.min(ms, MAX_WAIT_SLICE_MS));
      this.sleeps.add(timer);
      signal.addEventListener('abort', done, { once: true });
    });
  }

  /** Waits out the current `Retry-After` window, with jitter so rows desync. */
  private async waitForGate(): Promise<void> {
    const remaining = this.gateUntil - Date.now();
    if (remaining <= 0) return;
    const jitter = Math.floor(Math.random() * Math.min(1_000, Math.max(1, remaining / 4)));
    await this.wait(remaining + jitter);
  }

  /** Records a `429` and returns how long the caller should wait. */
  private noteRateLimit(retryAfterMs: number | null): number {
    const wait = retryAfterMs && retryAfterMs > 0 ? retryAfterMs : UNKNOWN_RATE_LIMIT_WAIT_MS;
    this.gateUntil = Math.max(this.gateUntil, Date.now() + wait);
    return wait;
  }

  private schedulePumpAt(time: number): void {
    const delay = Math.max(0, time - Date.now());
    // Re-arming an earlier timer would lose the later one; re-arming a later
    // timer is harmless because `pump()` re-checks each row's own wait.
    if (this.pumpTimer && this.pumpTimerAt <= time) return;
    if (this.pumpTimer) clearTimeout(this.pumpTimer);
    this.pumpTimerAt = time;
    this.pumpTimer = setTimeout(() => {
      this.pumpTimer = null;
      this.pumpTimerAt = 0;
      this.pump();
    }, Math.min(delay, MAX_WAIT_SLICE_MS) + 25);
    this.pumpTimer.unref?.();
  }

  private nextDelay(delay: number): number {
    return Math.min(RETRY_MAX_MS, Math.round(delay * 2));
  }

  private touch(row: StoredUpload): void {
    row.updatedAt = nowIso();
    this.emit();
    this.schedulePersist();
  }

  private allowedExtensions(): Set<string> {
    const info = this.session.state().serverInfo;
    const list = info?.limits.allowedCodecs ?? DEFAULT_ALLOWED_EXTENSIONS;
    return new Set(list.map((value) => value.toLowerCase()));
  }

  async addPaths(
    paths: string[],
    albumHint?: { album?: string; albumArtist?: string; year?: number },
  ): Promise<UploadRow[]> {
    const serverUrl = this.session.serverUrl;
    if (!serverUrl || !this.session.signedIn) {
      throw new SignedOutError();
    }
    const expanded = await expandPaths(paths);
    const allowed = this.allowedExtensions();
    const maxBytes = this.session.state().serverInfo?.limits.maxUploadBytes ?? 2_147_483_648;
    const created: StoredUpload[] = [];
    for (const path of expanded) {
      const ext = extensionOf(path);
      const info = await stat(path).catch(() => null);
      const filename = basename(path);
      const base: StoredUpload = {
        id: randomUUID(),
        serverUrl,
        path,
        filename,
        sizeBytes: info?.isFile() ? info.size : 0,
        sha256: null,
        status: 'queued',
        errorCode: null,
        trackId: null,
        trackTitle: null,
        existingTrackId: null,
        bytesSent: 0,
        receivedBytes: 0,
        progress: 0,
        resets: 0,
        retryAfterMs: null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
        idempotencyKey: randomUUID(),
        completeKey: randomUUID(),
        uploadId: null,
        importId: null,
        chunkSizeBytes: CHUNK_FALLBACK,
        receivedChunks: [],
        importStartedAt: null,
        failedStage: null,
        retryAt: null,
        albumHint,
      };
      if (!info?.isFile()) {
        base.status = 'failed';
        base.errorCode = 'file_missing';
      } else if (!allowed.has(ext)) {
        base.status = 'failed';
        base.errorCode = 'unsupported_codec';
      } else if (base.sizeBytes < 1) {
        base.status = 'failed';
        base.errorCode = 'validation_failed';
      } else if (base.sizeBytes > maxBytes) {
        base.status = 'failed';
        base.errorCode = 'payload_too_large';
      }
      this.rows.push(base);
      created.push(base);
    }
    await this.persistNow();
    this.emitNow();
    this.pump();
    return created.map((row) => this.publicRow(row));
  }

  private emitNow(): void {
    if (this.emitTimer) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    const snapshot = this.list();
    for (const listener of this.listeners) listener(snapshot);
  }

  pump(): void {
    if (!this.session.signedIn) return;
    const serverUrl = this.session.serverUrl;
    if (!serverUrl) return;

    const now = Date.now();
    for (const row of this.rows) {
      if (this.removed.has(row.id)) continue;
      if (row.status === 'importing' && row.importId && !this.polling.has(row.id)) {
        void this.poll(row);
      }
    }

    let activeCount = this.active.size;
    for (const row of this.rows) {
      if (activeCount >= this.concurrency) break;
      if (this.removed.has(row.id) || this.active.has(row.id)) continue;
      if (row.status !== 'queued') continue;
      // Paced, not piled on: a row that is waiting out a `Retry-After` is not
      // started early, and the pump wakes when its window opens.
      if (row.retryAt !== null && row.retryAt > now) {
        this.schedulePumpAt(row.retryAt);
        continue;
      }
      if (row.serverUrl !== serverUrl) {
        row.status = 'failed';
        row.errorCode = 'server_changed';
        row.failedStage = 'upload';
        this.touch(row);
        continue;
      }
      activeCount += 1;
      this.active.add(row.id);
      void this.processRow(row)
        .catch(() => undefined)
        .finally(() => {
          this.active.delete(row.id);
          this.pump();
        });
    }
  }

  private isCancelled(row: StoredUpload): boolean {
    return row.status === 'cancelled' || this.removed.has(row.id);
  }

  private async processRow(row: StoredUpload): Promise<void> {
    const epoch = this.epoch;
    try {
      const info = await stat(row.path).catch(() => null);
      if (!info?.isFile()) throw new UploadFailure('file_missing', 'hash');
      if (info.size !== row.sizeBytes) throw new UploadFailure('file_changed', 'hash');

      if (!row.sha256) {
        row.status = 'hashing';
        row.progress = 0;
        row.failedStage = null;
        this.touch(row);
        const sha = await hashFile(
          row.path,
          row.sizeBytes,
          (ratio) => {
            // Hashing occupies the first 15% so the row never goes backwards
            // when the byte transfer starts.
            row.progress = Math.min(0.15, ratio * 0.15);
            this.touch(row);
          },
          () => this.isCancelled(row),
        );
        row.sha256 = sha;
        row.progress = 0.15;
        row.bytesSent = 0;
        row.receivedBytes = 0;
      }

      row.status = 'uploading';
      row.failedStage = null;
      row.retryAt = null;
      this.touch(row);

      for (;;) {
        const session = await this.ensureSession(row);
        if (this.isCancelled(row)) throw new CancelledError();
        try {
          await this.uploadChunks(row, session);
          break;
        } catch (error) {
          if (error instanceof UploadFailure && error.code === 'upload_session_lost' && row.resets === 0) {
            row.resets = 1;
            row.uploadId = null;
            row.chunkSizeBytes = CHUNK_FALLBACK;
            row.receivedChunks = [];
            row.receivedBytes = 0;
            row.bytesSent = 0;
            row.progress = 0;
            row.idempotencyKey = randomUUID();
            row.completeKey = randomUUID();
            this.touch(row);
            continue;
          }
          throw error;
        }
      }

      if (this.isCancelled(row)) throw new CancelledError();
      row.progress = 1;
      row.bytesSent = row.sizeBytes;
      row.receivedBytes = row.sizeBytes;
      this.touch(row);

      const job = await this.complete(row);
      if (!job) return;
      row.importId = job.importId;
      row.importStartedAt = nowIso();
      row.status = 'importing';
      row.failedStage = null;
      row.trackId = job.trackId;
      this.touch(row);
      await this.persistNow();
      void this.poll(row);
    } catch (error) {
      // `Stop all` cleared this row and its timers; nothing may write it back.
      if (epoch !== this.epoch || !this.rows.includes(row)) return;
      if (error instanceof RateLimitedError) {
        // Paused, not failed: the bytes already sent stay sent, the session
        // stays open, and the row restarts when the window opens.
        const retryAt = Date.now() + error.retryAfterMs;
        row.status = 'queued';
        row.errorCode = null;
        row.failedStage = null;
        row.retryAt = retryAt;
        this.touch(row);
        await this.persistNow();
        this.schedulePumpAt(retryAt);
        return;
      }
      if (row.status === 'duplicate') {
        this.touch(row);
        await this.persistNow();
        return;
      }
      if (error instanceof CancelledError || this.isCancelled(row)) {
        row.status = 'cancelled';
        row.errorCode = null;
        this.touch(row);
        await this.cancelRemote(row);
        await this.persistNow();
        return;
      }
      row.status = 'failed';
      row.errorCode = errorCodeOf(error);
      row.failedStage = failureStageOf(error);
      this.touch(row);
      await this.persistNow();
    }
  }

  /**
   * One request, paced.
   *
   * `API.md` §11: a `429` is answered by waiting `Retry-After` — never by
   * retrying immediately, which is what turned one refusal into a burst — and
   * after the attempts are spent the transfer waits for the window instead of
   * failing the file. A `5xx` or a dropped socket keeps exponential backoff.
   */
  private async retryingRequest(
    path: string,
    options: Parameters<ApiClient['request']>[1],
    row?: StoredUpload,
    attempts = this.maxAttempts,
  ): Promise<ApiResponse> {
    const epoch = this.epoch;
    let delay = this.retryBaseMs;
    for (let attempt = 0; ; attempt += 1) {
      await this.waitForGate();
      this.assertLive(epoch);
      try {
        const response = await this.api.request(path, {
          ...options,
          signal: this.abort.signal,
        });
        if (response.error?.status === 429) {
          const wait = this.noteRateLimit(response.retryAfterMs);
          // Publish the wait immediately: the drawer shows one `Paused · 43 min`
          // line instead of a red row per file (`DESIGN.md` §7).
          if (row && this.rows.includes(row)) {
            row.retryAt = Date.now() + wait;
            this.touch(row);
          }
          if (attempt < attempts) {
            await this.wait(wait);
            this.assertLive(epoch);
            continue;
          }
          throw new RateLimitedError(response.retryAfterMs ?? wait);
        }
        if (row && row.retryAt !== null && this.rows.includes(row)) {
          row.retryAt = null;
          this.touch(row);
        }
        const retryable = response.error?.status != null && response.error.status >= 500;
        if (retryable && attempt < attempts) {
          await this.wait(delay);
          delay = this.nextDelay(delay);
          this.assertLive(epoch);
          continue;
        }
        return response;
      } catch (error) {
        if (error instanceof RateLimitedError || error instanceof SignedOutError) throw error;
        if (error instanceof AbortedError) throw new CancelledError();
        if (error instanceof NetworkError && attempt < attempts) {
          await this.wait(delay);
          delay = this.nextDelay(delay);
          this.assertLive(epoch);
          continue;
        }
        throw error;
      }
    }
  }

  /** Throws when `Stop all` (or a newer generation) took over while we waited. */
  private assertLive(epoch: number): void {
    if (epoch !== this.epoch || this.abort.signal.aborted) throw new CancelledError();
  }

  private async ensureSession(row: StoredUpload): Promise<UploadSession> {
    if (row.uploadId) {
      const response = await this.retryingRequest(`/uploads/${row.uploadId}`, { method: 'GET' }, row);
      if (response.status === 404) {
        throw new UploadFailure('upload_session_lost', 'upload');
      }
      if (response.error) throw new UploadFailure(response.error.code, 'upload');
      const session = response.data as UploadSession;
      if (session.status !== 'open') {
        throw new UploadFailure(
          session.status === 'completed' ? 'upload_already_completed' : 'upload_session_lost',
          'upload',
        );
      }
      if (session.alreadyExists) {
        row.status = 'duplicate';
        row.existingTrackId = session.existingTrackId;
        row.errorCode = null;
        this.touch(row);
        throw new CancelledError();
      }
      row.chunkSizeBytes = session.chunkSizeBytes;
      row.receivedChunks = session.receivedChunks;
      row.receivedBytes = session.receivedBytes;
      row.bytesSent = session.receivedBytes;
      row.progress =
        row.sizeBytes > 0 ? 0.15 + 0.85 * Math.min(1, session.receivedBytes / row.sizeBytes) : 0.15;
      this.touch(row);
      return session;
    }

    const response = await this.retryingRequest('/uploads', {
      method: 'POST',
      body: {
        filename: row.filename,
        sizeBytes: row.sizeBytes,
        sha256: row.sha256 ?? undefined,
        ...(MIME[extensionOf(row.path)] ? { contentType: MIME[extensionOf(row.path)] } : {}),
        ...(row.albumHint ? { albumHint: row.albumHint } : {}),
      },
      headers: { 'idempotency-key': row.idempotencyKey },
      timeoutMs: 60_000,
    }, row);
    if (response.error) {
      if (response.error.code === 'duplicate_track') {
        row.status = 'duplicate';
        row.existingTrackId = existingTrackId(response);
        row.errorCode = null;
        this.touch(row);
        throw new CancelledError();
      }
      if (
        response.error.code === 'conflict' &&
        response.error.details?.reason === 'insufficient_storage'
      ) {
        throw new UploadFailure('insufficient_storage', 'upload');
      }
      throw new UploadFailure(response.error.code, 'upload');
    }
    const session = response.data as UploadSession;
    row.uploadId = session.uploadId;
    row.chunkSizeBytes = session.chunkSizeBytes;
    row.receivedChunks = session.receivedChunks;
    row.receivedBytes = session.receivedBytes;
    row.bytesSent = session.receivedBytes;
    row.progress =
      row.sizeBytes > 0 ? 0.15 + 0.85 * Math.min(1, session.receivedBytes / row.sizeBytes) : 0.15;
    if (session.alreadyExists) {
      row.status = 'duplicate';
      row.existingTrackId = session.existingTrackId;
      row.errorCode = null;
      this.touch(row);
      throw new CancelledError();
    }
    this.touch(row);
    return session;
  }

  private async uploadChunks(row: StoredUpload, session: UploadSession): Promise<void> {
    if (!row.uploadId) throw new UploadFailure('upload_session_lost', 'upload');
    const chunkSize = row.chunkSizeBytes || session.chunkSizeBytes || CHUNK_FALLBACK;
    const received = new Set<number>(session.receivedChunks);
    let acknowledged = session.receivedBytes;
    const chunkCount = Math.max(
      1,
      session.chunkCount || Math.ceil(row.sizeBytes / chunkSize),
    );

    for (let index = 0; index < chunkCount; index += 1) {
      if (this.isCancelled(row)) throw new CancelledError();
      if (received.has(index)) continue;
      const start = index * chunkSize;
      const length = Math.min(chunkSize, row.sizeBytes - start);
      if (length <= 0) continue;
      const end = start + length - 1;
      const body = await readChunk(row.path, start, length);
      const response = await this.retryingRequest(
        `/uploads/${row.uploadId}/chunks/${index}`,
        {
          method: 'PUT',
          body,
          headers: {
            'content-range': `bytes ${start}-${end}/${row.sizeBytes}`,
            'content-type': 'application/octet-stream',
          },
          timeoutMs: 120_000,
        },
        row,
      );
      if (response.status === 204) {
        received.add(index);
        acknowledged += length;
        row.receivedChunks = [...received].sort((a, b) => a - b);
        row.receivedBytes = acknowledged;
        row.bytesSent = acknowledged;
        row.progress =
          row.sizeBytes > 0 ? 0.15 + 0.85 * Math.min(1, acknowledged / row.sizeBytes) : 0.15;
        this.touch(row);
        continue;
      }
      if (response.status === 404) throw new UploadFailure('upload_session_lost', 'upload');
      if (response.error?.code === 'duplicate_track') {
        row.status = 'duplicate';
        row.existingTrackId = existingTrackId(response);
        this.touch(row);
        throw new CancelledError();
      }
      throw new UploadFailure(response.error?.code ?? 'internal_error', 'upload');
    }
  }

  private async complete(row: StoredUpload): Promise<ImportJob | null> {
    if (!row.uploadId) throw new UploadFailure('upload_session_lost', 'upload');
    const response = await this.retryingRequest(`/uploads/${row.uploadId}/complete`, {
      method: 'POST',
      body: { sha256: row.sha256 ?? undefined },
      headers: { 'idempotency-key': row.completeKey },
      timeoutMs: 90_000,
    }, row);
    if (response.status === 202 && response.data) {
      return response.data as ImportJob;
    }
    if (response.status === 409 && response.error?.code === 'duplicate_track') {
      row.status = 'duplicate';
      row.existingTrackId = existingTrackId(response);
      row.errorCode = null;
      this.touch(row);
      return null;
    }
    if (response.status === 201 && response.data) {
      const session = response.data as UploadSession;
      if (session.alreadyExists) {
        row.status = 'duplicate';
        row.existingTrackId = session.existingTrackId;
        row.errorCode = null;
        this.touch(row);
        return null;
      }
    }
    if (response.error) throw new UploadFailure(response.error.code, 'upload');
    throw new UploadFailure('internal_error', 'upload');
  }

  private async poll(row: StoredUpload): Promise<void> {
    if (this.polling.has(row.id) || !row.importId) return;
    this.polling.add(row.id);
    try {
      const started = row.importStartedAt ? Date.parse(row.importStartedAt) : Date.now();
      let networkFailures = 0;
      for (;;) {
        if (this.isCancelled(row)) return;
        let response: ApiResponse<ImportJob>;
        try {
          response = await this.api.request<ImportJob>(`/imports/${row.importId}`);
        } catch (error) {
          if (error instanceof SignedOutError) throw new UploadFailure('auth_required', 'import');
          networkFailures += 1;
          if (networkFailures >= 10) {
            throw new UploadFailure('network_unreachable', 'import');
          }
          await this.wait(5_000);
          if (this.isCancelled(row)) return;
          continue;
        }
        networkFailures = 0;
        if (response.error) {
          if (response.error.status === 404) {
            throw new UploadFailure('import_not_found', 'import');
          }
          if (response.error.status === 429) {
            const wait = this.noteRateLimit(response.retryAfterMs);
            row.retryAt = Date.now() + wait;
            this.touch(row);
            await this.wait(wait);
            if (this.isCancelled(row)) return;
            continue;
          }
          if (response.error.status && response.error.status >= 500) {
            await this.wait(5_000);
            if (this.isCancelled(row)) return;
            continue;
          }
          throw new UploadFailure(response.error.code, 'import');
        }
        if (row.retryAt !== null) {
          row.retryAt = null;
          this.touch(row);
        }
        const job = response.data as ImportJob;
        if (job.status === 'succeeded' || job.status === 'partial') {
          row.status = 'done';
          row.errorCode = null;
          row.failedStage = null;
          row.progress = 1;
          row.trackId = job.trackId;
          if (job.trackId) {
            const track = await this.api.request<{ title: string }>(`/tracks/${job.trackId}`).catch(() => null);
            if (track && !track.error && track.data) row.trackTitle = track.data.title;
          }
          this.touch(row);
          await this.persistNow();
          return;
        }
        if (job.status === 'failed') {
          row.status = 'failed';
          row.errorCode = job.error?.code ?? 'import_failed';
          row.failedStage = 'import';
          this.touch(row);
          await this.persistNow();
          return;
        }
        if (Date.now() - started > 10 * 60_000) {
          throw new UploadFailure('import_timeout', 'import');
        }
        const elapsed = Date.now() - started;
        await this.wait(elapsed > 30_000 ? 5_000 : 1_000);
      }
    } catch (error) {
      if (this.isCancelled(row)) {
        row.status = 'cancelled';
        this.touch(row);
        return;
      }
      row.status = 'failed';
      row.errorCode = errorCodeOf(error);
      row.failedStage = failureStageOf(error);
      this.touch(row);
      await this.persistNow();
    } finally {
      this.polling.delete(row.id);
    }
  }

  private async cancelRemote(row: StoredUpload): Promise<void> {
    if (!row.uploadId) return;
    try {
      await this.api.request(`/uploads/${row.uploadId}`, {
        method: 'DELETE',
        timeoutMs: 10_000,
        signal: this.abort.signal,
      });
    } catch {
      // Best effort; the server reaps expired sessions after 48 h (`library.gc`).
    }
    row.uploadId = null;
  }

  async retry(id: string): Promise<UploadRow> {
    const row = this.rows.find((candidate) => candidate.id === id && !this.removed.has(id));
    if (!row) throw new Error('upload_not_found');
    if (row.status === 'done' || row.status === 'duplicate') {
      throw new Error('upload_not_retryable');
    }
    if (row.errorCode === 'import_timeout' && row.importId) {
      row.status = 'importing';
      row.errorCode = null;
      row.failedStage = null;
      this.touch(row);
      await this.persistNow();
      this.emitNow();
      this.pump();
      return this.publicRow(row);
    }
    if (
      row.errorCode === 'upload_session_lost' ||
      row.errorCode === 'upload_already_completed' ||
      row.errorCode === 'checksum_mismatch' ||
      row.errorCode === 'file_changed'
    ) {
      row.uploadId = null;
      row.sha256 = row.errorCode === 'checksum_mismatch' || row.errorCode === 'file_changed'
        ? null
        : row.sha256;
      row.resets = 0;
      row.receivedChunks = [];
      row.receivedBytes = 0;
      row.bytesSent = 0;
      row.progress = 0;
      row.idempotencyKey = randomUUID();
      row.completeKey = randomUUID();
    }
    if (row.failedStage === 'import' || row.importId) {
      row.importId = null;
      row.uploadId = null;
      row.idempotencyKey = randomUUID();
      row.completeKey = randomUUID();
      row.receivedChunks = [];
      row.receivedBytes = 0;
      row.bytesSent = 0;
      row.progress = 0;
      row.resets = 0;
    }
    row.status = 'queued';
    row.errorCode = null;
    row.failedStage = null;
    row.retryAt = null;
    this.touch(row);
    await this.persistNow();
    this.emitNow();
    this.pump();
    return this.publicRow(row);
  }

  /**
   * "Stop all": the whole folder, not one row at a time.
   *
   * It stops (not hides): in-flight chunk requests are aborted through the one
   * controller, pending retry/backoff timers are cleared so a `Retry-After`
   * cannot wake a cancelled transfer, queued rows never start, and the stopped
   * rows leave the persisted queue. Every open session is discarded with the
   * documented `DELETE /uploads/{id}` (`API.md` §7.1) — there is no invented
   * route, and anything that slips through is reaped by `library.gc` after the
   * 48 h idle expiry.
   *
   * Rows already `importing` are left alone: the bytes are on the server and the
   * import is already queued, so the track will appear whether or not we keep
   * polling. Tracks that finished importing stay imported.
   */
  async cancelAll(): Promise<{ cancelled: number }> {
    this.epoch += 1;
    this.abort.abort();
    this.abort = new AbortController();
    this.clearTimers();
    this.gateUntil = 0;

    const stopped = this.rows.filter((row) => PENDING_STATUSES.has(row.status));
    const stoppedIds = new Set(stopped.map((row) => row.id));
    for (const row of stopped) this.removed.add(row.id);
    this.rows = this.rows.filter((row) => !stoppedIds.has(row.id));

    await Promise.all(
      stopped.map(async (row) => {
        if (row.uploadId) await this.cancelRemote(row);
      }),
    );

    await this.persistNow();
    this.emitNow();
    return { cancelled: stopped.length };
  }

  async cancel(id: string): Promise<UploadRow> {
    const row = this.rows.find((candidate) => candidate.id === id && !this.removed.has(id));
    if (!row) throw new Error('upload_not_found');
    if (row.status === 'done' || row.status === 'duplicate') throw new Error('upload_not_cancellable');
    if (row.status === 'importing') throw new Error('upload_not_cancellable');
    row.status = 'cancelled';
    row.errorCode = null;
    this.touch(row);
    await this.persistNow();
    this.emitNow();
    return this.publicRow(row);
  }

  async remove(id: string): Promise<void> {
    const index = this.rows.findIndex((candidate) => candidate.id === id);
    if (index === -1) return;
    const [row] = this.rows.splice(index, 1);
    if (!row) return;
    this.removed.add(id);
    if (row.uploadId) await this.cancelRemote(row);
    await this.persistNow();
    this.emitNow();
  }

  async clearSettled(): Promise<void> {
    const before = this.rows.length;
    this.rows = this.rows.filter(
      (row) =>
        row.status !== 'done' &&
        row.status !== 'failed' &&
        row.status !== 'duplicate' &&
        row.status !== 'cancelled',
    );
    if (this.rows.length !== before) {
      await this.persistNow();
      this.emitNow();
    }
  }
}
