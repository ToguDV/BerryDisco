import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import type { EnqueueFn } from '../src/context.js';
import { importUpload, scanLibrary, type WorkerContext } from '../../worker/src/import.js';
import { writeTrackTags } from '../../worker/src/tag-write.js';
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
  /** Enables the real pino logger and forwards its output to this stream (SEC-25/26). */
  logStream?: { write: (chunk: string) => void };
  logLevel?: AppConfig['LOG_LEVEL'];
}

export async function createHarness(options: HarnessOptions = {}): Promise<Harness> {
  const overrides: Partial<AppConfig> = {};
  if (options.maxUploadBytes) {
    overrides.maxUploadBytes = options.maxUploadBytes;
    overrides.MAX_UPLOAD_MB = Math.max(1, Math.ceil(options.maxUploadBytes / (1024 * 1024)));
  }
  if (options.corsOrigins) overrides.corsOrigins = options.corsOrigins;
  if (options.logLevel) overrides.LOG_LEVEL = options.logLevel;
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

  const pendingTagWrites = new Set<Promise<void>>();

  const enqueue: EnqueueFn = async (queue, data) => {
    if (queue === 'import.upload' && data.importId && data.uploadId) {
      setTimeout(() => {
        void importUpload(workerCtx, data.importId!, data.uploadId!, 0, 3).catch(() => undefined);
      }, 0);
    }
    if (queue === 'import.scan') {
      setTimeout(() => {
        void scanLibrary(workerCtx, data.scanRoot).catch(() => undefined);
      }, 0);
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
    return `test-${randomUUID()}`;
  };

  const app = await buildApp({
    sql,
    config,
    enqueue,
    logger: options.logStream ? true : false,
    ...(options.logStream ? { loggerStream: options.logStream } : {}),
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
    close: async () => {
      await app.close();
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
