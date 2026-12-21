import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImportJob, UploadsDelta } from '@berrydisco/contracts';
import type { ApiClient, ApiResponse, RequestOptions } from './api-client.js';
import { apiPathFor, apiQuery, type OperationId } from './api-paths.g.js';
import { createLogger, type LogFields } from './logger.js';
import type { SessionManager } from './session-manager.js';
import { UploadEngine, type StoredUpload, type UploadEngineOptions } from './upload-engine.js';

/**
 * The engine, driven by a scripted `ApiClient`. What is asserted here is the
 * behaviour that produced a wall of red rows in the field — a `429` pauses the
 * queue (it never fails a file) and "Stop all" really stops, in-flight chunk
 * requests abort, a backoff timer cannot resurrect a cancelled upload, and the
 * persisted queue is cleared — plus the cost of a 500-file drop: one queue write,
 * one queue scan, one poll timer, and one `Date.now()` per snapshot.
 */

interface Call {
  /** The route, without the version prefix: every assertion below is about a route. */
  path: string;
  /** The path `ApiClient` would have requested, prefix included (`apiPathFor` built it). */
  url: string;
  operation: OperationId;
  options: RequestOptions & { params?: Record<string, string | number> };
  at: number;
}

const ROUTE_PREFIX = '/api/v1';

type Handler = (call: Call) => Promise<ApiResponse> | ApiResponse;

function response(partial: Partial<ApiResponse> = {}): ApiResponse {
  return {
    status: 200,
    data: null,
    error: null,
    etag: null,
    notModified: false,
    retryAfterMs: null,
    ...partial,
  };
}

const SESSION = {
  uploadId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a01',
  chunkSizeBytes: 8,
  chunkCount: 3,
  receivedChunks: [] as number[],
  receivedBytes: 0,
  status: 'open' as const,
  alreadyExists: false,
  existingTrackId: null,
  expiresAt: '2026-12-07T10:00:00.000Z',
};

const IMPORT_ID = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a02';

/** The ids one status read asks for, or null when the call is not a poll. */
function statusPollIds(call: Call): string[] | null {
  const prefix = '/imports?ids=';
  if (!call.path.startsWith(prefix)) return null;
  return decodeURIComponent(call.path.slice(prefix.length))
    .split(',')
    .filter((id) => id.length > 0);
}

function importJob(importId: string, overrides: Partial<ImportJob> = {}): ImportJob {
  return {
    importId,
    uploadId: null,
    status: 'queued',
    progress: 0,
    trackId: null,
    warnings: [],
    error: null,
    createdAt: '2026-12-06T01:58:46.069Z',
    startedAt: null,
    finishedAt: null,
    ...overrides,
  };
}

/** One `ImportJob` per requested id, all in `status`: the batch endpoint's shape. */
function pollAnswer(call: Call, status: ImportJob['status'], overrides: Partial<ImportJob> = {}): ApiResponse {
  return response({
    status: 200,
    data: {
      items: (statusPollIds(call) ?? []).map((importId) => importJob(importId, { status, ...overrides })),
    },
  });
}

function fakeApi(handler: Handler): { api: ApiClient; calls: Call[] } {
  const calls: Call[] = [];
  const api = {
    // The engine names a documented operation and never a URL. The URL is built here by the same
    // generated helper `ApiClient` uses, so a route the document does not have cannot appear in
    // `calls` at all (ADR-0014).
    request: async (
      operation: OperationId,
      options: RequestOptions & { params?: Record<string, string | number> } = {},
    ): Promise<ApiResponse> => {
      const url = `${apiPathFor(operation, options.params ?? {})}${options.query ? apiQuery(options.query) : ''}`;
      const call = { path: url.replace(ROUTE_PREFIX, ''), url, operation, options, at: Date.now() };
      calls.push(call);
      return handler(call);
    },
  } as unknown as ApiClient;
  return { api, calls };
}

function fakeSession(): SessionManager {
  return {
    signedIn: true,
    serverUrl: 'http://localhost:8080',
    state: () => ({
      serverUrl: 'http://localhost:8080',
      signedIn: true,
      serverInfo: { limits: { allowedCodecs: ['flac'], maxUploadBytes: 1 << 30 } },
    }),
  } as unknown as SessionManager;
}

describe('UploadEngine', () => {
  let directory: string;
  let file: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'berrydisco-upload-'));
    file = join(directory, 'track.flac');
    await writeFile(file, Buffer.alloc(20, 3));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  async function engineWith(
    handler: Handler,
    options: UploadEngineOptions = {},
  ): Promise<{
    engine: UploadEngine;
    calls: Call[];
  }> {
    const { api, calls } = fakeApi(handler);
    const engine = new UploadEngine(directory, api, fakeSession(), {
      concurrency: 1,
      maxAttempts: 1,
      retryBaseMs: 5,
      logger: createLogger({ level: 'silent' }),
      ...options,
    });
    await engine.init();
    return { engine, calls };
  }

  function storedRow(overrides: Partial<StoredUpload> = {}): StoredUpload {
    return {
      id: randomUUID(),
      serverUrl: 'http://localhost:8080',
      path: file,
      filename: 'track.flac',
      sizeBytes: 20,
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
      createdAt: '2026-12-06T01:58:46.069Z',
      updatedAt: '2026-12-06T01:58:46.069Z',
      idempotencyKey: randomUUID(),
      completeKey: randomUUID(),
      uploadId: null,
      importId: null,
      chunkSizeBytes: 8,
      receivedChunks: [],
      importStartedAt: null,
      failedStage: null,
      retryAt: null,
      ...overrides,
    };
  }

  /** Writes a queue file as a given version left it: the fixture is the on-disk shape. */
  async function seed(version: 1 | 2, rows: unknown[]): Promise<void> {
    await writeFile(join(directory, 'uploads.json'), JSON.stringify({ version, rows }));
  }

  async function persisted(): Promise<{ version: number; rows: Array<Record<string, unknown>> }> {
    return JSON.parse(await readFile(join(directory, 'uploads.json'), 'utf8')) as {
      version: number;
      rows: Array<Record<string, unknown>>;
    };
  }

  it('pauses on a 429 instead of failing the file', async () => {
    let openings = 0;
    const { engine } = await engineWith((call) => {
      if (call.path === '/uploads') {
        openings += 1;
        if (openings === 1) {
          return response({
            status: 429,
            error: { code: 'rate_limited', status: 429, requestId: null, details: null },
            retryAfterMs: 60_000,
          });
        }
        return response({ status: 201, data: SESSION });
      }
      if (call.path.startsWith('/uploads/') && call.path.endsWith('/chunks/0')) {
        return response({ status: 204 });
      }
      return response({ status: 204 });
    });

    const [row] = await engine.addPaths([file]);
    expect(row).toBeDefined();

    // Wait for the first refusal to be recorded.
    await waitFor(() => engine.list().some((candidate) => (candidate.retryAfterMs ?? 0) > 0));
    const paused = engine.list()[0]!;
    // Not `failed`: the file keeps its session, its bytes and its place in the
    // queue. The wait is a number the drawer renders once for the whole queue.
    expect(paused.status).not.toBe('failed');
    expect(paused.errorCode).toBeNull();
    expect(paused.retryAfterMs).toBeGreaterThan(0);

    await engine.close();
  });

  it('aborts an in-flight chunk when the whole queue is stopped', async () => {
    let chunkStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      chunkStarted = resolve;
    });
    let aborted = false;

    const { engine } = await engineWith(async (call) => {
      if (call.path === '/uploads') return response({ status: 201, data: SESSION });
      if (call.path.startsWith('/uploads/') && call.path.includes('/chunks/')) {
        chunkStarted();
        return new Promise<ApiResponse>((resolve) => {
          call.options.signal?.addEventListener('abort', () => {
            aborted = true;
            resolve(
              response({
                status: 0,
                error: { code: 'network_unreachable', status: null, requestId: null, details: null },
              }),
            );
          });
        });
      }
      return response({ status: 204 });
    });

    await engine.addPaths([file]);
    await started;
    const result = await engine.cancelAll();

    expect(result.cancelled).toBe(1);
    expect(aborted).toBe(true);
    expect(engine.list()).toHaveLength(0);
    await engine.close();
  });

  it('does not let a 429 backoff resurrect a cancelled upload', async () => {
    const { engine, calls } = await engineWith((call) => {
      if (call.path === '/uploads') {
        return response({
          status: 429,
          error: { code: 'rate_limited', status: 429, requestId: null, details: null },
          // Long enough that the cancel lands inside the wait.
          retryAfterMs: 3_600_000,
        });
      }
      return response({ status: 204 });
    });

    await engine.addPaths([file]);
    await waitFor(() => calls.some((call) => call.path === '/uploads'));
    const result = await engine.cancelAll();
    const before = calls.length;

    // A minute of wall clock would be needed; the point is that no timer fires.
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(result.cancelled).toBe(1);
    expect(calls.length).toBe(before);
    expect(engine.list()).toHaveLength(0);
    await engine.close();
  });

  it('logs a failed row with its code and the file name, never the directory', async () => {
    // Gap 8: the terminal failure used to be a row property and a swallowed `catch`. The support
    // log has to carry the reason without carrying the user's library path (SECURITY §7.6, and the
    // stricter reading `logger.ts` documents).
    const lines: string[] = [];
    const { engine } = await engineWith(
      (call) => {
        if (call.path === '/uploads') {
          return response({
            status: 500,
            error: { code: 'internal_error', status: 500, requestId: 'req-1', details: null },
          });
        }
        return response({ status: 204 });
      },
      { logger: createLogger({ level: 'debug', sink: (line) => lines.push(line) }) },
    );

    await engine.addPaths([file]);
    await waitFor(() => engine.list().some((row) => row.status === 'failed'));
    await engine.close();

    const records = lines.map((line) => JSON.parse(line) as LogFields);
    const failure = records.find((record) => record.msg === 'upload.row.failed');
    expect(failure).toBeDefined();
    expect(failure?.code).toBe('internal_error');
    expect(failure?.stage).toBe('upload');
    expect(failure?.filename).toBe('track.flac');
    expect(failure?.uploadId).toBe(engine.list()[0]?.id);
    expect(failure?.level).toBe('warn');
    // The queue file and the temp directory are absolute paths; neither may appear.
    expect(lines.join('')).not.toContain(directory);
    expect(lines.join('')).not.toContain(tmpdir());
  });

  it('clears the persisted queue so a restart does not resume what was stopped', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    const { engine } = await engineWith(async (call) => {
      if (call.path === '/uploads') return response({ status: 201, data: SESSION });
      if (call.path.startsWith('/uploads/') && call.path.includes('/chunks/')) {
        await held;
        return response({ status: 204 });
      }
      return response({ status: 204 });
    });

    await engine.addPaths([file]);
    await waitFor(() => engine.list().some((row) => row.status === 'uploading'));
    await engine.cancelAll();
    release();
    await engine.close();

    const queue = await persisted();
    expect(queue.rows).toHaveLength(0);
    expect(queue.version).toBe(2);
  });

  it('keeps tracks that already imported when the queue is stopped', async () => {
    const { engine } = await engineWith((call) => {
      if (call.path === '/uploads') return response({ status: 201, data: SESSION });
      if (call.path.startsWith('/uploads/') && call.path.endsWith('/complete')) {
        return response({
          status: 202,
          data: { importId: IMPORT_ID, status: 'queued', progress: 0 },
        });
      }
      if (statusPollIds(call)) {
        return pollAnswer(call, 'succeeded', {
          progress: 100,
          trackId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a03',
        });
      }
      if (call.path.startsWith('/tracks/')) {
        return response({ status: 200, data: { title: 'A track' } });
      }
      return response({ status: 204 });
    });

    await engine.addPaths([file]);
    await waitFor(() => engine.list().some((row) => row.status === 'done'));

    const result = await engine.cancelAll();
    expect(result.cancelled).toBe(0);
    expect(engine.list().filter((row) => row.status === 'done')).toHaveLength(1);
    await engine.close();
  });

  it('heals rows the old engine failed with rate_limited', async () => {
    await seed(1, [{ ...storedRow(), status: 'failed', errorCode: 'rate_limited', failedStage: 'upload' }]);

    const { engine } = await engineWith(() => response({ status: 204 }));
    const rows = engine.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('queued');
    expect(rows[0]!.errorCode).toBeNull();
    await engine.close();
  });

  it('waits out the whole Retry-After, not just the first slice', async () => {
    let openings = 0;
    const openingsAt: number[] = [];
    const { engine } = await engineWith(
      (call) => {
        if (call.path === '/uploads') {
          openings += 1;
          openingsAt.push(call.at);
          if (openings === 1) {
            return response({
              status: 429,
              error: { code: 'rate_limited', status: 429, requestId: null, details: null },
              // 7.5 slices of 20 ms: one slice is not enough to reach the gate.
              retryAfterMs: 150,
            });
          }
          return response({ status: 201, data: SESSION });
        }
        return response({ status: 204 });
      },
      { maxWaitSliceMs: 20 },
    );

    await engine.addPaths([file]);
    await waitFor(() => openingsAt.length >= 2, 3_000);

    const gapMs = openingsAt[1]! - openingsAt[0]!;
    // One slice (20 ms) and the request goes out at ~20 ms; the gate closes at 150.
    expect(gapMs).toBeGreaterThanOrEqual(120);
    await engine.close();
  });

  it('writes the queue a bounded number of times while rows settle', async () => {
    const paths: string[] = [];
    for (let index = 0; index < 50; index += 1) {
      const path = join(directory, `bulk-${index}.flac`);
      await writeFile(path, Buffer.alloc(20, index % 7));
      paths.push(path);
    }

    const { engine } = await engineWith((call) => {
      if (call.path === '/uploads') return response({ status: 201, data: SESSION });
      if (call.path.startsWith('/uploads/') && call.path.endsWith('/complete')) {
        return response({
          status: 409,
          error: { code: 'duplicate_track', status: 409, requestId: null, details: null },
        });
      }
      return response({ status: 204 });
    });

    await engine.addPaths(paths);
    const afterAdd = engine.queueWrites;
    await waitFor(() => engine.list().every((row) => row.status === 'duplicate'), 15_000);
    const afterSettle = engine.queueWrites;

    // Fifty rows finished; the queue file was not written fifty times.
    expect(afterSettle - afterAdd).toBeLessThanOrEqual(3);

    await engine.close();
    // close() is the barrier: the final state is on disk, whatever the debounce had left.
    const queue = await persisted();
    expect(queue.rows).toHaveLength(50);
    expect(queue.rows.every((row) => row.status === 'duplicate')).toBe(true);
  });

  it('round-trips acknowledged chunks between v1 arrays and v2 ranges', async () => {
    const single = storedRow({ receivedChunks: [5], receivedBytes: 8, bytesSent: 8 });
    const twoGigabytes = storedRow({
      receivedChunks: Array.from({ length: 256 }, (_, index) => index),
      receivedBytes: 256 * 8,
      bytesSent: 256 * 8,
    });
    const empty = storedRow();
    await seed(1, [single, twoGigabytes, empty]);

    const { engine } = await engineWith(() => response({ status: 204 }));
    await engine.close();

    const queue = await persisted();
    expect(queue.version).toBe(2);
    expect(queue.rows[0]!.chunkRanges).toEqual([[5, 5]]);
    expect(queue.rows[1]!.chunkRanges).toEqual([[0, 255]]);
    expect(queue.rows[2]!.chunkRanges).toEqual([]);
    // A v1 array is not carried along beside the ranges: one representation on disk.
    expect(queue.rows[0]).not.toHaveProperty('receivedChunks');

    // And v2 is read back as the same indexes it described.
    const { engine: reopened } = await engineWith(() => response({ status: 204 }));
    await reopened.close();
    const again = await persisted();
    expect(again.rows[1]!.chunkRanges).toEqual([[0, 255]]);
    expect(again.rows[0]!.chunkRanges).toEqual([[5, 5]]);
  });

  it('coalesces pump() calls into one queue scan', async () => {
    const { engine } = await engineWith(() => response({ status: 204 }));
    const before = engine.pumpRuns;

    for (let index = 0; index < 50; index += 1) engine.pump();
    await new Promise((resolve) => setTimeout(resolve, 40));

    expect(engine.pumpRuns - before).toBe(1);
    await engine.close();
  });

  it('polls every importing row with one request per tick', async () => {
    const rows = Array.from({ length: 6 }, () =>
      storedRow({
        status: 'importing',
        importId: randomUUID(),
        importStartedAt: new Date().toISOString(),
      }),
    );
    await seed(2, rows.map(({ receivedChunks: _chunks, ...rest }) => ({ ...rest, chunkRanges: [] })));

    const polls: string[][] = [];
    const { engine } = await engineWith(
      (call) => {
        const ids = statusPollIds(call);
        if (!ids) return response({ status: 204 });
        polls.push(ids);
        return pollAnswer(call, 'queued');
      },
      // The second tick is an hour away, so the first request is the whole story.
      { pollConcurrency: 3, pollFastMs: 3_600_000, pollSlowMs: 3_600_000 },
    );

    engine.pump();
    await waitFor(() => polls.length > 0, 3_000);

    // Six importing rows, one request: the batch carries every import id.
    expect(polls).toHaveLength(1);
    expect(polls[0]).toHaveLength(6);
    expect([...polls[0]!].sort()).toEqual(rows.map((row) => row.importId!).sort());
    await engine.close();
  });

  it('caps one poll at 100 ids and the requests in flight at pollConcurrency', async () => {
    const rows = Array.from({ length: 250 }, () =>
      storedRow({
        status: 'importing',
        importId: randomUUID(),
        importStartedAt: new Date().toISOString(),
      }),
    );
    await seed(2, rows.map(({ receivedChunks: _chunks, ...rest }) => ({ ...rest, chunkRanges: [] })));

    let concurrent = 0;
    let peak = 0;
    const sizes: number[] = [];
    const { engine } = await engineWith(
      async (call) => {
        const ids = statusPollIds(call);
        if (!ids) return response({ status: 204 });
        sizes.push(ids.length);
        concurrent += 1;
        peak = Math.max(peak, concurrent);
        await new Promise((resolve) => setTimeout(resolve, 20));
        concurrent -= 1;
        return pollAnswer(call, 'queued');
      },
      { pollConcurrency: 2, pollFastMs: 5, pollSlowMs: 5 },
    );

    engine.pump();
    await waitFor(() => peak >= 2, 3_000);
    await new Promise((resolve) => setTimeout(resolve, 80));

    // 250 rows are three requests' worth, and never more than two are in flight.
    expect(peak).toBe(2);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(100);
    await engine.close();
  });

  it('backs every poll off when the server says 429', async () => {
    const rows = Array.from({ length: 3 }, () =>
      storedRow({
        status: 'importing',
        importId: randomUUID(),
        importStartedAt: new Date().toISOString(),
      }),
    );
    await seed(2, rows.map(({ receivedChunks: _chunks, ...rest }) => ({ ...rest, chunkRanges: [] })));

    const pollTimes: number[] = [];
    const { engine } = await engineWith(
      (call) => {
        if (!statusPollIds(call)) return response({ status: 204 });
        pollTimes.push(call.at);
        return response({
          status: 429,
          error: { code: 'rate_limited', status: 429, requestId: null, details: null },
          retryAfterMs: 300,
        });
      },
      { pollConcurrency: 3, pollFastMs: 5, pollSlowMs: 5 },
    );

    engine.pump();
    await waitFor(() => pollTimes.length > 0, 3_000);
    await new Promise((resolve) => setTimeout(resolve, 120));
    const duringGate = pollTimes.length;
    // One request carries all three rows; then the shared gate holds every one back.
    expect(duringGate).toBeLessThanOrEqual(3);

    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(pollTimes.length).toBeGreaterThan(duringGate);
    await engine.close();
  });

  it('still fails a row whose import never settles', async () => {
    const started = new Date(Date.now() - 60_000).toISOString();
    await seed(2, [
      { ...storedRow({ status: 'importing', importId: randomUUID(), importStartedAt: started }), chunkRanges: [] },
    ]);

    const { engine } = await engineWith(
      (call) => (statusPollIds(call) ? pollAnswer(call, 'queued') : response({ status: 204 })),
      { pollFastMs: 5, pollSlowMs: 5, importTimeoutMs: 10 },
    );

    engine.pump();
    await waitFor(() => engine.list().some((row) => row.status === 'failed'), 3_000);
    expect(engine.list()[0]!.errorCode).toBe('import_timeout');
    await engine.close();
  });

  it('stops every poll when the queue is stopped', async () => {
    const rows = Array.from({ length: 3 }, () =>
      storedRow({
        status: 'importing',
        importId: randomUUID(),
        importStartedAt: new Date().toISOString(),
      }),
    );
    await seed(2, rows.map(({ receivedChunks: _chunks, ...rest }) => ({ ...rest, chunkRanges: [] })));

    const { engine, calls } = await engineWith(
      (call) => (statusPollIds(call) ? pollAnswer(call, 'queued') : response({ status: 204 })),
      { pollConcurrency: 2, pollFastMs: 5, pollSlowMs: 5 },
    );

    engine.pump();
    await waitFor(() => calls.some((call) => statusPollIds(call) !== null), 3_000);
    await engine.cancelAll();
    const before = calls.filter((call) => statusPollIds(call) !== null).length;
    await new Promise((resolve) => setTimeout(resolve, 120));

    expect(calls.filter((call) => statusPollIds(call) !== null).length).toBe(before);
    await engine.close();
  });

  it('reuses a row snapshot until the row changes', async () => {
    const second = join(directory, 'second.flac');
    await writeFile(second, Buffer.alloc(20, 4));

    let held: () => void = () => undefined;
    const blocked = new Promise<void>((resolve) => {
      held = resolve;
    });
    const { engine } = await engineWith(async (call) => {
      if (call.path === '/uploads') return response({ status: 201, data: SESSION });
      if (call.path.startsWith('/uploads/') && call.path.includes('/chunks/')) {
        await blocked;
        return response({ status: 204 });
      }
      return response({ status: 204 });
    });

    const [, queued] = await engine.addPaths([file, second]);
    await waitFor(() => engine.list().some((row) => row.status === 'uploading'));

    const before = engine.list();
    const uploading = before.find((row) => row.status === 'uploading')!;
    await engine.cancel(queued!.id);
    const after = engine.list();

    // The row that did not change is the same object: the renderer can memoise it.
    expect(after.find((row) => row.id === uploading.id)).toBe(uploading);
    // The row that did change is a new one.
    expect(after.find((row) => row.id === queued!.id)).not.toBe(
      before.find((row) => row.id === queued!.id),
    );
    expect(after.find((row) => row.id === queued!.id)!.status).toBe('cancelled');

    held();
    await engine.close();
  });

  it('reads the clock once per snapshot, so one wait is one number', async () => {
    const retryAt = Date.now() + 60_000;
    await seed(2, [
      { ...storedRow({ retryAt }), chunkRanges: [] },
      { ...storedRow({ retryAt }), chunkRanges: [] },
    ]);

    const { engine } = await engineWith(() => response({ status: 204 }));

    let fake = retryAt - 60_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => {
      fake += 7;
      return fake;
    });
    const rows = engine.list();
    clock.mockRestore();

    expect(rows[0]!.retryAfterMs).toBeGreaterThan(0);
    // A fresh `Date.now()` per row makes the second row's wait 7 ms smaller.
    expect(rows[1]!.retryAfterMs).toBe(rows[0]!.retryAfterMs);
    await engine.close();
  });

  it('hashes off the main thread and sends that digest', async () => {
    const contents = Buffer.alloc(3 * 1024 * 1024, 9);
    await writeFile(file, contents);
    const expected = createHash('sha256').update(contents).digest('hex');
    const sent: string[] = [];

    const { engine } = await engineWith((call) => {
      if (call.path === '/uploads') {
        const body = call.options.body as { sha256?: string } | undefined;
        if (body?.sha256) sent.push(body.sha256);
        return response({ status: 201, data: SESSION });
      }
      return response({ status: 204 });
    });

    await engine.addPaths([file]);
    await waitFor(() => sent.length > 0, 5_000);

    expect(sent[0]).toBe(expected);
    // Off the main thread: the digest came from a worker, not the fallback.
    expect(engine.hashMode).toBe('worker');
    await engine.cancelAll();
    await engine.close();
  });

  it('falls back to this thread when a worker refuses to start', async () => {
    const contents = Buffer.alloc(1024, 5);
    await writeFile(file, contents);
    const expected = createHash('sha256').update(contents).digest('hex');
    const sent: string[] = [];

    const { engine } = await engineWith(
      (call) => {
        if (call.path === '/uploads') {
          const body = call.options.body as { sha256?: string } | undefined;
          if (body?.sha256) sent.push(body.sha256);
          return response({ status: 201, data: SESSION });
        }
        return response({ status: 204 });
      },
      // A worker whose program throws is what an environment without workers
      // looks like to `HashPool`: the hash must still happen, on this thread.
      { hashWorkerSource: 'throw new Error("workers are not available here")' },
    );

    await engine.addPaths([file]);
    await waitFor(() => sent.length > 0, 5_000);

    expect(sent[0]).toBe(expected);
    expect(engine.hashMode).toBe('main');
    await engine.cancelAll();
    await engine.close();
  });

  it('fails a file whose bytes changed before it was read', async () => {
    await seed(2, [{ ...storedRow({ sizeBytes: 99 }), chunkRanges: [] }]);

    const { engine } = await engineWith(() => response({ status: 204 }));
    engine.pump();
    await waitFor(() => engine.list().some((row) => row.status === 'failed'), 3_000);
    expect(engine.list()[0]!.errorCode).toBe('file_changed');
    await engine.close();
  });

  it('applies the file ceiling once, at the end of a selection', async () => {
    const { engine } = await engineWith(() => response({ status: 204 }));
    const paths = Array.from({ length: 2_100 }, (_, index) => ({
      path: join(directory, `truncated-${index}.wma`),
      sizeBytes: 1_024,
    }));

    const rows = await engine.addPaths(paths);

    expect(rows).toHaveLength(2_000);
    expect(engine.list()).toHaveLength(2_000);
    // Unsupported extensions never reach the network, so this stays a queue test.
    expect(engine.list().every((row) => row.errorCode === 'unsupported_codec')).toBe(true);
    await engine.close();
  });

  it('sends the changed rows and tombstones the rows that left, not the whole queue', async () => {
    // Unsupported extensions settle the moment they are created, so nothing else in the
    // engine touches them and these assertions are about the deltas, not the transfers.
    const first = join(directory, 'first.wma');
    const second = join(directory, 'second.wma');
    await writeFile(first, Buffer.alloc(4, 1));
    await writeFile(second, Buffer.alloc(4, 2));

    const { engine } = await engineWith(() => response({ status: 204 }));
    const deltas: UploadsDelta[] = [];
    engine.onDelta((delta) => deltas.push(delta));

    const [a, b] = await engine.addPaths([first, second]);

    expect(deltas).toHaveLength(1);
    expect(deltas[0]!.upserts.map((row) => row.id)).toEqual([a!.id, b!.id]);
    expect(deltas[0]!.removed).toEqual([]);

    await engine.remove(a!.id);

    expect(deltas).toHaveLength(2);
    // Exactly one revision per delta: a receiver applies `n + 1` and resyncs on anything
    // else, so a skipped revision would be a resync per tick.
    expect(deltas[1]!.rev).toBe(deltas[0]!.rev + 1);
    // One row left, and only its disappearance is news. At 500 rows this is where the
    // 278 kB snapshot became a tombstone.
    expect(deltas[1]!.upserts).toEqual([]);
    expect(deltas[1]!.removed).toEqual([a!.id]);

    await engine.close();
  });

  it('sends nothing when nothing changed', async () => {
    const only = join(directory, 'only.wma');
    await writeFile(only, Buffer.alloc(4, 3));

    const { engine } = await engineWith(() => response({ status: 204 }));
    const deltas: UploadsDelta[] = [];
    engine.onDelta((delta) => deltas.push(delta));

    const [row] = await engine.addPaths([only]);
    const rev = engine.currentRev;
    // An id the queue does not have: nothing left, so there is nothing to say. An empty
    // delta would only advance the revision and make every listener re-render for it.
    await engine.remove(randomUUID());

    expect(engine.currentRev).toBe(rev);
    expect(deltas).toHaveLength(1);

    await engine.remove(row!.id);
    // Removing the same row twice is one tombstone, not two.
    await engine.remove(row!.id);

    expect(engine.currentRev).toBe(rev + 1);
    expect(deltas).toHaveLength(2);
    expect(deltas[1]!.removed).toEqual([row!.id]);
    expect(engine.snapshot().rows).toEqual([]);

    await engine.close();
  });

  it('resyncs from a snapshot that is current for the next delta', async () => {
    const only = join(directory, 'snapshot.wma');
    await writeFile(only, Buffer.alloc(4, 4));

    const { engine } = await engineWith(() => response({ status: 204 }));
    const deltas: UploadsDelta[] = [];
    engine.onDelta((delta) => deltas.push(delta));

    const [row] = await engine.addPaths([only]);
    // A renderer that joins now is correct from this call alone: the whole queue plus
    // the revision the next delta will be `+ 1` from.
    const snapshot = engine.snapshot();
    expect(snapshot.rev).toBe(deltas[0]!.rev);
    expect(snapshot.rows).toHaveLength(1);

    await engine.cancel(row!.id);

    expect(deltas[1]!.rev).toBe(snapshot.rev + 1);
    expect(deltas[1]!.upserts.map((entry) => entry.status)).toEqual(['cancelled']);

    await engine.close();
  });

  it('retries every failed row as one batch: one queue write, one delta', async () => {
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    await seed(
      2,
      ids.map((id) => ({
        ...storedRow({ id, status: 'failed', errorCode: 'network_unreachable', failedStage: 'upload' }),
        chunkRanges: [],
      })),
    );

    const { engine } = await engineWith(() => response({ status: 204 }));
    const deltas: UploadsDelta[] = [];
    engine.onDelta((delta) => deltas.push(delta));
    const writes = engine.queueWrites;

    const result = await engine.retryMany(ids);

    expect(result.retried).toBe(3);
    // The batch is the point: three rows, one flush, one message.
    expect(engine.queueWrites).toBe(writes + 1);
    expect(deltas).toHaveLength(1);
    expect(deltas[0]!.upserts).toHaveLength(3);
    expect(deltas[0]!.upserts.every((row) => row.status === 'queued')).toBe(true);
    await engine.close();
  });

  it('ignores ids a retry batch no longer owns instead of inventing rows', async () => {
    const gone = randomUUID();
    const { engine } = await engineWith(() => response({ status: 204 }));
    const deltas: UploadsDelta[] = [];
    engine.onDelta((delta) => deltas.push(delta));

    const result = await engine.retryMany([gone]);

    expect(result.retried).toBe(0);
    expect(engine.list()).toEqual([]);
    expect(deltas).toEqual([]);
    await engine.close();
  });

  /**
   * Audit 2026-12-20 ARCH-B3. A session that expired or was cancelled answers
   * 404 on every request now (`openapi.yaml` getUpload, uploadChunk,
   * completeUpload), so `/complete` answers 404 instead of 409 upload_not_open.
   * The row has to carry the code `Retry failed` resets the session for
   * (`upload_session_lost`); `not_found` would keep the dead uploadId and fail
   * every retry the same way.
   */
  it('treats a 404 from complete as a lost session, so a retry starts a fresh one', async () => {
    const id = randomUUID();
    const seedKey = randomUUID();
    await seed(2, [
      {
        ...storedRow({
          id,
          status: 'queued',
          uploadId: SESSION.uploadId,
          idempotencyKey: seedKey,
          sha256: 'b'.repeat(64),
          receivedChunks: [0, 1, 2],
          receivedBytes: 20,
          bytesSent: 20,
        }),
        chunkRanges: [[0, 19]],
      },
    ]);
    let completes = 0;
    const { engine, calls } = await engineWith((call) => {
      if (call.operation === 'getUpload') {
        return response({
          status: 200,
          data: { ...SESSION, receivedChunks: [0, 1, 2], receivedBytes: 20 },
        });
      }
      if (call.operation === 'completeUpload') {
        completes += 1;
        if (completes === 1) {
          return response({
            status: 404,
            error: {
              code: 'not_found',
              status: 404,
              requestId: null,
              details: { resource: 'upload', reason: 'upload_expired' },
            },
          });
        }
        return response({ status: 202, data: importJob(IMPORT_ID) });
      }
      if (call.operation === 'initUpload') return response({ status: 201, data: SESSION });
      return response({ status: 204 });
    });

    await engine.addPaths([]);
    await waitFor(() => engine.list().some((row) => row.status === 'failed'));
    expect(completes).toBe(1);
    const failed = engine.list().find((row) => row.id === id)!;
    expect(failed.errorCode).toBe('upload_session_lost');
    // No chunk was resent: the session list said all three were already stored.
    expect(calls.some((call) => call.operation === 'uploadChunk')).toBe(false);

    const before = calls.length;
    await engine.retry(id);
    await waitFor(() => calls.slice(before).some((call) => call.operation === 'initUpload'));
    const init = calls.slice(before).find((call) => call.operation === 'initUpload')!;
    // A fresh session key: the dead session's key is not reused.
    const header = (init.options.headers as Record<string, string>)['idempotency-key'];
    expect(header).toBeTruthy();
    expect(header).not.toBe(seedKey);
    await engine.close();
  });

  /**
   * Audit 2026-12-20 PERSIST-A1. `/complete` answers 400 `upload_incomplete`
   * when the session's chunk index is full but a file is missing on disk. That
   * failure is not something a retried `/complete` can fix: the engine used to
   * fail the row with `invalid_request`, keep the uploadId and fail again on
   * every `Retry failed`. It is a lost session; the retry must re-upload.
   */
  it('treats a 400 upload_incomplete from complete as a lost session', async () => {
    const id = randomUUID();
    await seed(2, [
      {
        ...storedRow({
          id,
          status: 'queued',
          uploadId: SESSION.uploadId,
          sha256: 'b'.repeat(64),
          receivedChunks: [0, 1, 2],
          receivedBytes: 20,
          bytesSent: 20,
        }),
        chunkRanges: [[0, 19]],
      },
    ]);
    const { engine } = await engineWith((call) => {
      if (call.operation === 'getUpload') {
        return response({
          status: 200,
          data: { ...SESSION, receivedChunks: [0, 1, 2], receivedBytes: 20 },
        });
      }
      if (call.operation === 'completeUpload') {
        return response({
          status: 400,
          error: {
            code: 'invalid_request',
            status: 400,
            requestId: null,
            details: { reason: 'upload_incomplete' },
          },
        });
      }
      return response({ status: 204 });
    });

    await engine.addPaths([]);
    await waitFor(() => engine.list().some((row) => row.status === 'failed'));
    const failed = engine.list().find((row) => row.id === id)!;
    expect(failed.errorCode).toBe('upload_session_lost');
    await engine.close();
  });
});

async function waitFor(predicate: () => boolean, timeoutMs = 3_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('condition not reached');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
