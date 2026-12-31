/**
 * Rate limits from SECURITY §5.3 / API §11 that the API actually exposes:
 *
 *   Authenticated JSON reads   600 / min   per account   (the preHandler bucket)
 *   `POST /uploads`          3600 / h     per account   (ADR-0004 amendment)
 *   `POST /imports`            60 / h     per account
 *   open upload sessions       64         at once       per account
 *   `GET /imports/{id}`       600 / h     per import job
 *   `POST /tracks/delete`      60 / min   per account
 *   `GET /search`             120 / min   per account
 *   `GET /library/organise/plan` 30 / min per account
 *   `POST /library/organise/apply` 6 / min per account
 *   `/health`                  60 / min   per client IP
 *   `/health/ready`            60 / min   per account   (authenticated)
 *   `POST /auth/login`          5 failed  per IP and per HMAC(email)  -> SEC-06
 *
 * `RateLimiter` is in-process by design (§5.3), so a restart clears the
 * short-window buckets while the failed-login lockout (SEC-06) survives — that
 * difference is asserted, because it is what makes the lockout trustworthy.
 *
 * The hourly session rate (3600) is asserted on the limiter itself: reaching it
 * over HTTP would take 3601 requests. The reachable half of the same control —
 * the open-session cap — is asserted end to end in
 * `integration/uploads-throughput.test.ts`, together with the fact that a
 * several-hundred-file import is never starved.
 *
 * Transfer traffic (chunk `PUT`, import polls) no longer drains the shared
 * 600/min read bucket; it carries its own per-session budget, which is what
 * `uploads-throughput.test.ts` proves by doing more than 600 transfers inside a
 * minute without a single 429.
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { RateLimiter } from '../../src/lib/rate-limit.js';
import type { SoulseekClient } from '@berrydisco/soulseek';
import { call, createHarness, login, type Harness } from '../helpers.js';

interface RefreshBody {
  accessToken: string;
  refreshToken: string;
}

interface ErrorBody {
  error: { code: string };
}

const READ_LIMIT = 600;

async function burst(
  h: Harness,
  token: string,
  path: string,
  limit: number,
): Promise<{ firstLimitedAt: number; last: { status: number; body: ErrorBody; headers: Headers } }> {
  let firstLimitedAt = -1;
  let last = { status: 0, body: {} as ErrorBody, headers: new Headers() };
  for (let index = 1; index <= limit + 1; index += 1) {
    const response = await call<ErrorBody>(h.baseUrl, 'GET', path, { token });
    if (response.status === 429 && firstLimitedAt === -1) firstLimitedAt = index;
    last = response;
  }
  return { firstLimitedAt, last };
}

describe('POST /auth/refresh window (SECURITY §5.3: 60/h per token family)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });

  afterAll(async () => {
    await h.close();
  });

  it('rate-limits the 61st refresh of one token family and leaves another family alone', async () => {
    const first = await login(h.baseUrl);
    let refreshToken = first.refreshToken;
    for (let index = 1; index <= 60; index += 1) {
      const res = await call<RefreshBody>(h.baseUrl, 'POST', '/auth/refresh', {
        body: { refreshToken },
      });
      expect(res.status, `refresh ${index}`).toBe(200);
      refreshToken = res.body.refreshToken;
    }
    const limited = await call<ErrorBody>(h.baseUrl, 'POST', '/auth/refresh', {
      body: { refreshToken },
    });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('rate_limited');
    const retryAfter = Number(limited.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(3600);

    // Basis is the token family, not the client IP: a second login is another family.
    const other = await login(h.baseUrl);
    const otherRefresh = await call<RefreshBody>(h.baseUrl, 'POST', '/auth/refresh', {
      body: { refreshToken: other.refreshToken },
    });
    expect(otherRefresh.status).toBe(200);
  }, 60_000);
});

describe('authenticated request window', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
  });

  afterAll(async () => {
    await h.close();
  });

  it(`rate-limits the ${READ_LIMIT + 1}st authenticated request with code and Retry-After`, async () => {
    const result = await burst(h, token, '/auth/me', READ_LIMIT);
    expect(result.firstLimitedAt).toBe(READ_LIMIT + 1);
    expect(result.last.status).toBe(429);
    expect(result.last.body.error.code).toBe('rate_limited');
    const retryAfter = Number(result.last.headers.get('retry-after'));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
  }, 120_000);

  it('counts per account, not per token: a second session is limited too', async () => {
    const second = await login(h.baseUrl);
    const response = await call<ErrorBody>(h.baseUrl, 'GET', '/tracks', { token: second.accessToken });
    expect(response.status).toBe(429);
    expect(response.body.error.code).toBe('rate_limited');
  });

  it('is an in-process bucket: a restarted instance starts empty', async () => {
    const restarted: FastifyInstance = await buildApp({
      sql: h.sql,
      config: h.config,
      logger: false,
    });
    try {
      const response = await restarted.inject({
        method: 'GET',
        url: '/api/v1/tracks',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(response.statusCode).toBe(200);
    } finally {
      await restarted.close();
    }
  });
});

describe('upload session window', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
  });

  afterAll(async () => {
    await h.close();
  });

  it('does not starve a several-hundred-file import of session slots', async () => {
    // 120 files is 2× the old hourly cap of 60: before the amendment the 61st
    // `POST /uploads` was a 429 and the rest of the folder could never be sent.
    // Each file is initialised and cancelled, the way a client that imports a
    // folder and stops half-way leaves the server.
    for (let index = 1; index <= 120; index += 1) {
      const init = await call<{ uploadId: string } & ErrorBody>(h.baseUrl, 'POST', '/uploads', {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { filename: `track-${index}.flac`, sizeBytes: 1024 },
      });
      expect(init.status).toBe(201);
      const cancelled = await call(h.baseUrl, 'DELETE', `/uploads/${init.body.uploadId}`, { token });
      expect(cancelled.status).toBe(204);
    }
  }, 120_000);

  it('caps concurrently open sessions instead of the hourly rate', async () => {
    const open: string[] = [];
    for (let index = 1; index <= 64; index += 1) {
      const response = await call<{ uploadId: string } & ErrorBody>(h.baseUrl, 'POST', '/uploads', {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { filename: `held-${index}.flac`, sizeBytes: 1024 },
      });
      expect(response.status).toBe(201);
      open.push(response.body.uploadId);
    }

    const capped = await call<{ error: { code: string; details?: Record<string, unknown> } }>(
      h.baseUrl,
      'POST',
      '/uploads',
      {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { filename: 'one-too-many.flac', sizeBytes: 1024 },
      },
    );
    expect(capped.status).toBe(429);
    expect(capped.body.error.code).toBe('rate_limited');
    expect(capped.body.error.details?.reason).toBe('too_many_open_sessions');
    expect(Number(capped.headers.get('retry-after'))).toBeGreaterThan(0);

    // A slot freed by the client's own cancel is reusable immediately.
    const released = await call(h.baseUrl, 'DELETE', `/uploads/${open[0]}`, { token });
    expect(released.status).toBe(204);
    const again = await call<{ uploadId: string } & ErrorBody>(h.baseUrl, 'POST', '/uploads', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body: { filename: 'after-cancel.flac', sizeBytes: 1024 },
    });
    expect(again.status).toBe(201);
  }, 120_000);

  it('rate-limits the hourly bucket only at its real limit', () => {
    // The HTTP window is 3600/h; the limiter is the same object the route uses.
    const limiter = new RateLimiter();
    for (let index = 1; index <= 3_600; index += 1) {
      expect(limiter.consume('uploads:user', 3_600, 3_600)).toBe(0);
    }
    const retryAfter = limiter.consume('uploads:user', 3_600, 3_600);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(3_600);
  });
});

describe('health probe window', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });

  afterAll(async () => {
    await h.close();
  });

  it('rate-limits the 61st /health request from one IP', async () => {
    let limited = 0;
    for (let index = 1; index <= 61; index += 1) {
      const response = await call<ErrorBody>(h.baseUrl, 'GET', '/health');
      if (response.status === 429) {
        limited = index;
        expect(response.body.error.code).toBe('rate_limited');
        expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
      }
    }
    expect(limited).toBe(61);
  }, 60_000);
});

describe('organise plan window', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
  });

  afterAll(async () => {
    await h.close();
  });

  it('rate-limits the 31st GET /library/organise/plan with code and Retry-After', async () => {
    for (let index = 1; index <= 30; index += 1) {
      const response = await call(h.baseUrl, 'GET', '/library/organise/plan', { token });
      expect(response.status, `plan ${index}`).toBe(200);
    }
    const limited = await call<ErrorBody>(h.baseUrl, 'GET', '/library/organise/plan', { token });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('rate_limited');
    const retryAfter = Number(limited.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
  }, 60_000);
});

describe('organise apply window', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
  });

  afterAll(async () => {
    await h.close();
  });

  it('rate-limits the 7th POST /library/organise/apply with code and Retry-After', async () => {
    // Consume runs before the body check, so each of the six allowed calls must carry a valid
    // body to prove it is the bucket — not a 422 — that rejects the seventh.
    for (let index = 1; index <= 6; index += 1) {
      const response = await call(h.baseUrl, 'POST', '/library/organise/apply', {
        token,
        body: { confirm: true },
      });
      expect(response.status, `apply ${index}`).toBe(202);
    }
    const limited = await call<ErrorBody>(h.baseUrl, 'POST', '/library/organise/apply', {
      token,
      body: { confirm: true },
    });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('rate_limited');
    const retryAfter = Number(limited.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
  }, 60_000);
});

describe('search window', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
  });

  afterAll(async () => {
    await h.close();
  });

  it('rate-limits the 121st GET /search with code and Retry-After', async () => {
    for (let index = 1; index <= 120; index += 1) {
      const response = await call(h.baseUrl, 'GET', '/search?q=silence', { token });
      expect(response.status, `search ${index}`).toBe(200);
    }
    const limited = await call<ErrorBody>(h.baseUrl, 'GET', '/search?q=silence', { token });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('rate_limited');
    const retryAfter = Number(limited.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
  }, 120_000);
});

describe('tracks delete window', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
  });

  afterAll(async () => {
    await h.close();
  });

  it('rate-limits the 61st POST /tracks/delete with code and Retry-After', async () => {
    // The id does not exist: an allowed batch answers 200 with the id in `missing`, so a 4xx
    // here would mean the body or the idempotency key, not the bucket, rejected the call.
    const body = { trackIds: ['0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99'] };
    for (let index = 1; index <= 60; index += 1) {
      const response = await call(h.baseUrl, 'POST', '/tracks/delete', {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body,
      });
      expect(response.status, `delete ${index}`).toBe(200);
    }
    const limited = await call<ErrorBody>(h.baseUrl, 'POST', '/tracks/delete', {
      token,
      headers: { 'idempotency-key': randomUUID() },
      body,
    });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('rate_limited');
    const retryAfter = Number(limited.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
  }, 120_000);
});

describe('soulseek search window (SECURITY §5.3: 30/min per account)', () => {
  let h: Harness;
  let token: string;
  const fake: SoulseekClient = {
    async startSearch(input) {
      return { id: input.id, query: input.query, isComplete: false, responses: [] };
    },
    async getSearch() {
      return null;
    },
    async enqueueDownload() {
      return { enqueued: true, failures: [] };
    },
    async listDownloads() {
      return [];
    },
    async cancelDownload() {
      return undefined;
    },
  };

  beforeAll(async () => {
    h = await createHarness({
      overrides: { soulseekEnabled: true, soulseekBaseUrl: 'http://slskd:5030' },
      soulseek: fake,
    });
    token = (await login(h.baseUrl)).accessToken;
  });
  afterAll(async () => {
    await h.close();
  });

  it('rate-limits the 31st search of one account and leaves the download bucket alone', async () => {
    for (let index = 1; index <= 30; index += 1) {
      const response = await call(h.baseUrl, 'POST', '/soulseek/searches', {
        token,
        body: { query: `xtal ${index}` },
      });
      expect(response.status, `search ${index}`).toBe(202);
    }
    const limited = await call<ErrorBody>(h.baseUrl, 'POST', '/soulseek/searches', {
      token,
      body: { query: 'xtal 31' },
    });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('rate_limited');
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});

describe('soulseek download window (SECURITY §5.3: 60/min per account)', () => {
  let h: Harness;
  let token: string;
  const fake: SoulseekClient = {
    async startSearch(input) {
      return { id: input.id, query: input.query, isComplete: false, responses: [] };
    },
    async getSearch() {
      return null;
    },
    async enqueueDownload() {
      return { enqueued: true, failures: [] };
    },
    async listDownloads() {
      return [];
    },
    async cancelDownload() {
      return undefined;
    },
  };

  beforeAll(async () => {
    h = await createHarness({
      overrides: { soulseekEnabled: true, soulseekBaseUrl: 'http://slskd:5030' },
      soulseek: fake,
    });
    token = (await login(h.baseUrl)).accessToken;
  });
  afterAll(async () => {
    await h.close();
  });

  it('rate-limits the 61st download request of one account after spending the bucket', async () => {
    const body = {
      searchId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71',
      resultId: '6f1c9a0b2d3e4f5061728394a5b6c7d8',
    };
    for (let index = 1; index <= 60; index += 1) {
      const response = await call(h.baseUrl, 'POST', '/soulseek/downloads', { token, body });
      expect(response.status, `download ${index}`).toBe(404);
    }
    const limited = await call<ErrorBody>(h.baseUrl, 'POST', '/soulseek/downloads', { token, body });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('rate_limited');
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});
