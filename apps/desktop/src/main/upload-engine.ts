import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { MAX_IMPORT_BATCH } from '@berrydisco/contracts';
import type {
  ImportJob,
  ImportJobList,
  UploadRetryManyResult,
  UploadRow,
  UploadsDelta,
  UploadsSnapshot,
  UploadSession,
} from '@berrydisco/contracts';
import {
  AbortedError,
  ApiClient,
  NetworkError,
  SignedOutError,
  type ApiResponse,
} from './api-client.js';
import { logger as defaultLogger, type Logger } from './logger.js';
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
/** One add, one ceiling. Applied once, after collection, over a deterministic list. */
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
/** Coalescing window for the queue file: 500 finishing rows are one write, not 500. */
const PERSIST_DEBOUNCE_MS = 700;
/** Status polls in flight at once, across every importing row. */
const POLL_CONCURRENCY = 3;
/**
 * Import ids one poll may carry: the contract's `ids` ceiling. A tick batches
 * every due row into one request, so a 500-row import is five requests a tick,
 * not 500 (`GET /imports?ids=`, API.md §11).
 */
const POLLS_PER_REQUEST = MAX_IMPORT_BATCH;
/** `GET /imports?ids=` cadence (`design/DESIGN.md` §5.3 step 6: 1 s, then 5 s after 30 s). */
const POLL_FAST_MS = 1_000;
const POLL_SLOW_MS = 5_000;
const POLL_SLOW_AFTER_MS = 30_000;
/** An import that has not settled in this long is failed (`import_timeout`). */
const IMPORT_TIMEOUT_MS = 10 * 60_000;
/** Backoff for one row when the poll request fails without a status. */
const POLL_RETRY_MS = 5_000;
/** Consecutive failures before the row is failed instead of retried. */
const POLL_MAX_FAILURES = 10;
/** sha256 workers. Two, because the engine uploads two files at a time. */
const HASH_WORKERS = 2;
/**
 * Coalescing window for one delta.
 *
 * The drawer samples progress at 10 Hz (`DESIGN.md` §5.3) and the window is the only
 * consumer, so anything shorter is messages nobody reads. The timer is global: 500 rows
 * changing in one tick produce one delta, never 500.
 */
const EMIT_DEBOUNCE_MS = 180;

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

/** A file the selection already stat'd, so the engine never stats it again. */
export interface PathWithSize {
  path: string;
  /** Bytes as the walk saw them. `addPaths` does not stat a path that has one. */
  sizeBytes: number;
}

/** Acknowledged chunk indexes as inclusive runs: `[[0,4],[6,6]]`. */
type ChunkRanges = ReadonlyArray<readonly [number, number]>;

/** The persisted row: an `UploadRow` plus everything a restart needs to resume. */
export interface StoredUpload extends UploadRow {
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

/** `uploads.json` as this engine wrote it before ranges existed. Read, never written. */
interface PersistedQueueV1 {
  version: 1;
  rows: StoredUpload[];
}

/** `uploads.json` v2: acknowledged chunks as runs, 8 bytes the row instead of 1641. */
interface PersistedRowV2 extends Omit<StoredUpload, 'receivedChunks'> {
  chunkRanges: ChunkRanges;
}

interface PersistedQueueV2 {
  version: 2;
  rows: PersistedRowV2[];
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

/**
 * The wait the drawer shows, in whole seconds; `null` when the row is not waiting.
 *
 * `retryAfterMs` counts down by itself, so a row paused by a `429` looks different on
 * every tick. `formatWait` rounds to seconds, so anything finer is a message that cannot
 * change a pixel — and at 500 paused rows it would rebuild the full snapshot every tick.
 */
function waitSecOf(row: { retryAt: number | null }, now: number): number | null {
  return row.retryAt === null ? null : Math.ceil(Math.max(0, row.retryAt - now) / 1000);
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

/** Keeps an acknowledged-index list sorted without re-sorting it per chunk. */
function insertChunkIndex(sorted: number[], index: number): void {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sorted[mid]! < index) low = mid + 1;
    else high = mid;
  }
  if (sorted[low] === index) return;
  sorted.splice(low, 0, index);
}

/** `[[0,4],[6,6]]` from a sorted, de-duplicated index list. */
function toChunkRanges(sorted: readonly number[]): ChunkRanges {
  const ranges: Array<[number, number]> = [];
  for (const index of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && index === last[1] + 1) last[1] = index;
    else ranges.push([index, index]);
  }
  return ranges;
}

function expandChunkRanges(ranges: ChunkRanges): number[] {
  const out: number[] = [];
  for (const range of ranges) {
    const [start, end] = range;
    if (!Number.isInteger(start) || !Number.isInteger(end) || end < start) continue;
    for (let index = start; index <= end; index += 1) out.push(index);
  }
  return out;
}

/**
 * Reads either queue version.
 *
 * v1 stored every acknowledged chunk index as a number: 1641 bytes for a 2 GB
 * file at `CHUNK_SIZE_BYTES`. v2 stores runs. The file on disk may be either,
 * because a downgrade writes v1 and a crash can leave last week's file behind.
 */
function readPersistedRows(parsed: unknown): StoredUpload[] {
  if (!parsed || typeof parsed !== 'object') return [];
  const queue = parsed as { version?: unknown; rows?: unknown };
  if (!Array.isArray(queue.rows)) return [];
  return queue.rows.map((raw) => {
    const { chunkRanges, ...rest } = raw as StoredUpload & { chunkRanges?: ChunkRanges };
    const receivedChunks = Array.isArray(chunkRanges)
      ? expandChunkRanges(chunkRanges)
      : Array.isArray(rest.receivedChunks)
        ? [...rest.receivedChunks].sort((left, right) => left - right)
        : [];
    return { ...rest, receivedChunks };
  });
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

interface HashDigest {
  sha256: string;
  /** Size and mtime as the reader saw them: a file rewritten mid-hash is not the file we send. */
  sizeBytes: number;
  mtimeMs: number;
  sizeBefore: number;
  mtimeBefore: number;
}

interface HashJob {
  path: string;
  onProgress?: (read: number, sizeBytes: number) => void;
  isCancelled?: () => boolean;
  resolve: (digest: HashDigest) => void;
  reject: (error: unknown) => void;
}

type HashWorkerMessage =
  | { type: 'progress'; read: number; sizeBytes: number }
  | ({ type: 'done' } & HashDigest)
  | { type: 'error'; code: string };

interface HashWorker {
  worker: Worker;
  job: HashJob | null;
}

/**
 * The worker's source, as a string.
 *
 * `new Worker(new URL('./hash-worker.ts', import.meta.url))` needs the
 * main-process bundle to emit a second entry point, and this stage may not
 * change the build config (so it could not verify one). An evaluated worker has
 * no build step, no path to get wrong, and uses only `node:` modules. If a worker
 * cannot even be started, `HashPool` falls back to hashing on this thread.
 */
const HASH_WORKER_SOURCE = String.raw`
const { createHash } = require('node:crypto');
const { createReadStream, statSync } = require('node:fs');
const { parentPort } = require('node:worker_threads');

const PROGRESS_BYTES = 4 * 1024 * 1024;

function seen(path) {
  try {
    const info = statSync(path);
    return { sizeBytes: info.size, mtimeMs: info.mtimeMs };
  } catch {
    return null;
  }
}

parentPort.on('message', async (job) => {
  const before = seen(job.path);
  if (!before) {
    parentPort.postMessage({ type: 'error', code: 'file_missing' });
    return;
  }
  const hash = createHash('sha256');
  let read = 0;
  let reported = 0;
  try {
    for await (const chunk of createReadStream(job.path, { highWaterMark: 1024 * 1024 })) {
      hash.update(chunk);
      read += chunk.length;
      if (read - reported >= PROGRESS_BYTES) {
        reported = read;
        parentPort.postMessage({ type: 'progress', read, sizeBytes: before.sizeBytes });
      }
    }
  } catch {
    parentPort.postMessage({ type: 'error', code: 'file_missing' });
    return;
  }
  const after = seen(job.path);
  if (!after) {
    parentPort.postMessage({ type: 'error', code: 'file_missing' });
    return;
  }
  parentPort.postMessage({
    type: 'done',
    sha256: hash.digest('hex'),
    sizeBytes: after.sizeBytes,
    mtimeMs: after.mtimeMs,
    sizeBefore: before.sizeBytes,
    mtimeBefore: before.mtimeMs,
  });
});
`;

/** Hashes without a worker. The fallback, and the reference the worker is tested against. */
async function hashFileInThread(
  path: string,
  onProgress?: (read: number, sizeBytes: number) => void,
  isCancelled?: () => boolean,
): Promise<HashDigest> {
  const before = await stat(path).catch(() => null);
  if (!before?.isFile()) throw new UploadFailure('file_missing', 'hash');
  const hash = createHash('sha256');
  let read = 0;
  const stream = createReadStream(path, { highWaterMark: 1024 * 1024 });
  try {
    for await (const chunk of stream) {
      if (isCancelled?.()) {
        stream.destroy();
        throw new CancelledError();
      }
      const buffer = chunk as Buffer;
      hash.update(buffer);
      read += buffer.length;
      onProgress?.(read, before.size);
    }
  } catch (error) {
    if (error instanceof CancelledError) throw error;
    throw new UploadFailure('file_missing', 'hash');
  }
  const after = await stat(path).catch(() => null);
  if (!after?.isFile()) throw new UploadFailure('file_missing', 'hash');
  return {
    sha256: hash.digest('hex'),
    sizeBytes: after.size,
    mtimeMs: after.mtimeMs,
    sizeBefore: before.size,
    mtimeBefore: before.mtimeMs,
  };
}

/**
 * Two sha256 workers, one job each, queued.
 *
 * Hashing a 2.5 GB folder on the main thread is seconds of event loop the window
 * spends frozen. The pool keeps the readers off it, cancels by terminating the
 * worker (a hash cannot be interrupted any other way) and degrades to
 * `hashFileInThread` when workers are unavailable in this runtime.
 */
class HashPool {
  private readonly workers = new Set<HashWorker>();
  private readonly queue: HashJob[] = [];
  private unavailable = false;
  /** `main` only after a worker refused to start: instrumentation, asserted by the tests. */
  mode: 'worker' | 'main' = 'worker';
  private closed = false;

  constructor(
    private readonly size: number,
    /** The worker program. Only a test overrides it, to prove the fallback. */
    private readonly source: string = HASH_WORKER_SOURCE,
  ) {}

  sha256(job: Omit<HashJob, 'resolve' | 'reject'>): Promise<HashDigest> {
    if (this.closed) return Promise.reject(new CancelledError());
    if (this.unavailable) {
      this.mode = 'main';
      return hashFileInThread(job.path, job.onProgress, job.isCancelled);
    }
    return new Promise<HashDigest>((resolve, reject) => {
      this.queue.push({ ...job, resolve, reject });
      this.dispatch();
    });
  }

  close(): void {
    this.closed = true;
    for (const job of this.queue.splice(0)) job.reject(new CancelledError());
    for (const entry of this.workers) {
      entry.job = null;
      void entry.worker.terminate();
    }
    this.workers.clear();
  }

  private dispatch(): void {
    if (this.closed || this.unavailable) return;
    for (const entry of this.workers) {
      if (entry.job || this.queue.length === 0) continue;
      this.start(entry, this.queue.shift()!);
    }
    while (this.workers.size < this.size && this.queue.length > 0) {
      const entry = this.spawn();
      if (!entry) {
        this.failOver(null);
        return;
      }
      this.start(entry, this.queue.shift()!);
    }
  }

  /** `null` when this runtime will not start a worker at all. */
  private spawn(): HashWorker | null {
    let worker: Worker;
    try {
      worker = new Worker(this.source, { eval: true, name: 'berrydisco-sha256' });
    } catch {
      return null;
    }
    worker.unref();
    const entry: HashWorker = { worker, job: null };
    worker.on('message', (message: HashWorkerMessage) => this.onMessage(entry, message));
    worker.on('error', () => this.failOver(entry));
    worker.on('exit', () => this.workers.delete(entry));
    this.workers.add(entry);
    return entry;
  }

  private start(entry: HashWorker, job: HashJob): void {
    entry.job = job;
    entry.worker.postMessage({ path: job.path });
  }

  private onMessage(entry: HashWorker, message: HashWorkerMessage): void {
    const job = entry.job;
    if (!job) return;
    if (message.type === 'progress') {
      if (job.isCancelled?.()) {
        this.kill(entry, job, new CancelledError());
        return;
      }
      job.onProgress?.(message.read, message.sizeBytes);
      return;
    }
    entry.job = null;
    if (message.type === 'error') job.reject(new UploadFailure(message.code, 'hash'));
    else job.resolve(message);
    this.dispatch();
  }

  private kill(entry: HashWorker, job: HashJob, error: unknown): void {
    entry.job = null;
    this.workers.delete(entry);
    void entry.worker.terminate();
    job.reject(error);
    this.dispatch();
  }

  /**
   * A worker that will not start (or crashed) is not a reason to fail a file:
   * the outstanding hashes move to this thread and stay cancelled-aware.
   */
  private failOver(entry: HashWorker | null): void {
    const current = entry?.job ?? null;
    if (entry) {
      entry.job = null;
      this.workers.delete(entry);
      void entry.worker.terminate();
      if (current) this.queue.unshift(current);
    }
    if (!this.unavailable) {
      this.unavailable = true;
      this.mode = 'main';
      for (const other of this.workers) {
        other.job = null;
        void other.worker.terminate();
      }
      this.workers.clear();
    }
    const pending = this.queue.splice(0);
    for (const job of pending) {
      void hashFileInThread(job.path, job.onProgress, job.isCancelled).then(job.resolve, job.reject);
    }
  }
}

/**
 * One row's status read, as the scheduler needs it.
 *
 * `pollStatuses()` is the only producer; the scheduler owns cadence, the shared
 * 429 gate and every terminal transition. One `GET /imports?ids=` request
 * covers the batch, and this type is what fans its answer back out per row.
 */
export type ImportPollOutcome =
  | { kind: 'pending' }
  | { kind: 'succeeded'; job: ImportJob }
  | { kind: 'failed'; job: ImportJob }
  | { kind: 'retry'; delayMs: number; network?: boolean }
  | { kind: 'error'; code: string };

export interface ImportPollResult {
  row: StoredUpload;
  outcome: ImportPollOutcome;
}

interface PollState {
  /** Epoch ms when this row's next status read is due. */
  nextAt: number;
  /** Consecutive failures that were not the server's answer about the job. */
  failures: number;
  inFlight: boolean;
}

interface CachedRow {
  revision: number;
  retryAfterMs: number | null;
  row: UploadRow;
}

/** What the last delta already carried for one row, so a delta can skip it. */
interface SentRow {
  revision: number;
  /** The wait the drawer renders, in whole seconds (`waitSecOf`). */
  waitSec: number | null;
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
  /** Coalescing window for the queue file. */
  persistDebounceMs?: number;
  /** Longest single sleep; a longer gate is walked in slices. */
  maxWaitSliceMs?: number;
  /** Import status reads in flight at once; one read carries a whole batch. */
  pollConcurrency?: number;
  pollFastMs?: number;
  pollSlowMs?: number;
  pollSlowAfterMs?: number;
  importTimeoutMs?: number;
  /** The sha256 worker program. Only a test overrides it, to prove the fallback. */
  hashWorkerSource?: string;
  /** Defaults to the process logger; `logger.test.ts` and this suite inject a silent one. */
  logger?: Logger;
}

export class UploadEngine {
  private rows: StoredUpload[] = [];
  /** `rows` by id, so "is this row still ours" is a lookup and not a scan. */
  private readonly index = new Map<string, StoredUpload>();
  private readonly active = new Set<string>();
  private readonly removed = new Set<string>();
  private readonly revisions = new WeakMap<StoredUpload, number>();
  private readonly snapshots = new WeakMap<StoredUpload, CachedRow>();
  /** What the last delta said about each row, so the next delta carries only changes. */
  private readonly sent = new Map<string, SentRow>();
  /** The revision of the last delta this engine emitted. `0` means "nothing yet". */
  private revision = 0;
  private emitTimer: NodeJS.Timeout | null = null;
  private persistTimer: NodeJS.Timeout | null = null;
  /** Serialises queue writes: one rename in flight, ever. */
  private persistChain: Promise<void> = Promise.resolve();
  private persistDirty = false;
  private writes = 0;
  private pumpTimer: NodeJS.Timeout | null = null;
  private pumpTimerAt = 0;
  private pumpTask: NodeJS.Timeout | null = null;
  private pumpCount = 0;
  private pollTimer: NodeJS.Timeout | null = null;
  private pollTimerAt = 0;
  private readonly polls = new Map<string, PollState>();
  private pollsInFlight = 0;
  private readonly sleeps = new Set<NodeJS.Timeout>();
  private readonly hashPool: HashPool;
  private abort = new AbortController();
  /** Bumped by `cancelAll`: a continuation from an older generation must stop. */
  private epoch = 0;
  /** Epoch ms before which no request is sent, from the last 429. */
  private gateUntil = 0;
  private readonly concurrency: number;
  private readonly maxAttempts: number;
  private readonly retryBaseMs: number;
  private readonly persistDebounceMs: number;
  private readonly maxWaitSliceMs: number;
  private readonly pollConcurrency: number;
  private readonly pollFastMs: number;
  private readonly pollSlowMs: number;
  private readonly pollSlowAfterMs: number;
  private readonly importTimeoutMs: number;
  private readonly logger: Logger;
  private loaded = false;
  private closing = false;
  private listeners = new Set<(delta: UploadsDelta) => void>();

  constructor(
    private readonly directory: string,
    private readonly api: ApiClient,
    private readonly session: SessionManager,
    options: UploadEngineOptions = {},
  ) {
    this.concurrency = Math.max(1, options.concurrency ?? CONCURRENCY);
    this.maxAttempts = Math.max(1, options.maxAttempts ?? MAX_ATTEMPTS);
    this.retryBaseMs = Math.max(1, options.retryBaseMs ?? RETRY_BASE_MS);
    this.persistDebounceMs = Math.max(0, options.persistDebounceMs ?? PERSIST_DEBOUNCE_MS);
    this.maxWaitSliceMs = Math.max(1, options.maxWaitSliceMs ?? MAX_WAIT_SLICE_MS);
    this.pollConcurrency = Math.max(1, options.pollConcurrency ?? POLL_CONCURRENCY);
    this.pollFastMs = Math.max(0, options.pollFastMs ?? POLL_FAST_MS);
    this.pollSlowMs = Math.max(0, options.pollSlowMs ?? POLL_SLOW_MS);
    this.pollSlowAfterMs = Math.max(0, options.pollSlowAfterMs ?? POLL_SLOW_AFTER_MS);
    this.importTimeoutMs = Math.max(1, options.importTimeoutMs ?? IMPORT_TIMEOUT_MS);
    this.logger = options.logger ?? defaultLogger;
    this.hashPool = new HashPool(HASH_WORKERS, options.hashWorkerSource);
  }

  /** Queue scans this engine has run. Instrumentation: tests assert on coalescing. */
  get pumpRuns(): number {
    return this.pumpCount;
  }

  /** Queue file writes this engine has performed. Instrumentation, as `pumpRuns`. */
  get queueWrites(): number {
    return this.writes;
  }

  /** Where sha256 runs: `worker` normally, `main` only when this runtime refuses workers. */
  get hashMode(): 'worker' | 'main' {
    return this.hashPool.mode;
  }

  async init(): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    try {
      const raw = await readFile(join(this.directory, FILE), 'utf8');
      this.rows = readPersistedRows(JSON.parse(raw) as PersistedQueueV1 | PersistedQueueV2)
        .map((row) => this.normalize(row));
    } catch (error) {
      // A queue file from a future version, or a torn write: the rows are gone but the library is
      // not, and the previous code threw the reason away, so "my queue is empty after a crash" had
      // no explanation anywhere.
      if ((error as NodeJS.ErrnoException | null)?.code !== 'ENOENT') {
        this.logger.warn('upload.queue.unreadable', { err: error });
      }
      this.rows = [];
    }
    this.rebuildIndex();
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
      // Repairing the file counts as a change, but it must not build a 2,000-row
      // emit and write storm before the window has even opened.
      this.revisions.set(row, (this.revisions.get(row) ?? 0) + 1);
    }
    this.primeSent();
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

  /** The revision of the last emitted delta, and what a listener must hold to apply the next. */
  get currentRev(): number {
    return this.revision;
  }

  /** Deltas from here on. See `UploadsDelta`: a listener that sees a `rev` gap resyncs. */
  onDelta(listener: (delta: UploadsDelta) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  list(): UploadRow[] {
    const now = Date.now();
    const out: UploadRow[] = [];
    for (const row of this.rows) {
      if (this.removed.has(row.id)) continue;
      out.push(this.publicRow(row, now));
    }
    return out;
  }

  /**
   * The whole queue plus the revision it is current at: the resync path.
   *
   * `rev` is the last *emitted* delta, not a count of changes: rows that changed since
   * that delta but have not been emitted yet are already in `rows`, and the next delta
   * carries them again. Repeating a row is cheap; missing one would be a lie, and a
   * snapshot taken between two deltas can never miss one (ADR-0007).
   */
  snapshot(): UploadsSnapshot {
    return { rev: this.revision, rows: this.list() };
  }

  /**
   * One snapshot object per row per change.
   *
   * The 500 rows that are not the one uploading are the same 500 objects every
   * emit, so the renderer can memoise by identity instead of comparing 27 fields
   * per row per second. `now` is taken once for the whole snapshot, so two rows
   * with the same `retryAt` report the same `retryAfterMs`.
   */
  private publicRow(row: StoredUpload, now: number = Date.now()): UploadRow {
    const revision = this.revisions.get(row) ?? 0;
    const retryAfterMs = row.retryAt === null ? null : Math.max(0, row.retryAt - now);
    const cached = this.snapshots.get(row);
    if (cached && cached.revision === revision && cached.retryAfterMs === retryAfterMs) {
      return cached.row;
    }
    const next: UploadRow = {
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
      retryAfterMs,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    this.snapshots.set(row, { revision, retryAfterMs, row: next });
    return next;
  }

  private rebuildIndex(): void {
    this.index.clear();
    for (const row of this.rows) this.index.set(row.id, row);
  }

  /** Is this row still in the queue? O(1), unlike `rows.includes(row)`. */
  private hasRow(row: StoredUpload): boolean {
    return this.index.get(row.id) === row;
  }

  /**
   * One delta: the rows that changed since the last one, and the rows that disappeared.
   *
   * Changed means "its revision counter moved, or the wait the drawer shows changed by
   * a whole second". A row that did not move is not in the payload at all, so 499 rows
   * of a 500-row import cost nothing while the 500th uploads. Returns `null` when there
   * is nothing to say: an empty delta would only advance the revision and make every
   * listener re-render for no reason.
   */
  private buildDelta(): UploadsDelta | null {
    const now = Date.now();
    const upserts: UploadRow[] = [];
    const alive = new Set<string>();
    for (const row of this.rows) {
      if (this.removed.has(row.id)) continue;
      alive.add(row.id);
      const revision = this.revisions.get(row) ?? 0;
      const waitSec = waitSecOf(row, now);
      const sent = this.sent.get(row.id);
      if (sent && sent.revision === revision && sent.waitSec === waitSec) continue;
      this.sent.set(row.id, { revision, waitSec });
      upserts.push(this.publicRow(row, now));
    }
    const removed: string[] = [];
    for (const id of this.sent.keys()) {
      if (alive.has(id)) continue;
      removed.push(id);
    }
    for (const id of removed) this.sent.delete(id);
    if (upserts.length === 0 && removed.length === 0) return null;
    this.revision += 1;
    return { rev: this.revision, upserts, removed };
  }

  private broadcast(delta: UploadsDelta | null): void {
    if (!delta) return;
    for (const listener of this.listeners) listener(delta);
  }

  /**
   * The deltas are relative to the queue that is already on disk.
   *
   * Without this the first delta of a session re-sends every row the snapshot already
   * carries — a receiver that starts at `rev: 0` has those rows, and one that starts
   * with nothing resyncs from `uploads.list()` instead of guessing (`UploadsDelta`).
   */
  private primeSent(): void {
    const now = Date.now();
    this.sent.clear();
    for (const row of this.rows) {
      if (this.removed.has(row.id)) continue;
      this.sent.set(row.id, {
        revision: this.revisions.get(row) ?? 0,
        waitSec: waitSecOf(row, now),
      });
    }
  }

  private emit(): void {
    if (this.emitTimer || this.closing) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.broadcast(this.buildDelta());
    }, EMIT_DEBOUNCE_MS);
  }

  /**
   * Marks the queue dirty and schedules the coalesced write.
   *
   * The per-row paths call this: 500 finishing rows produce one write of the
   * queue file, not 500 writes and 500 renames.
   */
  private schedulePersist(): void {
    if (!this.loaded || this.closing) return;
    this.persistDirty = true;
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persistNow();
    }, this.persistDebounceMs);
    this.persistTimer.unref?.();
  }

  /**
   * Awaited barrier: resolves once the state as of this call is on disk.
   *
   * Writes are single-flight through one chain, so an awaited flush and the
   * debounced one can never rename out of order and leave a stale snapshot
   * behind; a flush that finds nothing new writes nothing.
   */
  persistNow(): Promise<void> {
    if (!this.loaded) return Promise.resolve();
    this.persistDirty = true;
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    const next = this.persistChain.then(() => this.drainPersist());
    this.persistChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async drainPersist(): Promise<void> {
    while (this.persistDirty) {
      this.persistDirty = false;
      try {
        await this.writeQueueFile();
        this.writes += 1;
      } catch {
        // A failed write stays dirty so the next flush (or `close`) retries it;
        // a full disk is not a reason to fail the upload that triggered it.
        this.persistDirty = true;
        return;
      }
    }
  }

  private async writeQueueFile(): Promise<void> {
    const target = join(this.directory, FILE);
    const temp = `${target}.${randomUUID()}.tmp`;
    const payload: PersistedQueueV2 = {
      version: 2,
      rows: this.rows.map(({ receivedChunks, ...rest }) => ({
        ...rest,
        chunkRanges: toChunkRanges(receivedChunks),
      })),
    };
    await writeFile(temp, `${JSON.stringify(payload)}\n`, { mode: 0o600 });
    await rename(temp, target);
  }

  async close(): Promise<void> {
    this.closing = true;
    if (this.emitTimer) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.clearTimers();
    this.polls.clear();
    this.hashPool.close();
    // The barrier: quitting never loses the queue, whatever was in flight.
    await this.persistNow();
  }

  private clearTimers(): void {
    if (this.pumpTimer) {
      clearTimeout(this.pumpTimer);
      this.pumpTimer = null;
      this.pumpTimerAt = 0;
    }
    if (this.pumpTask) {
      clearTimeout(this.pumpTask);
      this.pumpTask = null;
    }
    this.clearPollTimer();
    for (const timer of this.sleeps) clearTimeout(timer);
    this.sleeps.clear();
  }

  /**
   * A cancellable delay, never longer than one slice.
   *
   * `cancelAll` clears these, which is what keeps a 429 backoff from waking up
   * and resurrecting an upload the user stopped.
   */
  private wait(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    const signal = this.abort.signal;
    if (signal.aborted) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        this.sleeps.delete(timer);
        signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, Math.min(ms, this.maxWaitSliceMs));
      this.sleeps.add(timer);
      signal.addEventListener('abort', done, { once: true });
    });
  }

  /**
   * Waits out the current `Retry-After` window, with jitter so rows desync.
   *
   * `wait()` never sleeps longer than one slice, so a gate longer than a slice
   * is walked slice by slice until `gateUntil` is actually reached. Returning
   * after the first slice re-hit a closed gate with every request the burst was
   * made of (`API.md` §11).
   */
  private async waitForGate(): Promise<void> {
    for (;;) {
      // `Stop all` aborts the sleeps below; the caller's epoch check turns the
      // early return into a `CancelledError`.
      if (this.abort.signal.aborted) return;
      const remaining = this.gateUntil - Date.now();
      if (remaining <= 0) return;
      const jitter = Math.floor(Math.random() * Math.min(1_000, Math.max(1, remaining / 4)));
      await this.wait(Math.min(remaining + jitter, this.maxWaitSliceMs));
    }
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
    }, Math.min(delay, this.maxWaitSliceMs) + 25);
    this.pumpTimer.unref?.();
  }

  private nextDelay(delay: number): number {
    return Math.min(RETRY_MAX_MS, Math.round(delay * 2));
  }

  private touch(row: StoredUpload): void {
    row.updatedAt = nowIso();
    this.revisions.set(row, (this.revisions.get(row) ?? 0) + 1);
    this.emit();
    this.schedulePersist();
  }

  private allowedExtensions(): Set<string> {
    const info = this.session.state().serverInfo;
    const list = info?.limits.allowedCodecs ?? DEFAULT_ALLOWED_EXTENSIONS;
    return new Set(list.map((value) => value.toLowerCase()));
  }

  /**
   * Queues files the selection already walked.
   *
   * A `PathWithSize` is not stat'd again: the walk's `lstat` is the only stat
   * this file gets (`selection.ts`). A bare path — an IPC caller that skipped
   * selection, or a test — is stat'd once, here. Directories are not expanded:
   * the walk is `collectAudioFiles`, and doing it twice was half the syscalls of
   * one drag and drop.
   */
  async addPaths(
    paths: readonly (string | PathWithSize)[],
    albumHint?: { album?: string; albumArtist?: string; year?: number },
  ): Promise<UploadRow[]> {
    const serverUrl = this.session.serverUrl;
    if (!serverUrl || !this.session.signedIn) {
      throw new SignedOutError();
    }
    const allowed = this.allowedExtensions();
    const maxBytes = this.session.state().serverInfo?.limits.maxUploadBytes ?? 2_147_483_648;
    const created: StoredUpload[] = [];
    // One truncation point, over a deterministic list: the old mid-recursion
    // cap made "which 2000 files" depend on traversal order.
    for (const entry of paths.slice(0, MAX_FILES_PER_ADD)) {
      const rawPath = typeof entry === 'string' ? entry : entry.path;
      const path = resolve(rawPath);
      let sizeBytes = typeof entry === 'string' ? 0 : entry.sizeBytes;
      let present = typeof entry !== 'string';
      if (typeof entry === 'string') {
        const info = await stat(path).catch(() => null);
        present = info?.isFile() === true;
        sizeBytes = present ? (info?.size ?? 0) : 0;
      }
      const ext = extensionOf(path);
      const base: StoredUpload = {
        id: randomUUID(),
        serverUrl,
        path,
        filename: basename(path),
        sizeBytes,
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
      if (!present) {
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
      this.index.set(base.id, base);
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
    this.broadcast(this.buildDelta());
  }

  /**
   * Coalesced entry point: any number of calls in one tick produce one scan.
   *
   * 500 rows finishing used to mean 500 re-entrant `pump()` calls, each scanning
   * the whole list twice.
   */
  pump(): void {
    if (this.pumpTask) return;
    this.pumpTask = setTimeout(() => {
      this.pumpTask = null;
      this.runPump();
    }, 0);
    this.pumpTask.unref?.();
  }

  private runPump(): void {
    this.pumpCount += 1;
    if (!this.session.signedIn) return;
    const serverUrl = this.session.serverUrl;
    if (!serverUrl) return;

    const now = Date.now();
    // Rows whose import is already queued need a poll, not a slot here.
    this.registerImportPolls();

    let activeCount = this.active.size;
    for (const row of this.rows) {
      if (this.removed.has(row.id) || this.active.has(row.id)) continue;
      if (row.status !== 'queued') continue;
      if (activeCount >= this.concurrency) continue;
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
        const digest = await this.hashPool.sha256({
          path: row.path,
          onProgress: (read, sizeBytes) => {
            // Hashing occupies the first 15% so the row never goes backwards
            // when the byte transfer starts.
            row.progress =
              sizeBytes > 0 ? Math.min(0.15, 0.15 * Math.min(1, read / sizeBytes)) : 0;
            this.touch(row);
          },
          isCancelled: () => this.isCancelled(row),
        });
        // The digest is only worth something for the file we are about to send:
        // a file rewritten while it was being read is not that file.
        if (
          digest.sizeBefore !== row.sizeBytes ||
          digest.sizeBytes !== row.sizeBytes ||
          digest.mtimeBefore !== digest.mtimeMs
        ) {
          throw new UploadFailure('file_changed', 'hash');
        }
        row.sha256 = digest.sha256;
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
      this.schedulePersist();
      this.armPoll(row, this.pollFastMs);
    } catch (error) {
      // Quitting, or `Stop all` cleared this row and its timers: nothing may
      // write it back.
      if (this.closing) return;
      if (epoch !== this.epoch || !this.hasRow(row)) return;
      if (error instanceof RateLimitedError) {
        // Paused, not failed: the bytes already sent stay sent, the session
        // stays open, and the row restarts when the window opens.
        const retryAt = Date.now() + error.retryAfterMs;
        row.status = 'queued';
        row.errorCode = null;
        row.failedStage = null;
        row.retryAt = retryAt;
        this.touch(row);
        this.schedulePersist();
        this.schedulePumpAt(retryAt);
        return;
      }
      if (row.status === 'duplicate') {
        this.touch(row);
        this.schedulePersist();
        return;
      }
      if (error instanceof CancelledError || this.isCancelled(row)) {
        row.status = 'cancelled';
        row.errorCode = null;
        this.touch(row);
        this.schedulePersist();
        await this.cancelRemote(row);
        return;
      }
      row.status = 'failed';
      row.errorCode = errorCodeOf(error);
      row.failedStage = failureStageOf(error);
      // The row is the interface's error surface; this is the support log's. `filename` is the
      // display string (SECURITY §6.2) and the queue id is what the user quotes in a bug report.
      this.logger.warn('upload.row.failed', {
        uploadId: row.id,
        filename: row.filename,
        sizeBytes: row.sizeBytes,
        code: row.errorCode,
        stage: row.failedStage,
        err: error,
      });
      this.touch(row);
      this.schedulePersist();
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
    run: () => Promise<ApiResponse>,
    row?: StoredUpload,
    attempts = this.maxAttempts,
  ): Promise<ApiResponse> {
    const epoch = this.epoch;
    let delay = this.retryBaseMs;
    for (let attempt = 0; ; attempt += 1) {
      await this.waitForGate();
      this.assertLive(epoch);
      try {
        const response = await run();
        if (response.error?.status === 429) {
          const wait = this.noteRateLimit(response.retryAfterMs);
          // Publish the wait immediately: the drawer shows one `Paused · 43 min`
          // line instead of a red row per file (`DESIGN.md` §7).
          if (row && this.hasRow(row)) {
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
        if (row && row.retryAt !== null && this.hasRow(row)) {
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
      const uploadId = row.uploadId;
      const response = await this.retryingRequest(
        () => this.api.request('getUpload', { params: { uploadId }, signal: this.abort.signal }),
        row,
      );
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
      this.applySession(row, session);
      return session;
    }

    const response = await this.retryingRequest(() =>
      this.api.request('initUpload', {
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
        signal: this.abort.signal,
      }),
      row,
    );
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
    if (session.alreadyExists) {
      row.status = 'duplicate';
      row.existingTrackId = session.existingTrackId;
      row.errorCode = null;
      this.touch(row);
      throw new CancelledError();
    }
    this.applySession(row, session);
    return session;
  }

  private applySession(row: StoredUpload, session: UploadSession): void {
    row.chunkSizeBytes = session.chunkSizeBytes;
    // Sorted once per session, never once per chunk.
    row.receivedChunks = [...session.receivedChunks].sort((left, right) => left - right);
    row.receivedBytes = session.receivedBytes;
    row.bytesSent = session.receivedBytes;
    row.progress =
      row.sizeBytes > 0 ? 0.15 + 0.85 * Math.min(1, session.receivedBytes / row.sizeBytes) : 0.15;
    this.touch(row);
  }

  private async uploadChunks(row: StoredUpload, session: UploadSession): Promise<void> {
    if (!row.uploadId) throw new UploadFailure('upload_session_lost', 'upload');
    const uploadId = row.uploadId;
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
        () =>
          this.api.request('uploadChunk', {
            params: { uploadId, index },
            method: 'PUT',
            body,
            headers: {
              'content-range': `bytes ${start}-${end}/${row.sizeBytes}`,
              'content-type': 'application/octet-stream',
            },
            timeoutMs: 120_000,
            signal: this.abort.signal,
          }),
        row,
      );
      if (response.status === 204) {
        received.add(index);
        acknowledged += length;
        // Ordered insert, not a re-sort: sorting per acknowledged chunk is
        // O(k² log k) for k chunks in one file.
        insertChunkIndex(row.receivedChunks, index);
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
    const uploadId = row.uploadId;
    const response = await this.retryingRequest(
      () =>
        this.api.request('completeUpload', {
          params: { uploadId },
          method: 'POST',
          body: { sha256: row.sha256 ?? undefined },
          headers: { 'idempotency-key': row.completeKey },
          timeoutMs: 90_000,
          signal: this.abort.signal,
        }),
      row,
    );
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
    // A session that expired or was cancelled answers 404 on every route now
    // (`openapi.yaml` completeUpload). Neither is fixable by sending `/complete`
    // again with the same uploadId, so the row fails the way a lost session
    // fails and `Retry failed` starts a fresh session and re-uploads the chunks.
    if (response.status === 404) {
      throw new UploadFailure('upload_session_lost', 'upload');
    }
    // The server's chunk index is full but a chunk file is not on disk (PERSIST-A1
    // audit 2026-12-20). Retrying `/complete` reuses the same uploadId and the
    // same `receivedChunks` and fails forever; re-sending the chunks repairs it.
    if (response.status === 400 && response.error?.details?.reason === 'upload_incomplete') {
      throw new UploadFailure('upload_session_lost', 'upload');
    }
    if (response.error) throw new UploadFailure(response.error.code, 'upload');
    throw new UploadFailure('internal_error', 'upload');
  }

  /** Registers a row that is importing but not yet on the poll schedule. */
  private registerImportPolls(): void {
    for (const row of this.rows) {
      if (this.removed.has(row.id) || row.status !== 'importing' || !row.importId) continue;
      if (this.polls.has(row.id)) continue;
      this.armPoll(row, 0);
    }
  }

  /**
   * Puts one row on the poll schedule.
   *
   * One timer serves every importing row: 500 of them at 1 Hz used to be 500
   * timers and 500 requests a second, re-registered every second.
   */
  private armPoll(row: StoredUpload, delayMs: number): void {
    if (!row.importId || this.removed.has(row.id)) {
      this.polls.delete(row.id);
      return;
    }
    const nextAt = Date.now() + Math.max(0, delayMs);
    const state = this.polls.get(row.id);
    if (state) state.nextAt = nextAt;
    else this.polls.set(row.id, { nextAt, failures: 0, inFlight: false });
    this.armPollTimer();
  }

  private armPollTimer(): void {
    let earliest: number | null = null;
    for (const state of this.polls.values()) {
      if (state.inFlight) continue;
      if (earliest === null || state.nextAt < earliest) earliest = state.nextAt;
    }
    if (earliest === null) {
      this.clearPollTimer();
      return;
    }
    // A shared 429 gate holds back every row, not only the one that saw it.
    const target = Math.max(earliest, this.gateUntil);
    if (this.pollTimer && this.pollTimerAt <= target) return;
    this.clearPollTimer();
    this.pollTimerAt = target;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      this.pollTimerAt = 0;
      this.runPolls();
    }, Math.max(0, target - Date.now()) + 20);
    this.pollTimer.unref?.();
  }

  private clearPollTimer(): void {
    if (!this.pollTimer) return;
    clearTimeout(this.pollTimer);
    this.pollTimer = null;
    this.pollTimerAt = 0;
  }

  /**
   * Dispatches the due rows in as few requests as the contract allows, while
   * fewer than `pollConcurrency` requests are in flight.
   */
  private runPolls(): void {
    if (this.closing) return;
    if (!this.session.signedIn) {
      this.armPollTimer();
      return;
    }
    const now = Date.now();
    if (now < this.gateUntil) {
      this.armPollTimer();
      return;
    }
    const room = Math.max(0, this.pollConcurrency - this.pollsInFlight);
    if (room === 0) {
      this.armPollTimer();
      return;
    }
    // One walk of the schedule, capped by what the room and the id ceiling allow;
    // the rest stay due and go out on the next timer.
    const due: StoredUpload[] = [];
    const limit = room * POLLS_PER_REQUEST;
    for (const [id, state] of this.polls) {
      if (due.length >= limit) break;
      if (state.inFlight || state.nextAt > now) continue;
      const row = this.index.get(id);
      if (!row) {
        this.polls.delete(id);
        continue;
      }
      due.push(row);
    }
    if (due.length === 0) {
      this.armPollTimer();
      return;
    }
    for (let offset = 0; offset < due.length; offset += POLLS_PER_REQUEST) {
      this.dispatchPoll(due.slice(offset, offset + POLLS_PER_REQUEST));
    }
  }

  /** One `GET /imports?ids=` request for up to `POLLS_PER_REQUEST` rows. */
  private dispatchPoll(batch: StoredUpload[]): void {
    for (const row of batch) {
      const state = this.polls.get(row.id);
      if (state) state.inFlight = true;
    }
    this.pollsInFlight += 1;
    const epoch = this.epoch;
    void this.pollStatuses(batch)
      .then((results) => this.applyPollResults(results, epoch))
      .catch((error: unknown) => {
        // One failed poll must not stop the scheduler, but it used to disappear without a trace:
        // the rows simply went quiet and the drawer said "importing" forever.
        this.logger.warn('upload.poll.failed', { rows: batch.length, err: error });
        for (const row of batch) {
          const state = this.polls.get(row.id);
          if (state) state.nextAt = Date.now() + POLL_RETRY_MS;
        }
      })
      .finally(() => {
        this.pollsInFlight = Math.max(0, this.pollsInFlight - 1);
        for (const row of batch) {
          const state = this.polls.get(row.id);
          if (state) state.inFlight = false;
        }
        this.armPollTimer();
      });
  }

  /**
   * The one status source.
   *
   * A capped batch in, one outcome per row out: one `GET /imports?ids=` request
   * for the whole tick instead of one `GET /imports/{id}` per row. The scheduler
   * — cadence, the shared gate, the timeout, cancel — is untouched by this, so
   * the batch only changes what a tick costs, not when it happens. An id the
   * answer omits is `import_not_found`, which is what the single-id read's 404
   * meant for that row.
   */
  private async pollStatuses(rows: StoredUpload[]): Promise<ImportPollResult[]> {
    const importIds: string[] = [];
    for (const row of rows) {
      if (row.importId) importIds.push(row.importId);
    }
    if (importIds.length === 0) {
      return rows.map((row) => ({ row, outcome: { kind: 'error', code: 'import_not_found' } }));
    }

    let jobs: Map<string, ImportJob>;
    try {
      const response = await this.api.request<ImportJobList>('listImports', {
        query: { ids: importIds.join(',') },
        signal: this.abort.signal,
      });
      if (response.error) {
        // One answer, one outcome: `noteRateLimit` must fire once for the batch.
        const outcome = this.pollErrorOutcome(response);
        return rows.map((row) => ({ row, outcome }));
      }
      const items = response.data?.items ?? [];
      jobs = new Map(items.map((job) => [job.importId, job]));
    } catch (error) {
      const outcome: ImportPollOutcome =
        error instanceof SignedOutError
          ? { kind: 'error', code: 'auth_required' }
          : error instanceof AbortedError
            ? { kind: 'error', code: 'cancelled' }
            : { kind: 'retry', delayMs: POLL_RETRY_MS, network: true };
      return rows.map((row) => ({ row, outcome }));
    }

    return rows.map((row): ImportPollResult => {
      const job = row.importId ? jobs.get(row.importId) : undefined;
      if (!job) return { row, outcome: { kind: 'error', code: 'import_not_found' } };
      if (job.status === 'succeeded' || job.status === 'partial') {
        return { row, outcome: { kind: 'succeeded', job } };
      }
      if (job.status === 'failed') return { row, outcome: { kind: 'failed', job } };
      return { row, outcome: { kind: 'pending' } };
    });
  }

  private pollErrorOutcome(response: ApiResponse): ImportPollOutcome {
    const status = response.error?.status ?? null;
    if (status === 404) return { kind: 'error', code: 'import_not_found' };
    if (status === 429) {
      const wait = this.noteRateLimit(response.retryAfterMs);
      return { kind: 'retry', delayMs: wait };
    }
    if (status !== null && status >= 500) return { kind: 'retry', delayMs: POLL_RETRY_MS };
    return { kind: 'error', code: response.error?.code ?? 'import_failed' };
  }

  private applyPollResults(results: ImportPollResult[], epoch: number): void {
    // `Stop all` (or a newer generation, or quitting) took over: these answers
    // are about rows that are no longer ours.
    if (epoch !== this.epoch || this.closing) return;
    for (const { row, outcome } of results) {
      if (!this.hasRow(row) || this.isCancelled(row) || row.status !== 'importing') {
        this.polls.delete(row.id);
        continue;
      }
      if (outcome.kind === 'retry') {
        const state = this.polls.get(row.id);
        if (state) {
          state.failures = outcome.network ? state.failures + 1 : 0;
          if (outcome.network && state.failures >= POLL_MAX_FAILURES) {
            this.failRow(row, 'network_unreachable', 'import');
            continue;
          }
          state.nextAt = Date.now() + Math.max(0, outcome.delayMs);
        }
        if (outcome.delayMs > 0) {
          // A 429 is published on the row so the drawer can say "waiting".
          const wait = this.gateUntil - Date.now();
          if (wait > 0) {
            row.retryAt = this.gateUntil;
            this.touch(row);
          }
        }
        continue;
      }
      if (row.retryAt !== null) {
        row.retryAt = null;
        this.touch(row);
      }
      if (outcome.kind === 'succeeded') {
        row.status = 'done';
        row.errorCode = null;
        row.failedStage = null;
        row.progress = 1;
        row.trackId = outcome.job.trackId;
        this.polls.delete(row.id);
        this.touch(row);
        void this.loadTrackTitle(row, outcome.job.trackId);
        continue;
      }
      if (outcome.kind === 'failed') {
        row.errorCode = outcome.job.error?.code ?? 'import_failed';
        this.failRow(row, row.errorCode, 'import');
        continue;
      }
      if (outcome.kind === 'error') {
        this.failRow(row, outcome.code, 'import');
        continue;
      }
      // Pending. The 10-minute ceiling is the same promise as before
      // (`import_timeout`): an import that never settles fails its row.
      const started = row.importStartedAt ? Date.parse(row.importStartedAt) : Date.now();
      const elapsed = Date.now() - started;
      if (elapsed > this.importTimeoutMs) {
        this.failRow(row, 'import_timeout', 'import');
        continue;
      }
      const state = this.polls.get(row.id);
      if (state) {
        state.failures = 0;
        state.nextAt = Date.now() + (elapsed > this.pollSlowAfterMs ? this.pollSlowMs : this.pollFastMs);
      }
      // No `touch()`: a pending poll changes nothing a row shows, and at 1 Hz
      // per row it would rewrite the queue file for no difference.
    }
    this.armPollTimer();
  }

  private failRow(row: StoredUpload, errorCode: string, stage: FailureStage): void {
    row.status = 'failed';
    row.errorCode = errorCode;
    row.failedStage = stage;
    this.polls.delete(row.id);
    this.touch(row);
    this.schedulePersist();
  }

  private async loadTrackTitle(row: StoredUpload, trackId: string | null): Promise<void> {
    if (!trackId) return;
    let response: ApiResponse<{ title: string }> | null = null;
    try {
      response = await this.api.request<{ title: string }>('getTrack', { params: { trackId } });
    } catch (error) {
      // Cosmetic only (the row's display title); the failure is logged at debug so a queue that
      // lost every title is visible without turning a rename into a warning.
      this.logger.debug('upload.title.failed', { trackId, err: error });
      return;
    }
    if (response.error || !response.data) {
      this.logger.debug('upload.title.failed', { trackId, status: response.error?.status ?? null });
      return;
    }
    if (this.closing || !this.hasRow(row)) return;
    row.trackTitle = response.data.title;
    this.touch(row);
  }

  private async cancelRemote(row: StoredUpload): Promise<void> {
    if (!row.uploadId) return;
    const uploadId = row.uploadId;
    try {
      await this.api.request('cancelUpload', {
        params: { uploadId },
        method: 'DELETE',
        timeoutMs: 10_000,
        signal: this.abort.signal,
      });
    } catch (error) {
      // Best effort; the server reaps expired sessions after 48 h (`library.gc`). Worth a debug
      // line because a session that failed to cancel is storage the user thinks is gone.
      this.logger.debug('upload.cancel.failed', { uploadId, err: error });
    }
    row.uploadId = null;
  }

  /**
   * Everything a retry does to one row, and nothing that flushes.
   *
   * Split out of `retry()` so `retryMany()` can prepare 400 rows and still pay for one
   * queue write and one delta: the flush is the caller's, once per batch.
   * `'poll'` means the row's import is already queued and only its status needs reading.
   */
  private prepareRetry(row: StoredUpload): 'poll' | 'queue' {
    if (row.errorCode === 'import_timeout' && row.importId) {
      row.status = 'importing';
      row.errorCode = null;
      row.failedStage = null;
      this.touch(row);
      // A fresh window: the row is polled again from the scheduler, not from a
      // loop of its own.
      return 'poll';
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
    this.polls.delete(row.id);
    this.touch(row);
    return 'queue';
  }

  async retry(id: string): Promise<UploadRow> {
    const row = this.rows.find((candidate) => candidate.id === id && !this.removed.has(id));
    if (!row) throw new Error('upload_not_found');
    if (row.status === 'done' || row.status === 'duplicate') {
      throw new Error('upload_not_retryable');
    }
    const next = this.prepareRetry(row);
    await this.persistNow();
    this.emitNow();
    if (next === 'poll') this.armPoll(row, 0);
    this.pump();
    return this.publicRow(row);
  }

  /**
   * "Retry failed", as one batch.
   *
   * The drawer used to call `retry()` once per failed row: 400 rows meant 400 awaited
   * queue rewrites and 400 deltas. Here every id is prepared first, then the queue is
   * written once and one delta is emitted. Only a `failed` row is retried — a `done`
   * or `duplicate` row is not retryable, and a row already back in the queue would be
   * rewritten for nothing. An id the engine no longer has is skipped, never recreated:
   * the engine owns the queue (ADR-0007, and the same reasoning as `cancelAll`).
   */
  async retryMany(ids: readonly string[]): Promise<UploadRetryManyResult> {
    const polls: StoredUpload[] = [];
    let retried = 0;
    for (const id of ids) {
      const row = this.index.get(id);
      if (!row || this.removed.has(id) || row.status !== 'failed') continue;
      if (this.prepareRetry(row) === 'poll') polls.push(row);
      retried += 1;
    }
    if (retried === 0) return { retried: 0 };
    await this.persistNow();
    this.emitNow();
    for (const row of polls) this.armPoll(row, 0);
    this.pump();
    return { retried };
  }

  /**
   * "Stop all": the whole folder, not one row at a time.
   *
   * It stops (not hides): in-flight chunk requests are aborted through the one
   * controller, pending retry/backoff timers and the poll schedule are cleared so
   * a `Retry-After` cannot wake a cancelled transfer, queued rows never start,
   * and the stopped rows leave the persisted queue. Every open session is
   * discarded with the documented `DELETE /uploads/{id}` (`API.md` §7.1) — there
   * is no invented route, and anything that slips through is reaped by
   * `library.gc` after the 48 h idle expiry.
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
    this.polls.clear();
    this.gateUntil = 0;

    const stopped = this.rows.filter((row) => PENDING_STATUSES.has(row.status));
    const stoppedIds = new Set(stopped.map((row) => row.id));
    for (const row of stopped) this.removed.add(row.id);
    this.rows = this.rows.filter((row) => !stoppedIds.has(row.id));
    this.rebuildIndex();

    await Promise.all(
      stopped.map(async (row) => {
        if (row.uploadId) await this.cancelRemote(row);
      }),
    );

    // Awaited: "Stop all" that a crash undid is not a stop.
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
    this.polls.delete(row.id);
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
    this.index.delete(id);
    this.polls.delete(id);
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
      this.rebuildIndex();
      await this.persistNow();
      this.emitNow();
    }
  }
}
