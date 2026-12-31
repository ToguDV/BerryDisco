import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import type { EnqueueFn } from '../src/context.js';
import type { Enricher } from '@berrydisco/enrichment';
import type { LyricsFetcher } from '@berrydisco/lyrics';
import type { SoulseekClient } from '@berrydisco/soulseek';
import { importUpload, scanLibrary, type WorkerContext } from '../../worker/src/import.js';
import { processLyricsJob } from '../../worker/src/lyrics.js';
import { organiseLibrary } from '../../worker/src/organise.js';
import { writeTrackTags } from '../../worker/src/tag-write.js';
import {
  createFfmpegRunner,
  runDerivativeJob,
  TRANSCODE_TIMEOUT_MS,
  type FfmpegRunner,
} from '../../worker/src/transcode.js';
import {
  fixture,
  makeTestConfig,
  openTestDatabase,
  resetDatabase,
  seedAdmin,
  TEST_ADMIN_EMAIL,
  TEST_ADMIN_PASSWORD,
} from '@berrydisco/test-utils';
import type { Sql } from '@berrydisco/db';

export interface Harness {
  app: FastifyInstance;
  sql: Sql;
  config: AppConfig;
  baseUrl: string;
  dataDir: string;
  workerCtx: WorkerContext;
  /** Resolves once every `tags.write` job enqueued by the app has finished. */
  awaitTagWrites: () => Promise<void>;
  /** Resolves once an apply enqueued by `POST /library/organise/apply` has finished. */
  awaitOrganise: () => Promise<void>;
  /** Resolves once every detached import/transcode job has settled. */
  awaitJobs: () => Promise<void>;
  /** How many times ffmpeg was spawned by `media.derivative` jobs in this harness. */
  ffmpegRuns: () => number;
  close: () => Promise<void>;
}

const silentLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export interface HarnessOptions {
  maxUploadBytes?: number;
  corsOrigins?: string[];
  /** Enables the transcode cache (ADR-0021) and the derivative consumer in this process. */
  transcodeEnabled?: boolean;
  /** Enables the real pino logger and forwards its output to this stream (SEC-25/26). */
  logStream?: { write: (chunk: string) => void };
  logLevel?: AppConfig['LOG_LEVEL'];
  /** Extra config overrides, e.g. `{ METRICS_ENABLED: true, METRICS_TOKEN }`. */
  overrides?: Partial<AppConfig>;
  /** Fake enricher for enrichment integration tests; never touches the network. */
  enricher?: Enricher;
  /** Fake lyrics provider chain for lyrics integration tests; never touches the network. */
  lyricsFetcher?: LyricsFetcher;
  /** Fake slskd client for Soulseek integration tests; never touches the network. */
  soulseek?: SoulseekClient;
  /**
   * Wraps the harness `enqueue` so a test can observe or make a queue send fail
   * (audit 2026-12-20: `import.upload` counts and enqueue failures). Additive:
   * the default harness enqueue is unchanged.
   */
  wrapEnqueue?: (base: EnqueueFn) => EnqueueFn;
}

export async function createHarness(options: HarnessOptions = {}): Promise<Harness> {
  const overrides: Partial<AppConfig> = {};
  if (options.maxUploadBytes) {
    overrides.maxUploadBytes = options.maxUploadBytes;
    overrides.MAX_UPLOAD_MB = Math.max(1, Math.ceil(options.maxUploadBytes / (1024 * 1024)));
  }
  if (options.corsOrigins) overrides.corsOrigins = options.corsOrigins;
  if (options.logLevel) overrides.LOG_LEVEL = options.logLevel;
  Object.assign(overrides, options.overrides ?? {});
  if (options.transcodeEnabled) overrides.TRANSCODE_ENABLED = true;
  const { config, dataDir, cleanup } = await makeTestConfig(overrides);
  const sql = await openTestDatabase();
  await resetDatabase(sql);
  await seedAdmin(sql, config);

  const workerCtx: WorkerContext = {
    sql,
    config,
    libraryRoot: `${config.dataDir}/library`,
    derivedRoot: `${config.dataDir}/derived`,
    inboxRoot: `${config.dataDir}/inbox`,
    logger: silentLogger,
  };

  let ffmpegRuns = 0;
  const realFfmpeg = createFfmpegRunner({
    binary: config.ffmpegPath,
    timeoutMs: TRANSCODE_TIMEOUT_MS,
  });
  const countingFfmpeg: FfmpegRunner = async (args) => {
    ffmpegRuns += 1;
    await realFfmpeg(args);
  };

  const pendingTagWrites = new Set<Promise<void>>();
  const pendingOrganise = new Set<Promise<void>>();
  // Import and scan jobs are jobs, not request work: the harness starts them detached, so one can
  // still be writing into `dataDir` when a test ends. Track them and settle before the temp dir is
  // removed, or `rm` races with the write and the suite fails with ENOTEMPTY (seen on CI).
  const pendingJobs = new Set<Promise<void>>();
  const track = (job: Promise<void>): void => {
    pendingJobs.add(job);
    void job.finally(() => pendingJobs.delete(job));
  };

  const enqueue: EnqueueFn = async (queue, data) => {
    if (queue === 'import.upload' && data.importId && data.uploadId) {
      track(
        new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        })
          .then(() => importUpload(workerCtx, data.importId!, data.uploadId!, 0, 3))
          .then(() => undefined)
          .catch(() => undefined),
      );
    }
    if (queue === 'import.scan') {
      track(
        new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        })
          .then(() => scanLibrary(workerCtx, data.scanRoot))
          .then(() => undefined)
          .catch(() => undefined),
      );
    }
    if (queue === 'library.organise') {
      // The worker handler is `batchSize: 1`; await it here so the test does not
      // poll the filesystem to find out whether the move happened.
      const job = new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      })
        .then(() => organiseLibrary(workerCtx).then(() => undefined))
        .catch(() => undefined);
      pendingOrganise.add(job);
      void job.finally(() => pendingOrganise.delete(job));
    }
    if (queue === 'tags.write' && data.trackId) {
      // Same shape as the worker handler, but the harness can await it so the
      // tests are deterministic without polling.
      const job = new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      })
        .then(() =>
          writeTrackTags(workerCtx, data.trackId!, data.revision ?? 0, 0, 3).then(() => undefined),
        )
        .catch(() => undefined);
      pendingTagWrites.add(job);
      void job.finally(() => pendingTagWrites.delete(job));
    }
    if (queue === 'lyrics.fetch' && data.trackId && options.lyricsFetcher) {
      // The real worker handler awaited like `tags.write`: the test controls the fake providers
      // and the row (or attempt) is written before the assertion runs.
      const job = new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      })
        .then(() =>
          processLyricsJob(
            workerCtx,
            { trackId: data.trackId! },
            { fetcher: options.lyricsFetcher! },
          ).then(() => undefined),
        )
        .catch(() => undefined);
      track(job);
    }
    if (queue === 'media.derivative' && data.trackId) {
      // The real consumer, awaited: an import that enqueues a derivative must have it on disk
      // before the test asserts on `/stream` (ADR-0021).
      const job = new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      })
        .then(() =>
          runDerivativeJob(
            workerCtx,
            { trackId: data.trackId!, ...(data.profile ? { profile: data.profile } : {}) },
            { runFfmpeg: countingFfmpeg },
          ),
        )
        .then(() => undefined)
        .catch(() => undefined);
      track(job);
    }
    return `test-${randomUUID()}`;
  };
  // The worker's follow-up enqueue (import → derivative) uses the same function.
  workerCtx.enqueue = enqueue;
  const appEnqueue: EnqueueFn = options.wrapEnqueue ? options.wrapEnqueue(enqueue) : enqueue;

  const app = await buildApp({
    sql,
    config,
    enqueue: appEnqueue,
    logger: options.logStream ? true : false,
    ...(options.logStream ? { loggerStream: options.logStream } : {}),
    ...(options.enricher ? { enricher: options.enricher } : {}),
    ...(options.lyricsFetcher ? { lyricsFetcher: options.lyricsFetcher } : {}),
    ...(options.soulseek ? { soulseek: options.soulseek } : {}),
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('Failed to bind test server');
  const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;

  return {
    app,
    sql,
    config,
    baseUrl,
    dataDir,
    workerCtx,
    awaitTagWrites: async () => {
      const deadline = Date.now() + 20_000;
      while (pendingTagWrites.size > 0) {
        if (Date.now() > deadline) throw new Error('tags.write jobs did not finish in time');
        await Promise.all([...pendingTagWrites]);
      }
    },
    awaitOrganise: async () => {
      const deadline = Date.now() + 20_000;
      while (pendingOrganise.size > 0) {
        if (Date.now() > deadline) throw new Error('library.organise jobs did not finish in time');
        await Promise.all([...pendingOrganise]);
      }
    },
    ffmpegRuns: () => ffmpegRuns,
    awaitJobs: async () => {
      const deadline = Date.now() + 30_000;
      while (pendingJobs.size > 0) {
        if (Date.now() > deadline) throw new Error('detached jobs did not finish in time');
        await Promise.allSettled([...pendingJobs]);
      }
    },
    close: async () => {
      await app.close();
      // Every detached job writes under `dataDir`; let them finish before it is removed.
      await Promise.allSettled([...pendingTagWrites, ...pendingOrganise, ...pendingJobs]);
      await sql.end({ timeout: 5 });
      await cleanup();
    },
  };
}

export interface ApiResponse<T = unknown> {
  status: number;
  body: T;
  headers: Headers;
  text: string;
}

export async function call<T = unknown>(
  baseUrl: string,
  method: string,
  path: string,
  options: {
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
    rawBody?: Buffer;
  } = {},
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  let body: string | Buffer | undefined;
  if (options.rawBody) {
    body = options.rawBody;
  } else if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  const requestInit: RequestInit = { method, headers };
  if (body !== undefined) requestInit.body = body as RequestInit['body'];
  const response = await fetch(`${baseUrl}${path}`, requestInit);
  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  return { status: response.status, body: parsed as T, headers: response.headers, text };
}

export interface LoginResult {
  accessToken: string;
  refreshToken: string;
}

export async function login(
  baseUrl: string,
  password = TEST_ADMIN_PASSWORD,
  email = TEST_ADMIN_EMAIL,
): Promise<LoginResult> {
  const response = await call<{ accessToken: string; refreshToken: string }>(
    baseUrl,
    'POST',
    '/auth/login',
    { body: { email, password, deviceId: randomUUID(), platform: 'cli' } },
  );
  if (response.status !== 200) {
    throw new Error(`login failed: ${response.status} ${response.text}`);
  }
  return response.body;
}

export async function uploadFixture(
  baseUrl: string,
  token: string,
  name: string,
  options: { expectImport?: boolean; path?: string; omitSha?: boolean } = {},
): Promise<{ importId: string; uploadId: string; sha256: string }> {
  const path = options.path ?? fixture(name);
  const bytes = await readFile(path);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const init = await call<{ uploadId: string; chunkSizeBytes: number }>(baseUrl, 'POST', '/uploads', {
    token,
    headers: { 'idempotency-key': randomUUID() },
    body: {
      filename: name,
      sizeBytes: bytes.length,
      ...(options.omitSha ? {} : { sha256 }),
    },
  });
  if (init.status !== 201) throw new Error(`upload init failed: ${init.status} ${init.text}`);
  const uploadId = init.body.uploadId;
  const chunkSize = init.body.chunkSizeBytes;
  for (let index = 0; index * chunkSize < bytes.length; index += 1) {
    const start = index * chunkSize;
    const end = Math.min(start + chunkSize, bytes.length) - 1;
    const chunk = bytes.subarray(start, end + 1);
    const response = await call(baseUrl, 'PUT', `/uploads/${uploadId}/chunks/${index}`, {
      token,
      rawBody: chunk,
      headers: {
        'content-type': 'application/octet-stream',
        'content-range': `bytes ${start}-${end}/${bytes.length}`,
      },
    });
    if (response.status !== 204) {
      throw new Error(`chunk ${index} failed: ${response.status} ${response.text}`);
    }
  }
  const complete = await call<{ importId: string }>(
    baseUrl,
    'POST',
    `/uploads/${uploadId}/complete`,
    {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: options.omitSha ? {} : { sha256 },
    },
  );
  if (complete.status !== 202) {
    throw new Error(`complete failed: ${complete.status} ${complete.text}`);
  }
  const importId = complete.body.importId;
  if (options.expectImport !== false) await waitForImport(baseUrl, token, importId);
  return { importId, uploadId, sha256 };
}

export async function waitForImport(
  baseUrl: string,
  token: string,
  importId: string,
): Promise<{ status: string; trackId: string | null; error: { code: string } | null }> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const response = await call<{
      status: string;
      trackId: string | null;
      error: { code: string } | null;
    }>(baseUrl, 'GET', `/imports/${importId}`, { token });
    if (response.status === 404) throw new Error('import disappeared');
    if (['succeeded', 'partial', 'failed'].includes(response.body.status)) return response.body;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`import ${importId} did not finish in time`);
}
