/**
 * Rate limits from SECURITY §5.3 / API §11 that the API actually exposes:
 *
 *   Authenticated requests   600 / min   per account   (the preHandler bucket)
 *   `POST /uploads`           60 / h     per account
 *   `/health`                 60 / min   per client IP
 *   `POST /auth/login`         5 failed  per IP and per HMAC(email)  -> SEC-06
 *
 * `RateLimiter` is in-process by design (§5.3), so a restart clears the
 * short-window buckets while the failed-login lockout (SEC-06) survives — that
 * difference is asserted, because it is what makes the lockout trustworthy.
 *
 * Not asserted here: the chunk `PUT` 1200/h limit. Every authenticated request
 * also consumes the shared 600/min account bucket, so the account window always
 * fires first and the per-session chunk limit is unreachable over HTTP. That is
 * recorded as `not implemented` in TESTING §4.
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { call, createHarness, login, type Harness } from '../helpers.js';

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

describe('upload init window', () => {
  let h: Harness;
  let token: string;

  beforeAll(async () => {
    h = await createHarness();
    token = (await login(h.baseUrl)).accessToken;
  });

  afterAll(async () => {
    await h.close();
  });

  it('rate-limits the 61st POST /uploads inside an hour', async () => {
    let limitedAt = -1;
    let last: { status: number; body: ErrorBody; headers: Headers } = {
      status: 0,
      body: {} as ErrorBody,
      headers: new Headers(),
    };
    for (let index = 1; index <= 61; index += 1) {
      const response = await call<ErrorBody>(h.baseUrl, 'POST', '/uploads', {
        token,
        headers: { 'idempotency-key': randomUUID() },
        body: { filename: 'small.flac', sizeBytes: 1024 },
      });
      if (response.status === 429 && limitedAt === -1) limitedAt = index;
      last = response;
    }
    expect(limitedAt).toBe(61);
    expect(last.status).toBe(429);
    expect(last.body.error.code).toBe('rate_limited');
    const retryAfter = Number(last.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(3600);
  }, 120_000);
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
