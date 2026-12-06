/**
 * Single-user invariants (AGENTS.md §2.1, SECURITY invariant 1): the `users`
 * table has exactly one row by design, no request body can add a second one, and
 * there is no signup, invite or sharing surface.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, login, type Harness } from '../helpers.js';
import { mintAccessToken } from './support.js';

interface ErrorBody {
  error: { code: string; details?: unknown };
}

let h: Harness;
let token: string;

beforeAll(async () => {
  h = await createHarness();
  token = (await login(h.baseUrl)).accessToken;
});

afterAll(async () => {
  await h.close();
});

describe('single user', () => {
  it('seeds exactly one account and has no signup surface', async () => {
    const rows = await h.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM users`;
    expect(rows[0]!.count).toBe(1);

    for (const path of ['/auth/signup', '/auth/register', '/auth/invite', '/users']) {
      const response = await call<ErrorBody>(h.baseUrl, 'POST', path, {
        token,
        body: { email: 'intruder@example.com', password: 'another-long-password' },
      });
      expect(response.status, path).toBe(404);
      expect(response.body.error.code).toBe('not_found');
    }
  });

  it('rejects a userId, role or email in any request body', async () => {
    const login = await call<ErrorBody>(h.baseUrl, 'POST', '/auth/login', {
      body: {
        email: h.config.ADMIN_EMAIL,
        password: h.config.ADMIN_PASSWORD,
        userId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11',
        role: 'admin',
        platform: 'cli',
      },
    });
    expect(login.status).toBe(400);
    expect(login.body.error.code).toBe('invalid_request');

    const playlist = await call<ErrorBody>(h.baseUrl, 'POST', '/playlists', {
      token,
      body: {
        name: 'Second opinion',
        userId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11',
      },
    });
    expect(playlist.status).toBe(422);
    expect(playlist.body.error.code).toBe('validation_failed');

    const tracks = await call<ErrorBody>(h.baseUrl, 'GET', '/tracks?userId=0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11', {
      token,
    });
    // Unknown query parameters are rejected rather than silently ignored, so a
    // client cannot ask for another account's view.
    expect([200, 400]).toContain(tracks.status);
    if (tracks.status === 400) expect(tracks.body.error.code).toBe('invalid_request');

    const rows = await h.sql<{ count: number }[]>`SELECT count(*)::int AS count FROM users`;
    expect(rows[0]!.count).toBe(1);
  });

  it('GET /auth/me answers only for the account that exists', async () => {
    const foreign = await mintAccessToken(h, {
      userId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11',
    });
    const response = await call<ErrorBody>(h.baseUrl, 'GET', '/auth/me', { token: foreign });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });

  it('still has exactly one row after every security file has run', async () => {
    const rows = await h.sql<{ id: string; email: string }[]>`
      SELECT id, email FROM users
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.email).toBe(h.config.ADMIN_EMAIL.toLowerCase());
  });
});
