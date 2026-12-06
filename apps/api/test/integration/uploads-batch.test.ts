import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, login, type Harness } from '../helpers.js';

/**
 * `GET /imports?ids=` — the batch form of the import poll.
 *
 * The desktop engine used to spend one request per importing row at 1 Hz and then
 * 0.2 Hz, which is ~744 requests an hour against a per-job budget of 600: a job
 * that queued for more than ~50 minutes was answered 429 and the client paused the
 * row. One request now answers the whole tick, so what is asserted here is the
 * shape of that answer (request order, unknown ids omitted, `Retry-After` while
 * anything is unsettled), the query's ceiling, and that the batch lives in its own
 * bucket instead of the 600/min read window it would otherwise starve.
 */

/** The account-wide batch budget in `apps/api/src/routes/uploads.ts`. */
const IMPORT_BATCH_POLLS = 7_200;

interface ImportJobBody {
  importId: string;
  uploadId: string | null;
  status: string;
  progress: number;
  trackId: string | null;
  warnings: unknown[];
  error: { code: string; message: string } | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

interface ImportJobListBody {
  items: ImportJobBody[];
}

interface ErrorBody {
  error: { code: string; details?: { fields?: { path: string; message: string }[] } };
}

describe('GET /imports?ids= (batch import poll)', () => {
  let h: Harness;
  let token: string;
  let queuedId: string;
  let runningId: string;
  let succeededId: string;
  let unknownId: string;

  /** A job row in the state the worker would leave it: no upload, no file, deterministic. */
  async function seedJob(status: 'queued' | 'running' | 'succeeded', progress: number): Promise<string> {
    const id = randomUUID();
    const settled = status === 'succeeded';
    await h.sql`
      INSERT INTO import_jobs (id, status, progress, created_at, started_at, finished_at)
      VALUES (
        ${id}, ${status}, ${progress},
        now() - interval '2 minutes',
        ${status === 'queued' ? null : new Date(Date.now() - 60_000).toISOString()},
        ${settled ? new Date().toISOString() : null}
      )
    `;
    return id;
  }

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
    queuedId = await seedJob('queued', 0);
    runningId = await seedJob('running', 40);
    succeededId = await seedJob('succeeded', 100);
    unknownId = randomUUID();
  });

  afterAll(async () => {
    await h.close();
  });

  it('answers one id with exactly what the single-id read returns', async () => {
    const single = await call<ImportJobBody>(h.baseUrl, 'GET', `/imports/${queuedId}`, { token });
    expect(single.status).toBe(200);
    // Queued: the single-id read promises a one-second retry.
    expect(single.headers.get('retry-after')).toBe('1');

    const batch = await call<ImportJobListBody>(h.baseUrl, 'GET', `/imports?ids=${queuedId}`, {
      token,
    });
    expect(batch.status).toBe(200);
    expect(batch.body.items).toHaveLength(1);
    // The batch is the same answer, wrapped: same fields, same values.
    expect(batch.body.items[0]).toEqual(single.body);
    expect(batch.headers.get('retry-after')).toBe('1');
  });

  it('returns queued, running and settled jobs in the order they were asked for', async () => {
    const ids = [succeededId, queuedId, runningId];
    const response = await call<ImportJobListBody>(h.baseUrl, 'GET', `/imports?ids=${ids.join(',')}`, {
      token,
    });

    expect(response.status).toBe(200);
    expect(response.body.items.map((job) => job.importId)).toEqual(ids);
    expect(response.body.items.map((job) => job.status)).toEqual(['succeeded', 'queued', 'running']);
    // A settled row is settled: no finishedAt gap, a hundred percent, no error.
    expect(response.body.items[0]!.finishedAt).not.toBeNull();
    expect(response.body.items[0]!.progress).toBe(100);
    // Something is still queued, so the whole answer carries the retry hint.
    expect(response.headers.get('retry-after')).toBe('1');
  });

  it('omits an id no job answers for instead of failing the batch', async () => {
    const response = await call<ImportJobListBody>(
      h.baseUrl,
      'GET',
      `/imports?ids=${succeededId},${unknownId}`,
      { token },
    );

    expect(response.status).toBe(200);
    // One stale id must not cost the client the state of the healthy ones.
    expect(response.body.items.map((job) => job.importId)).toEqual([succeededId]);
    // Nothing in the answer is unsettled, so there is nothing to wait for.
    expect(response.headers.get('retry-after')).toBeNull();
  });

  it('rejects an id over the ceiling, duplicates, an empty list and a missing list', async () => {
    const tooMany = Array.from({ length: 101 }, () => randomUUID());
    const over = await call<ErrorBody>(h.baseUrl, 'GET', `/imports?ids=${tooMany.join(',')}`, {
      token,
    });
    expect(over.status).toBe(400);
    expect(over.body.error.code).toBe('invalid_request');

    const duplicated = await call<ErrorBody>(h.baseUrl, 'GET', `/imports?ids=${queuedId},${queuedId}`, {
      token,
    });
    expect(duplicated.status).toBe(400);
    expect(duplicated.body.error.code).toBe('invalid_request');

    const empty = await call<ErrorBody>(h.baseUrl, 'GET', '/imports?ids=', { token });
    expect(empty.status).toBe(400);

    const missing = await call<ErrorBody>(h.baseUrl, 'GET', '/imports', { token });
    expect(missing.status).toBe(400);
  }, 20_000);

  it('requires a token', async () => {
    const response = await call<ErrorBody>(h.baseUrl, 'GET', `/imports?ids=${queuedId}`, {});
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });

  it('does not spend the 600/min read window', async () => {
    // Above the read window, below the batch budget: if the batch were paid for
    // out of the shared bucket (as it was before transfers got their own), the
    // read below would already be answered 429.
    for (let index = 0; index < 620; index += 1) {
      const response = await call<ImportJobListBody>(h.baseUrl, 'GET', `/imports?ids=${queuedId}`, {
        token,
      });
      expect(response.status).toBe(200);
    }
    const read = await call(h.baseUrl, 'GET', '/tracks', { token });
    expect([200, 304]).toContain(read.status);
  }, 120_000);
});

/**
 * The drain gets its own server: the bucket is per account and in-process, so a
 * fresh harness is the only way to count it from one.
 */
describe('GET /imports?ids= rate limit', () => {
  let h: Harness;
  let token: string;
  let importId: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
    importId = randomUUID();
    await h.sql`
      INSERT INTO import_jobs (id, status, progress) VALUES (${importId}, 'queued', 0)
    `;
  });

  afterAll(async () => {
    await h.close();
  });

  it(`rate-limits the ${IMPORT_BATCH_POLLS + 1}st batch poll of the hour`, async () => {
    let limitedAt = -1;
    let retryAfter: string | null = null;
    for (let index = 1; index <= IMPORT_BATCH_POLLS + 1; index += 1) {
      const response = await call<ErrorBody>(h.baseUrl, 'GET', `/imports?ids=${importId}`, {
        token,
      });
      if (response.status === 429) {
        limitedAt = index;
        retryAfter = response.headers.get('retry-after');
        expect(response.body.error.code).toBe('rate_limited');
        break;
      }
      expect(response.status).toBe(200);
    }
    expect(limitedAt).toBe(IMPORT_BATCH_POLLS + 1);
    // A refused poll says how long the window still has, never "retry now".
    expect(Number(retryAfter)).toBeGreaterThan(0);
  }, 300_000);
});
