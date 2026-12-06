/**
 * SEC-25, SEC-26 — where a credential may live, and what may never reach a log.
 *
 * The controls (SECURITY invariant 3, §7.2): the access token is read from
 * `Authorization: Bearer` and from nowhere else — no cookie, no query string —
 * and no password, access token, refresh token, `JWT_SECRET` or `Authorization`
 * value appears in a log line.
 *
 * The logger is the real pino instance used by `buildApp`, pointed at a capture
 * stream through the `loggerStream` seam added for this file (TESTING §3.2
 * `captureLogs()`), so this asserts on the bytes the process would have written.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, login, type Harness } from '../helpers.js';
import { captureLogs, mintAccessToken } from './support.js';

interface ErrorBody {
  error: { code: string };
}

const PASSWORD_CANARY = 'SEC-26-password-canary-0123456789';

let h: Harness;
let captured: ReturnType<typeof captureLogs>;
let accessToken: string;
let refreshToken: string;

beforeAll(async () => {
  captured = captureLogs();
  h = await createHarness({ logLevel: 'info', logStream: captured.stream });
  const tokens = await login(h.baseUrl);
  accessToken = tokens.accessToken;
  refreshToken = tokens.refreshToken;
});

afterAll(async () => {
  await h.close();
});

describe('SEC-25 token location', () => {
  it('SEC-25 ignores a token in the query string', async () => {
    for (const path of [
      `/auth/me?token=${accessToken}`,
      `/tracks?token=${accessToken}`,
      `/albums?access_token=${accessToken}`,
    ]) {
      const response = await call<ErrorBody>(h.baseUrl, 'GET', path);
      expect(response.status, path).toBe(401);
      expect(response.body.error.code).toBe('unauthorized');
    }
  });

  it('SEC-25 ignores a token in a cookie', async () => {
    for (const cookie of [
      `access_token=${accessToken}`,
      `accessToken=${accessToken}`,
      `Authorization=Bearer+${accessToken}`,
      `refresh_token=${refreshToken}`,
    ]) {
      const response = await call<ErrorBody>(h.baseUrl, 'GET', '/auth/me', {
        headers: { cookie },
      });
      expect(response.status, cookie.slice(0, 14)).toBe(401);
      expect(response.body.error.code).toBe('unauthorized');
    }
  });

  it('SEC-25 still accepts the same token as a bearer header', async () => {
    const response = await call(h.baseUrl, 'GET', '/auth/me', { token: accessToken });
    expect(response.status).toBe(200);
  });
});

describe('SEC-26 log redaction', () => {
  it('SEC-26 never writes a password, a token or an Authorization value to the log', async () => {
    // Only the lines this test produced: SEC-25 above deliberately sends tokens
    // in a URL, which is the separate case below.
    const offset = captured.text().length;
    const forged = await mintAccessToken(h, { aud: 'berrydisco-evil' });
    const expired = await mintAccessToken(h, { issuedSecondsAgo: 1000, expSecondsFromNow: -100 });

    await call(h.baseUrl, 'POST', '/auth/login', {
      body: { email: h.config.ADMIN_EMAIL, password: PASSWORD_CANARY, platform: 'cli' },
    });
    await h.sql`DELETE FROM login_failures`;
    await call(h.baseUrl, 'GET', '/auth/me');
    await call(h.baseUrl, 'GET', '/auth/me', { token: forged });
    await call(h.baseUrl, 'GET', '/auth/me', { token: expired });
    await call(h.baseUrl, 'POST', '/auth/refresh', {
      body: { refreshToken: 'SEC-26-refresh-canary-012345678901234567890' },
    });
    await call(h.baseUrl, 'POST', '/auth/logout', { body: { allDevices: true } });
    await call(h.baseUrl, 'GET', '/auth/me', {
      headers: { cookie: `access_token=${refreshToken}`, authorization: `Bearer ${forged}` },
    });
    await captured.flush();

    const logs = captured.text().slice(offset);
    // The capture has to contain something, or the assertions below are vacuous.
    expect(logs).toMatch(/incoming request|request completed/);

    expect(logs).not.toContain(PASSWORD_CANARY);
    expect(logs).not.toContain(accessToken);
    expect(logs).not.toContain(refreshToken);
    expect(logs).not.toContain(forged);
    expect(logs).not.toContain(expired);
    expect(logs).not.toContain('SEC-26-refresh-canary');
    expect(logs).not.toContain(h.config.JWT_SECRET);
    expect(logs).not.toMatch(/Bearer [A-Za-z0-9._-]{10,}/);
  });

  it('SEC-25/SEC-26 do not leak a query-string token into the log', async () => {
    const before = captured.text().length;
    await call(h.baseUrl, 'GET', `/tracks?token=${accessToken}&access_token=${accessToken}`);
    await captured.flush();
    const appended = captured.text().slice(before);
    expect(appended).not.toContain(accessToken);
  });

  it('SEC-25/SEC-26 strip the query string on unmatched and error paths too', async () => {
    // The redaction lives in the pino `req` serializer, so it covers the lines a
    // handler cannot: a route that never matched, a 401 thrown in `preHandler`
    // and a failed login. The path stays, so the line is still useful.
    const before = captured.text().length;
    await call(h.baseUrl, 'GET', `/no-such-route?token=${accessToken}`);
    await call(h.baseUrl, 'GET', `/tracks?token=${accessToken}`);
    await call(h.baseUrl, 'POST', `/auth/login?access_token=${accessToken}`, {
      body: { email: h.config.ADMIN_EMAIL, password: PASSWORD_CANARY, platform: 'cli' },
    });
    await h.sql`DELETE FROM login_failures`;
    await captured.flush();
    const appended = captured.text().slice(before);
    expect(appended).toContain('/no-such-route');
    expect(appended).toContain('/auth/login');
    expect(appended).not.toContain(accessToken);
    expect(appended).not.toMatch(/\?[A-Za-z0-9._-]*token=/i);
  });
});
