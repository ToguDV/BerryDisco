import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { UploadRow } from '@berrydisco/contracts';
import type { ApiClient, ApiResponse, RequestOptions } from './api-client.js';
import type { SessionManager } from './session-manager.js';
import { UploadEngine } from './upload-engine.js';

/**
 * The engine, driven by a scripted `ApiClient`. What is asserted here is the
 * behaviour that produced a wall of red rows in the field: a `429` pauses the
 * queue (it never fails a file), and "Stop all" really stops — in-flight chunk
 * requests abort, a backoff timer cannot resurrect a cancelled upload, and the
 * persisted queue is cleared.
 */

interface Call {
  path: string;
  options: RequestOptions;
}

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

function fakeApi(handler: Handler): { api: ApiClient; calls: Call[] } {
  const calls: Call[] = [];
  const api = {
    request: async (path: string, options: RequestOptions = {}): Promise<ApiResponse> => {
      const call = { path, options };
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

  async function engineWith(handler: Handler): Promise<{
    engine: UploadEngine;
    calls: Call[];
  }> {
    const { api, calls } = fakeApi(handler);
    const engine = new UploadEngine(directory, api, fakeSession(), {
      concurrency: 1,
      maxAttempts: 1,
      retryBaseMs: 5,
    });
    await engine.init();
    return { engine, calls };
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

    const persisted = JSON.parse(
      await readFile(join(directory, 'uploads.json'), 'utf8'),
    ) as { rows: UploadRow[] };
    expect(persisted.rows).toHaveLength(0);
  });

  it('keeps tracks that already imported when the queue is stopped', async () => {
    const { engine } = await engineWith((call) => {
      if (call.path === '/uploads') return response({ status: 201, data: SESSION });
      if (call.path.startsWith('/uploads/') && call.path.endsWith('/complete')) {
        return response({
          status: 202,
          data: { importId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a02', status: 'queued', progress: 0 },
        });
      }
      if (call.path.startsWith('/imports/')) {
        return response({
          status: 200,
          data: {
            importId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a02',
            status: 'succeeded',
            progress: 100,
            trackId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a03',
            error: null,
          },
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
    const id = randomUUID();
    await writeFile(
      join(directory, 'uploads.json'),
      JSON.stringify({
        version: 1,
        rows: [
          {
            id,
            serverUrl: 'http://localhost:8080',
            path: file,
            filename: 'track.flac',
            sizeBytes: 20,
            sha256: null,
            status: 'failed',
            errorCode: 'rate_limited',
            trackId: null,
            trackTitle: null,
            existingTrackId: null,
            bytesSent: 0,
            receivedBytes: 0,
            progress: 0,
            resets: 0,
            createdAt: '2026-12-06T01:58:46.069Z',
            updatedAt: '2026-12-06T01:58:46.069Z',
            idempotencyKey: randomUUID(),
            completeKey: randomUUID(),
            uploadId: null,
            importId: null,
            chunkSizeBytes: 8,
            receivedChunks: [],
            importStartedAt: null,
            failedStage: 'upload',
          },
        ],
      }),
    );

    const { engine } = await engineWith(() => response({ status: 204 }));
    const rows = engine.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('queued');
    expect(rows[0]!.errorCode).toBeNull();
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
