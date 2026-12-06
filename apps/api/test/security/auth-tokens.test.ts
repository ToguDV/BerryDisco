/**
 * SEC-01, SEC-16, SEC-17, SEC-18 — access-token verification.
 *
 * The control (SECURITY §5.2): HS256 pinned, `aud` pinned to
 * `berrydisco-client`, signature checked before any claim is trusted, expiry
 * enforced with a 60 s tolerance.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, login, type Harness } from '../helpers.js';
import { mintAccessToken, replacePayload, unsignedToken } from './support.js';

interface ErrorBody {
  error: { code: string; message: string; requestId: string; details?: unknown };
}

let h: Harness;

beforeAll(async () => {
  h = await createHarness();
  // One live session so a forged token carries a real `sid` (the claim the
  // server is supposed to honour) instead of an obviously foreign one.
  await login(h.baseUrl);
});

afterAll(async () => {
  await h.close();
});

describe('access token verification', () => {
  it('SEC-01 accepts a token minted from the live session (the control case)', async () => {
    const response = await call<{ email: string }>(h.baseUrl, 'GET', '/auth/me', {
      token: await mintAccessToken(h),
    });
    expect(response.status).toBe(200);
    expect(response.body.email).toBe(h.config.ADMIN_EMAIL);
  });

  it('SEC-01 rejects a token 961 s after issue (the verifier clock has moved past exp)', async () => {
    // `vi.setSystemTime` cannot move jose: the library captures its clock at
    // import time. The equivalent, and what the control actually asserts, is a
    // token that was issued 961 s ago with a 900 s lifetime, so its exp sits 61 s
    // in the past — one second beyond the documented 60 s tolerance.
    const token = await mintAccessToken(h, {
      issuedSecondsAgo: 961,
      expSecondsFromNow: -61,
    });
    const response = await call<ErrorBody>(h.baseUrl, 'GET', '/auth/me', { token });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('token_expired');
  });

  it('SEC-01 accepts a token 900 s old that is still inside the lifetime (tolerance is not a bug)', async () => {
    const token = await mintAccessToken(h, {
      issuedSecondsAgo: 900,
      expSecondsFromNow: 0,
    });
    const response = await call(h.baseUrl, 'GET', '/auth/me', { token });
    expect(response.status).toBe(200);
  });

  it('SEC-01 rejects a token whose exp is already in the past with token_expired', async () => {
    const token = await mintAccessToken(h, {
      issuedSecondsAgo: 260,
      expSecondsFromNow: -200,
    });
    const response = await call<ErrorBody>(h.baseUrl, 'GET', '/auth/me', { token });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('token_expired');
  });

  it('SEC-16 rejects a mutated payload with unauthorized', async () => {
    const token = await mintAccessToken(h);
    const tampered = replacePayload(token, (payload) => {
      payload.sid = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11';
      payload.sub = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a12';
    });
    const response = await call<ErrorBody>(h.baseUrl, 'GET', '/auth/me', { token: tampered });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });

  it('SEC-16 checks the signature before any claim, so an expired forged token is unauthorized', async () => {
    const expired = await mintAccessToken(h, { issuedSecondsAgo: 1200, expSecondsFromNow: -300 });
    const forged = replacePayload(expired, (payload) => {
      payload.exp = Math.floor(Date.now() / 1000) + 3600;
    });
    const response = await call<ErrorBody>(h.baseUrl, 'GET', '/auth/me', { token: forged });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });

  it('SEC-17 rejects alg: none', async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = unsignedToken({
      sub: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11',
      sid: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a12',
      jti: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a13',
      iat: now,
      exp: now + 900,
      aud: 'berrydisco-client',
    });
    const response = await call<ErrorBody>(h.baseUrl, 'GET', '/auth/me', { token });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });

  it('SEC-17 rejects HS256 signed with a different secret', async () => {
    const token = await mintAccessToken(h, {
      secret: 'not-the-server-secret-0123456789-abcdefghij',
    });
    const response = await call<ErrorBody>(h.baseUrl, 'GET', '/auth/me', { token });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });

  it('SEC-17 rejects HS512 with the correct secret (no algorithm fallback)', async () => {
    const token = await mintAccessToken(h, { alg: 'HS512' });
    const response = await call<ErrorBody>(h.baseUrl, 'GET', '/auth/me', { token });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });

  it('SEC-18 rejects a correctly signed token with no aud claim', async () => {
    const token = await mintAccessToken(h, { aud: null });
    const response = await call<ErrorBody>(h.baseUrl, 'GET', '/auth/me', { token });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });

  it('SEC-18 rejects a correctly signed token for another audience', async () => {
    const token = await mintAccessToken(h, { aud: 'berrydisco-evil' });
    const response = await call<ErrorBody>(h.baseUrl, 'GET', '/auth/me', { token });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });

  it('SEC-18 leaks no stack, path or token value in the error envelope', async () => {
    const token = await mintAccessToken(h, { aud: 'berrydisco-evil' });
    const response = await call<ErrorBody>(h.baseUrl, 'GET', '/auth/me', { token });
    expect(response.text).not.toContain(token);
    expect(response.text).not.toContain(h.config.JWT_SECRET);
    expect(response.text.toLowerCase()).not.toContain('stack');
    expect(response.body.error.requestId).toBeTruthy();
  });
});
