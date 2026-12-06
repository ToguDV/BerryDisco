/**
 * SEC-02, SEC-03, SEC-04, SEC-05 — refresh rotation, reuse detection, logout.
 *
 * The controls (SECURITY §5.2): rotation is one conditional UPDATE so exactly
 * one concurrent refresh wins; presenting a revoked-and-rotated token revokes
 * the whole family; logout revokes without `rotated_from` so a clean logout is
 * never mistaken for theft.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, createHarness, type Harness } from '../helpers.js';
import { familyOf, liveTokensInFamily } from './support.js';

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

interface ErrorBody {
  error: { code: string };
}

let h: Harness;

async function newSession(deviceName: string): Promise<Tokens> {
  const response = await call<Tokens>(h.baseUrl, 'POST', '/auth/login', {
    body: {
      email: h.config.ADMIN_EMAIL,
      password: h.config.ADMIN_PASSWORD,
      deviceId: randomUUID(),
      deviceName,
      platform: 'cli',
    },
  });
  if (response.status !== 200) throw new Error(`login failed: ${response.text}`);
  return response.body;
}

async function refresh(refreshToken: string) {
  return call<Tokens & ErrorBody>(h.baseUrl, 'POST', '/auth/refresh', { body: { refreshToken } });
}

beforeAll(async () => {
  h = await createHarness();
});

afterAll(async () => {
  await h.close();
});

describe('refresh rotation', () => {
  it('SEC-02 rotates the token and rejects the previous one with invalid_grant', async () => {
    const first = await newSession('SEC-02 laptop');
    const rotated = await refresh(first.refreshToken);
    expect(rotated.status).toBe(200);
    expect(rotated.body.refreshToken).not.toBe(first.refreshToken);

    // The new token is a working session: prove it before the replay below
    // poisons the family.
    const me = await call(h.baseUrl, 'GET', '/auth/me', { token: rotated.body.accessToken });
    expect(me.status).toBe(200);

    const replay = await refresh(first.refreshToken);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('invalid_grant');
  });

  it('SEC-02 answers every refresh failure with the same code and no detail', async () => {
    const unknown = await refresh('A'.repeat(43));
    expect(unknown.status).toBe(401);
    expect(unknown.body.error.code).toBe('invalid_grant');
    expect(unknown.text).not.toMatch(/expired|revoked|reuse|unknown/i);
    expect(unknown.headers.get('cache-control')).toBe('no-store');
  });

  it('SEC-03 lets exactly one of two concurrent refreshes win and revokes the family', async () => {
    const session = await newSession('SEC-03 laptop');
    const [a, b] = await Promise.all([refresh(session.refreshToken), refresh(session.refreshToken)]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 401]);
    const winner = a.status === 200 ? a : b;
    const loser = a.status === 200 ? b : a;
    expect(loser.body.error.code).toBe('invalid_grant');

    // The race is handled as reuse: the token the winner received is dead too.
    const afterRace = await refresh(winner.body.refreshToken);
    expect(afterRace.status).toBe(401);
    expect(afterRace.body.error.code).toBe('invalid_grant');
  });

  it('SEC-04 revokes every token in the family when a rotated token is presented', async () => {
    const session = await newSession('SEC-04 family');
    const first = await refresh(session.refreshToken);
    expect(first.status).toBe(200);
    const second = await refresh(first.body.refreshToken);
    expect(second.status).toBe(200);

    const theft = await refresh(session.refreshToken);
    expect(theft.status).toBe(401);
    expect(theft.body.error.code).toBe('invalid_grant');

    const familyTokens = [session.refreshToken, first.body.refreshToken, second.body.refreshToken];
    for (const token of familyTokens) {
      const replay = await refresh(token);
      expect(replay.status).toBe(401);
      expect(replay.body.error.code).toBe('invalid_grant');
    }
    expect(await liveTokensInFamily(h, await familyOf(h, session.refreshToken))).toBe(0);
  });

  it('SEC-04 revokes only the affected family; an independent session survives (§5.2 scope)', async () => {
    const victim = await newSession('SEC-04 victim');
    const other = await newSession('SEC-04 other device');
    const rotated = await refresh(victim.refreshToken);
    expect(rotated.status).toBe(200);

    const theft = await refresh(victim.refreshToken);
    expect(theft.status).toBe(401);

    // SECURITY §5.2 scopes reuse revocation to the family. TESTING §4's wording
    // ("a sibling device's token also fails") would revoke unrelated sessions,
    // i.e. a stolen-token detector that logs the owner out on every other
    // device; the contract in §5.2 and API §3.1 wins.
    const survivor = await refresh(other.refreshToken);
    expect(survivor.status).toBe(200);
  });

  it('SEC-04 burns the whole family even when the attacker replays the newest token', async () => {
    const session = await newSession('SEC-04 newest');
    const rotated = await refresh(session.refreshToken);
    expect(rotated.status).toBe(200);
    // Rotate again so `rotated` is itself revoked-and-rotated, then replay it.
    await refresh(rotated.body.refreshToken);
    const familyId = await familyOf(h, session.refreshToken);
    const replay = await refresh(rotated.body.refreshToken);
    expect(replay.status).toBe(401);
    expect(await liveTokensInFamily(h, familyId)).toBe(0);
  });
});

describe('logout', () => {
  it('SEC-05 revokes the presented refresh token and leaves other devices alone', async () => {
    const mine = await newSession('SEC-05 mine');
    const other = await newSession('SEC-05 other');

    const logout = await call(h.baseUrl, 'POST', '/auth/logout', {
      token: mine.accessToken,
      body: { refreshToken: mine.refreshToken },
    });
    expect(logout.status).toBe(204);
    expect(logout.text).toBe('');
    expect(logout.headers.get('cache-control')).toBe('no-store');

    const dead = await refresh(mine.refreshToken);
    expect(dead.status).toBe(401);
    expect(dead.body.error.code).toBe('invalid_grant');

    // A clean logout sets revoked_at without rotated_from, so it must not look
    // like theft: the other device keeps working.
    const alive = await refresh(other.refreshToken);
    expect(alive.status).toBe(200);
  });

  it('SEC-05 kills every session with allDevices', async () => {
    const first = await newSession('SEC-05 device a');
    const second = await newSession('SEC-05 device b');
    const logout = await call(h.baseUrl, 'POST', '/auth/logout', {
      token: second.accessToken,
      body: { allDevices: true },
    });
    expect(logout.status).toBe(204);

    for (const token of [first.refreshToken, second.refreshToken]) {
      const dead = await refresh(token);
      expect(dead.status).toBe(401);
      expect(dead.body.error.code).toBe('invalid_grant');
    }
    expect(await liveTokensInFamily(h, await familyOf(h, first.refreshToken))).toBe(0);
    expect(await liveTokensInFamily(h, await familyOf(h, second.refreshToken))).toBe(0);
  });

  it('SEC-05 rejects a logout with no target and requires an access token', async () => {
    const session = await newSession('SEC-05 targetless');
    const empty = await call<ErrorBody>(h.baseUrl, 'POST', '/auth/logout', {
      token: session.accessToken,
      body: {},
    });
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('invalid_request');

    const anonymous = await call<ErrorBody>(h.baseUrl, 'POST', '/auth/logout', {
      body: { allDevices: true },
    });
    expect(anonymous.status).toBe(401);
    expect(anonymous.body.error.code).toBe('unauthorized');

    // Still signed in: neither attempt revoked the session.
    const alive = await refresh(session.refreshToken);
    expect(alive.status).toBe(200);
  });
});
