import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '@berrydisco/db';
import { makeTestConfig, openTestDatabase, resetDatabase, seedAdmin } from '@berrydisco/test-utils';
import { buildApp } from '../../src/app.js';
import { call, createHarness, login, uploadFixture, type Harness } from '../helpers.js';

/**
 * The regression behind the "too many attempts" spam.
 *
 * With one bucket for every authenticated request (600/min), a folder import
 * drained it with chunk `PUT`s and import polls, so the *reads the interface
 * needs to repaint* were answered 429 and the upload UI showed one failure per
 * file. The live log of that session had 282 429s, 130 of them from that shared
 * bucket and 56 of them on `GET /imports/{id}` alone.
 *
 * Transfer traffic now carries its own per-session budget (SECURITY §5.3), so
 * more than the read window's worth of transfers inside a minute must not
 * produce a single 429.
 */
describe('transfer traffic does not drain the read window', () => {
  let h: Harness;
  let token: string;
  let uploadId: string;
  let importId: string;
  const CHUNK = 1024;
  const CHUNK_PUTS = 700;
  // Just under the per-job budget: the point is that neither of these two
  // streams drains the *shared read* window, which they did before the fix.
  const IMPORT_POLLS = 560;

  beforeAll(async () => {
    h = await createHarness({ maxUploadBytes: 32 * 1024 * 1024 });
    token = (await login(h.baseUrl)).accessToken;

    const init = await call<{ uploadId: string; chunkSizeBytes: number }>(
      h.baseUrl,
      'POST',
      '/uploads',
      {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { filename: 'small.flac', sizeBytes: CHUNK },
      },
    );
    expect(init.status).toBe(201);
    uploadId = init.body.uploadId;

    const job = await uploadFixture(h.baseUrl, token, '01-test-track.flac');
    importId = job.importId;
  });

  afterAll(async () => {
    await h.close();
  });

  it(`accepts ${CHUNK_PUTS} chunk PUTs on one session without a 429`, async () => {
    const bytes = Buffer.alloc(CHUNK, 7);
    let limitedAt = -1;
    for (let index = 0; index < CHUNK_PUTS; index += 1) {
      const response = await call(h.baseUrl, 'PUT', `/uploads/${uploadId}/chunks/0`, {
        token,
        rawBody: bytes,
        headers: {
          'content-type': 'application/octet-stream',
          'content-range': `bytes 0-${CHUNK - 1}/${CHUNK}`,
        },
      });
      // Repeating a stored index with identical bytes is a documented no-op
      // (`API.md` §7.1), which is exactly what makes it a legal burst here.
      if (response.status === 429) {
        limitedAt = index + 1;
        break;
      }
      expect(response.status).toBe(204);
    }
    expect(limitedAt).toBe(-1);
  }, 120_000);

  it(`accepts ${IMPORT_POLLS} import polls without a 429`, async () => {
    let limitedAt = -1;
    for (let index = 0; index < IMPORT_POLLS; index += 1) {
      const response = await call(h.baseUrl, 'GET', `/imports/${importId}`, { token });
      if (response.status === 429) {
        limitedAt = index + 1;
        break;
      }
      expect(response.status).toBe(200);
    }
    expect(limitedAt).toBe(-1);
  }, 120_000);

});

describe('ordinary reads keep their own window', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
  });

  afterAll(async () => {
    await h.close();
  });

  it('still rate-limits the 601st browse request of the minute', async () => {
    // The scope change is narrow: browse traffic keeps the shared budget, so the
    // fix cannot be "delete the limiter" in disguise.
    let limitedAt = -1;
    for (let index = 1; index <= 601; index += 1) {
      const response = await call(h.baseUrl, 'GET', '/tracks', { token });
      if (response.status === 429) {
        limitedAt = index;
        break;
      }
      expect([200, 304]).toContain(response.status);
    }
    expect(limitedAt).toBe(601);
  }, 120_000);
});

interface StatementCounter {
  sql: Sql;
  statements: string[];
  reset: () => void;
}

/**
 * Records the text of every statement the API sends. `postgres` is a tagged-template
 * function, so one `apply` trap sees one round trip; functions are bound to the real
 * client so `sql.begin()` keeps working. Statements inside a transaction are counted
 * too (audit 2026-12-20: a chunk write commits its row and its file together, so it
 * runs in one); `BEGIN`/`COMMIT` are sent by the driver, not through a template, and
 * are not in the list.
 */
function countingSql(inner: Sql): StatementCounter {
  const statements: string[] = [];
  const wrap = (client: Sql): Sql =>
    new Proxy(client, {
      apply(target, thisArg, args) {
        const [first] = args as [unknown];
        if (Array.isArray(first)) {
          statements.push((first as string[]).join('?'));
        } else {
          statements.push('<unsafe>');
        }
        return Reflect.apply(target, thisArg, args);
      },
      get(target, property) {
        const value = Reflect.get(target, property) as unknown;
        if (property === 'begin' && typeof value === 'function') {
          return (optionsOrFn: unknown, maybeFn?: unknown) => {
            const fn = (typeof optionsOrFn === 'function' ? optionsOrFn : maybeFn) as (
              tx: Sql,
            ) => unknown;
            const wrapped = (tx: unknown): unknown => fn(wrap(tx as Sql));
            return typeof optionsOrFn === 'function'
              ? (value as (cb: unknown) => unknown).call(target, wrapped)
              : (value as (options: unknown, cb: unknown) => unknown).call(target, optionsOrFn, wrapped);
          };
        }
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as unknown as Sql;
  return {
    sql: wrap(inner),
    statements,
    reset: () => {
      statements.length = 0;
    },
  };
}

/**
 * A folder import is 500 files of ~6 chunks through this route. A chunk `PUT` used to
 * cost seven statements — the session read plus its chunk list, the same chunk SELECT
 * twice, the INSERT, a `sum(size)` over every chunk of the session and an UPDATE — so
 * a session cost statements in O(chunks²). What is asserted here is the shape of the
 * fix rather than a stopwatch: a chunk write is the session read plus one statement,
 * nothing aggregates `upload_chunks`, and `bytes_received` stays exact when chunks
 * arrive out of order, twice, or not at all.
 *
 * Declared last, its own app: `createHarness()` resets the database, and this suite
 * needs a client it can count the statements of.
 */
describe('a chunk PUT is two statements and never re-aggregates the session', () => {
  const CHUNK_SIZE = 8 * 1024 * 1024;
  // Six chunks, the last one short: 41 MiB keeps the session inside one file upload's
  // worth of work while exercising every index of a full 8 MiB chunk except the last.
  const SIZE = CHUNK_SIZE * 5 + 4096;

  let counter: StatementCounter;
  let sql: Sql;
  let app: FastifyInstance;
  let token: string;
  let baseUrl: string;
  let cleanupDataDir: () => Promise<void>;

  beforeAll(async () => {
    const testConfig = await makeTestConfig({
      maxUploadBytes: 96 * 1024 * 1024,
      MAX_UPLOAD_MB: 96,
    });
    cleanupDataDir = testConfig.cleanup;
    sql = await openTestDatabase();
    await resetDatabase(sql);
    await seedAdmin(sql, testConfig.config);
    counter = countingSql(sql);
    app = await buildApp({ sql: counter.sql, config: testConfig.config, logger: false });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    if (!address || typeof address === 'string') throw new Error('Failed to bind test server');
    baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
    token = (await login(baseUrl)).accessToken;
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await sql.end({ timeout: 5 });
    await cleanupDataDir();
  });

  async function initSession(sizeBytes: number, sha256?: string): Promise<string> {
    const init = await call<{ uploadId: string }>(baseUrl, 'POST', '/uploads', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: { filename: 'folder-track.flac', sizeBytes, ...(sha256 ? { sha256 } : {}) },
    });
    expect(init.status, init.text).toBe(201);
    return init.body.uploadId;
  }

  function putChunk(
    uploadId: string,
    index: number,
    body: Buffer,
    total: number,
    start: number,
  ): Promise<{ status: number; text: string; body: { error?: { details?: { reason?: string } } } }> {
    return call(baseUrl, 'PUT', `/uploads/${uploadId}/chunks/${index}`, {
      token,
      rawBody: body,
      headers: {
        'content-type': 'application/octet-stream',
        'content-range': `bytes ${start}-${start + body.length - 1}/${total}`,
      },
    });
  }

  async function readSession(
    uploadId: string,
  ): Promise<{ receivedChunks: number[]; receivedBytes: number }> {
    const response = await call<{ receivedChunks: number[]; receivedBytes: number }>(
      baseUrl,
      'GET',
      `/uploads/${uploadId}`,
      { token },
    );
    expect(response.status, response.text).toBe(200);
    return response.body;
  }

  function expectNoAggregate(): void {
    expect(counter.statements.join('\n')).not.toMatch(/sum\s*\(/i);
  }

  it('answers a fresh chunk with 204 after one read and one write', async () => {
    const bytes = Buffer.alloc(4096, 1);
    const uploadId = await initSession(bytes.length);

    counter.reset();
    const response = await putChunk(uploadId, 0, bytes, bytes.length, 0);
    expect(response.status, response.text).toBe(204);
    expect(counter.statements.length, counter.statements.join('\n---\n')).toBe(2);
    expectNoAggregate();
    expect((await readSession(uploadId)).receivedBytes).toBe(bytes.length);
  });

  it('keeps the counter exact over six out-of-order chunks, a repeat and a conflict', async () => {
    const bytes = Buffer.alloc(SIZE, 5);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const uploadId = await initSession(SIZE, sha256);

    const order = [3, 0, 5, 1, 2, 4];
    const sizes = new Map<number, number>();
    for (const index of order) {
      const start = index * CHUNK_SIZE;
      const end = Math.min(start + CHUNK_SIZE, SIZE) - 1;
      const chunk = bytes.subarray(start, end + 1);
      sizes.set(index, chunk.length);

      counter.reset();
      const response = await putChunk(uploadId, index, chunk, SIZE, start);
      expect(response.status, response.text).toBe(204);
      // Two statements whether two chunks are stored or five: the old path scanned
      // every stored chunk to recompute the byte count, so this number used to grow.
      expect(counter.statements.length, `chunk ${index}: ${counter.statements.join('\n---\n')}`).toBe(2);
      expectNoAggregate();

      const expectedBytes = [...sizes.values()].reduce((total, size) => total + size, 0);
      const session = await readSession(uploadId);
      expect(session.receivedChunks).toEqual([...sizes.keys()].sort((a, b) => a - b));
      expect(session.receivedBytes).toBe(expectedBytes);
    }
    expect([...sizes.values()].reduce((total, size) => total + size, 0)).toBe(SIZE);

    // Repeating a stored index with identical bytes is a documented no-op, and it must
    // not double-count the bytes.
    const repeatStart = 2 * CHUNK_SIZE;
    counter.reset();
    const repeat = await putChunk(
      uploadId,
      2,
      bytes.subarray(repeatStart, repeatStart + CHUNK_SIZE),
      SIZE,
      repeatStart,
    );
    expect(repeat.status, repeat.text).toBe(204);
    expect(counter.statements.length, counter.statements.join('\n---\n')).toBe(2);
    expect((await readSession(uploadId)).receivedBytes).toBe(SIZE);

    // Different bytes for a stored index stay a 409 `chunk_mismatch`, and the session
    // keeps the bytes it had.
    const different = Buffer.from(bytes.subarray(repeatStart, repeatStart + CHUNK_SIZE));
    different[0] = 0xff;
    counter.reset();
    const conflict = await putChunk(uploadId, 2, different, SIZE, repeatStart);
    expect(conflict.status).toBe(409);
    expect(conflict.body.error?.details?.reason).toBe('chunk_mismatch');
    expect(counter.statements.length).toBeLessThanOrEqual(3);
    const afterConflict = await readSession(uploadId);
    expect(afterConflict.receivedBytes).toBe(SIZE);
    expect(afterConflict.receivedChunks).toEqual([0, 1, 2, 3, 4, 5]);

    // The incremental counter is what `/complete` compares against the declared size,
    // so a coherent session must still complete and enqueue its import.
    const complete = await call<{ importId: string }>(baseUrl, 'POST', `/uploads/${uploadId}/complete`, {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: { sha256 },
    });
    expect(complete.status, complete.text).toBe(202);
    expect(complete.body.importId).toBeTruthy();

    const rows = await sql<{ bytes_received: string; status: string }[]>`
      SELECT bytes_received, status FROM uploads WHERE id = ${uploadId}
    `;
    expect(Number(rows[0]!.bytes_received)).toBe(SIZE);
    expect(rows[0]!.status).toBe('completed');
  }, 120_000);
});
