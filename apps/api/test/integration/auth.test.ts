import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, login, type Harness } from '../helpers.js';

describe('auth', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
    await h.sql`DELETE FROM login_failures`;
  });
  afterAll(async () => {
    await h.close();
  });

  it('rejects unknown credentials without enumeration', async () => {
    const response = await call(h.baseUrl, 'POST', '/auth/login', {
      body: { email: 'owner@example.com', password: 'wrong-password-123' },
    });
    expect(response.status).toBe(401);
    expect((response.body as { error: { code: string } }).error.code).toBe('invalid_credentials');
    await h.sql`DELETE FROM login_failures`;
  });

  it('returns the single account and tokens', async () => {
    const tokens = await login(h.baseUrl);
    expect(tokens.accessToken).toBeTruthy();
    const me = await call<{ email: string }>(h.baseUrl, 'GET', '/auth/me', {
      token: tokens.accessToken,
    });
    expect(me.status).toBe(200);
    expect(me.body.email).toBe('owner@example.com');

    const anonymous = await call(h.baseUrl, 'GET', '/auth/me');
    expect(anonymous.status).toBe(401);
  });

  it('rotates refresh tokens and detects reuse by revoking the family', async () => {
    const first = await login(h.baseUrl);
    const rotated = await call<{ refreshToken: string }>(h.baseUrl, 'POST', '/auth/refresh', {
      body: { refreshToken: first.refreshToken },
    });
    expect(rotated.status).toBe(200);

    const reuse = await call<{ error: { code: string } }>(h.baseUrl, 'POST', '/auth/refresh', {
      body: { refreshToken: first.refreshToken },
    });
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('invalid_grant');

    const family = await call<{ error: { code: string } }>(h.baseUrl, 'POST', '/auth/refresh', {
      body: { refreshToken: rotated.body.refreshToken },
    });
    expect(family.status).toBe(401);
    expect(family.body.error.code).toBe('invalid_grant');
  });

  it('logout all revokes refresh tokens', async () => {
    const tokens = await login(h.baseUrl);
    const logout = await call(h.baseUrl, 'POST', '/auth/logout', {
      token: tokens.accessToken,
      body: { allDevices: true },
    });
    expect(logout.status).toBe(204);
    const refresh = await call<{ error: { code: string } }>(h.baseUrl, 'POST', '/auth/refresh', {
      body: { refreshToken: tokens.refreshToken },
    });
    expect(refresh.status).toBe(401);
    expect(refresh.body.error.code).toBe('invalid_grant');
  });

  it('rate limits repeated failed logins', async () => {
    await h.sql`DELETE FROM login_failures`;
    let last = 0;
    for (let i = 0; i < 6; i += 1) {
      const response = await call(h.baseUrl, 'POST', '/auth/login', {
        body: { email: 'nobody@example.com', password: 'wrong-password-123' },
      });
      last = response.status;
    }
    expect(last).toBe(429);
    await h.sql`DELETE FROM login_failures`;
  });
});
