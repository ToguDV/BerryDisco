/**
 * SEC-06 — the failed-login lockout, and the half of SEC-27 that lives in the
 * response body (identical body, code and message for an unknown account and a
 * wrong password).
 *
 * The other half of SEC-27 — that an unknown account performs the same Argon2id
 * verification, rather than a response-time bound over 20 samples — is
 * `login-timing.test.ts`, which wraps `@node-rs/argon2` to assert the call.
 *
 * The control (SECURITY §5.3): five failed attempts per client IP **and** per
 * `HMAC(email)` inside the window, counted in Postgres so a restart does not
 * clear the lockout, escalating from 15 minutes to one hour, clearable with
 * `cli unblock`.
 *
 * The rows are seeded with SQL where the lockout, not the recording path, is the
 * subject: `POST /auth/login` also has an in-process 30/min IP bucket that would
 * otherwise trip first and make this file a test of the wrong limiter.
 */
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loginEmailHash } from '../../src/lib/auth.js';
import { call, createHarness, type Harness } from '../helpers.js';
import { captureLogs } from './support.js';

interface ErrorBody {
  error: { code: string; message: string };
}

const REPO_ROOT = resolve(new URL('../../../../', import.meta.url).pathname);
const PASSWORD = 'correct-horse-battery-staple';
const CANARY = 'log-canary-password-1234';

let h: Harness;
let captured: ReturnType<typeof captureLogs>;

async function failedLogin(email: string, password: string) {
  return call<ErrorBody>(h.baseUrl, 'POST', '/auth/login', {
    body: { email, password, platform: 'cli' },
  });
}

async function clearFailures(): Promise<void> {
  await h.sql`DELETE FROM login_failures`;
}

/** Writes `count` failure rows exactly as the server records them. */
async function seedFailures(email: string, count: number, ip = '127.0.0.1'): Promise<void> {
  const emailHash = loginEmailHash(email, h.config.JWT_SECRET);
  for (let row = 0; row < count; row += 1) {
    await h.sql`
      INSERT INTO login_failures (id, ip, email_hash, email, attempted_at)
      VALUES (
        ${`00000000-0000-4000-8000-${String(row).padStart(12, '0')}`},
        ${ip}, ${emailHash}, ${email.toLowerCase()}, now()
      )
    `;
  }
}

/** A second Fastify instance over the same database: what a restart looks like. */
async function restartedApp(): Promise<FastifyInstance> {
  return buildApp({ sql: h.sql, config: h.config, logger: false });
}

beforeAll(async () => {
  captured = captureLogs();
  h = await createHarness({ logLevel: 'info', logStream: captured.stream });
  await clearFailures();
});

afterAll(async () => {
  await h.close();
});

describe('login lockout (SEC-06)', () => {
  it('SEC-06 answers the sixth failed attempt with 429 rate_limited and Retry-After', async () => {
    await clearFailures();
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const response = await failedLogin(h.config.ADMIN_EMAIL, 'wrong-password-attempt');
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('invalid_credentials');
    }
    const blocked = await failedLogin(h.config.ADMIN_EMAIL, 'wrong-password-attempt');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('rate_limited');
    const retryAfter = Number(blocked.headers.get('retry-after'));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(900);
    await clearFailures();
  });

  it('SEC-06 locks the account even when the password becomes correct', async () => {
    await clearFailures();
    await seedFailures(h.config.ADMIN_EMAIL, 5);
    const correct = await failedLogin(h.config.ADMIN_EMAIL, PASSWORD);
    expect(correct.status).toBe(429);
    expect(correct.body.error.code).toBe('rate_limited');
    await clearFailures();
  });

  it('SEC-06 keeps the lockout across a restart (counters live in Postgres)', async () => {
    await clearFailures();
    await seedFailures(h.config.ADMIN_EMAIL, 5);

    const restarted = await restartedApp();
    try {
      const response = await restarted.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: h.config.ADMIN_EMAIL, password: PASSWORD, platform: 'cli' },
        remoteAddress: '203.0.113.7',
      });
      expect(response.statusCode).toBe(429);
      expect(response.json<ErrorBody>().error.code).toBe('rate_limited');
      expect(response.headers['retry-after']).toBeTruthy();
    } finally {
      await restarted.close();
    }
    await clearFailures();
  });

  it('SEC-06 counts per client IP as well as per account', async () => {
    await clearFailures();
    await seedFailures('someone-else@example.com', 5);

    // Same address, a third email: the IP dimension blocks it.
    const otherEmail = await failedLogin('third-party@example.com', 'nope');
    expect(otherEmail.status).toBe(429);
    expect(otherEmail.body.error.code).toBe('rate_limited');

    // A different address is free to try the same email: the row is per IP and
    // per HMAC(email), not one global counter.
    const restarted = await restartedApp();
    try {
      const elsewhere = await restarted.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'third-party@example.com', password: 'nope', platform: 'cli' },
        remoteAddress: '198.51.100.9',
      });
      expect(elsewhere.statusCode).toBe(401);
    } finally {
      await restarted.close();
    }
    await clearFailures();
  });

  it('SEC-06 escalates to one hour after a second cluster of failures', async () => {
    await clearFailures();
    await seedFailures(h.config.ADMIN_EMAIL, 10);
    const blocked = await failedLogin(h.config.ADMIN_EMAIL, PASSWORD);
    expect(blocked.status).toBe(429);
    const retryAfter = Number(blocked.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThan(900);
    expect(retryAfter).toBeLessThanOrEqual(3600);
    await clearFailures();
  });

  it('SEC-06 is cleared by `cli unblock --email`', async () => {
    await clearFailures();
    await seedFailures(h.config.ADMIN_EMAIL, 5);
    expect((await failedLogin(h.config.ADMIN_EMAIL, PASSWORD)).status).toBe(429);

    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
      (resolvePromise) => {
        const child = spawn(
          process.execPath,
          ['--import', 'tsx', 'apps/api/src/cli.ts', 'unblock', '--email', h.config.ADMIN_EMAIL],
          {
            cwd: REPO_ROOT,
            env: {
              ...process.env,
              NODE_ENV: 'test',
              LOG_LEVEL: 'silent',
              DATABASE_URL: h.config.DATABASE_URL,
              JWT_SECRET: h.config.JWT_SECRET,
              ADMIN_EMAIL: h.config.ADMIN_EMAIL,
              ADMIN_PASSWORD: h.config.ADMIN_PASSWORD,
              DATA_DIR: h.config.dataDir,
              BERRYDISCO_CLI_DISABLED: 'false',
            },
          },
        );
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk: Buffer) => {
          stdout += chunk.toString();
        });
        child.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString();
        });
        child.on('close', (code) => resolvePromise({ code, stdout, stderr }));
      },
    );

    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/^Cleared \d+ failed-login record\(s\)/);

    const allowed = await failedLogin(h.config.ADMIN_EMAIL, PASSWORD);
    expect(allowed.status).toBe(200);
    await clearFailures();
  });
});

describe('login failure shape (SEC-27, assertion half)', () => {
  it('SEC-27 returns an identical body and code for an unknown account and a wrong password', async () => {
    await clearFailures();
    const unknown = await failedLogin('nobody@example.com', CANARY);
    await clearFailures();
    const wrong = await failedLogin(h.config.ADMIN_EMAIL, CANARY);
    await clearFailures();

    expect(unknown.status).toBe(wrong.status);
    expect(unknown.body.error.code).toBe(wrong.body.error.code);
    expect(unknown.body.error.message).toBe(wrong.body.error.message);
    const strip = (text: string) => text.replace(/"requestId":"[^"]+"/, '"requestId":"<id>"');
    expect(strip(unknown.text)).toBe(strip(wrong.text));
  });

  it('SEC-06/SEC-27 never write the password, a token or a bearer value to the log', async () => {
    await clearFailures();
    await failedLogin(h.config.ADMIN_EMAIL, CANARY);
    await captured.flush();
    const logs = captured.text();
    expect(logs).not.toContain(CANARY);
    expect(logs.toLowerCase()).not.toContain('bearer ');
    expect(logs).not.toContain(h.config.JWT_SECRET);
    await clearFailures();
  });
});
