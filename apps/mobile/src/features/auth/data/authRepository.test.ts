import { ApiClient } from '@/api/client';
import { ServerOriginStore } from '@/core/config/serverStore';
import { failureMessage, failureOf, type ApiFailure } from '@/core/errors/apiFailure';
import { TokenGate } from '@/core/http/tokenGate';
import { InMemorySecretStore } from '@/core/storage/secretStore';
import { sessionKeys } from '@/core/storage/sessionKeys';

import { AuthRepository } from './authRepository';

/**
 * The auth repository against a fake wire.
 *
 * Ported from the Flutter `auth_state_machine_test.dart` and `token_refresh_test.dart`, at the
 * repository level: the three properties that make the session safe are all here — the origin is
 * persisted only after a health check, the refresh token is single-flight, and the access token
 * never touches the keystore (ADR-0004).
 */

type Call = {
  method: string;
  url: string;
  path: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | undefined;
};

type Reply = { status?: number; body?: unknown };

const ORIGIN = 'https://pi5.lan';
const USER = {
  id: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a01',
  email: 'owner@example.com',
  displayName: 'Owner',
};

function tokensReply(overrides: { accessToken?: string; refreshToken?: string } = {}): Reply {
  return {
    status: 200,
    body: {
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      expiresIn: 900,
      user: USER,
      ...overrides,
    },
  };
}

function errorReply(code: string, status = 401): Reply {
  return { status, body: { error: { code, message: 'server prose', requestId: 'req_1', details: {} } } };
}

/** A `fetch` that records the call and answers from the current handler. */
function harness(seed: { origin?: string; refreshToken?: string } = {}) {
  const store = new InMemorySecretStore();
  if (seed.origin) store.values.set(sessionKeys.serverOrigin, seed.origin);
  if (seed.refreshToken) store.values.set(sessionKeys.refreshToken, seed.refreshToken);

  const serverStore = new ServerOriginStore(store);
  if (seed.origin) serverStore.setInMemory(seed.origin);
  const tokens = new TokenGate();
  const calls: Call[] = [];
  let handler: (call: Call) => Reply = () => ({ status: 404, body: {} });

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = Object.fromEntries(
      Object.entries((init?.headers ?? {}) as Record<string, string>).map(([key, value]) => [
        key.toLowerCase(),
        value,
      ]),
    );
    const call: Call = {
      method: init?.method ?? 'GET',
      url: String(input),
      path: new URL(String(input)).pathname,
      headers,
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined,
    };
    calls.push(call);
    const reply = handler(call);
    const status = reply.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(reply.body ?? null), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  const api = new ApiClient({ origin: () => serverStore.get(), tokens, fetchImpl });
  const repository = new AuthRepository({ api, tokens, store, serverStore });

  return {
    store,
    serverStore,
    tokens,
    api,
    repository,
    calls,
    serve(next: (call: Call) => Reply) {
      handler = next;
    },
  };
}

const pathsOf = (calls: Call[]): string[] => calls.map((call) => call.path);

describe('AuthRepository.probe', () => {
  it('stores the origin only after GET /health answers {status: ok}', async () => {
    const wire = harness();
    wire.serve((call) =>
      call.path === '/api/v1/health' ? { status: 200, body: { status: 'ok', version: '0.1.0' } } : { status: 404 },
    );

    await wire.repository.probe(`${ORIGIN}/`);

    expect(pathsOf(wire.calls)).toEqual(['/api/v1/health']);
    expect(wire.repository.currentOrigin()).toBe(ORIGIN);
    expect(wire.store.values.get(sessionKeys.serverOrigin)).toBe(ORIGIN);
  });

  it('keeps the previous origin and persists nothing when the check fails', async () => {
    const wire = harness({ origin: 'https://good.example' });
    wire.serve(() => errorReply('internal_error', 500));

    await expect(wire.repository.probe('https://typo.example')).rejects.toMatchObject({
      kind: 'server',
      status: 500,
    });

    expect(wire.repository.currentOrigin()).toBe('https://good.example');
    expect(wire.store.values.get(sessionKeys.serverOrigin)).toBe('https://good.example');

    const firstRun = harness();
    firstRun.serve(() => ({ status: 503, body: { error: { code: 'service_unavailable' } } }));
    await expect(firstRun.repository.probe('http://10.0.0.9:9')).rejects.toMatchObject({ kind: 'server' });
    expect(firstRun.repository.currentOrigin()).toBeNull();
    expect(firstRun.store.values.has(sessionKeys.serverOrigin)).toBe(false);
  });

  it('never reaches the network for a malformed address', async () => {
    const wire = harness();
    wire.serve(() => {
      throw new Error('the network must not be used');
    });

    await expect(wire.repository.probe('music.example.tld')).rejects.toEqual({
      kind: 'input',
      message: 'That address is not a server URL.',
    } satisfies ApiFailure);
    expect(wire.calls).toHaveLength(0);
    expect(wire.store.values.size).toBe(0);
  });
});

describe('AuthRepository.login', () => {
  it('posts the contract body and splits the two tokens across keystore and gate', async () => {
    const wire = harness({ origin: ORIGIN });
    wire.serve((call) => (call.path === '/api/v1/auth/login' ? tokensReply() : { status: 404 }));

    const session = await wire.repository.login('owner@example.com', 'correct-horse');

    const login = wire.calls[0];
    expect(login).toMatchObject({ method: 'POST', path: '/api/v1/auth/login' });
    // Exactly the five fields the contract names; no user id (single user, ADR-0004).
    expect(Object.keys(login?.body ?? {}).sort()).toEqual([
      'deviceId',
      'deviceName',
      'email',
      'password',
      'platform',
    ]);
    expect(login?.body).toMatchObject({
      email: 'owner@example.com',
      password: 'correct-horse',
      deviceName: 'Android',
      platform: 'android',
    });
    // The device id is generated once, persisted, and reused.
    expect(login?.body?.deviceId).toBe(wire.store.values.get(sessionKeys.deviceId));
    expect(login?.headers.authorization).toBeUndefined();

    expect(session.account).toEqual(USER);
    expect(wire.store.values.get(sessionKeys.refreshToken)).toBe('refresh-1');
    expect(wire.tokens.accessToken).toBe('access-1');
    expect([...wire.store.values.values()]).not.toContain('access-1');
  });
});

describe('AuthRepository.refresh', () => {
  it('answers ten concurrent 401 token_expired with one refresh, and every caller succeeds', async () => {
    let refreshes = 0;
    const wire = harness({ origin: ORIGIN });
    wire.serve((call) => {
      if (call.path === '/api/v1/auth/login') return tokensReply();
      if (call.path === '/api/v1/auth/refresh') {
        refreshes += 1;
        return tokensReply({ accessToken: 'access-9', refreshToken: 'refresh-9' });
      }
      if (call.path === '/api/v1/tracks') {
        return call.headers.authorization === 'Bearer access-9'
          ? { status: 200, body: { items: [{ id: 't1' }], nextCursor: null } }
          : errorReply('token_expired');
      }
      return { status: 404 };
    });

    await wire.repository.login('owner@example.com', 'correct-horse');

    const pages = await Promise.all(
      Array.from({ length: 10 }, () => wire.api.request<{ items: unknown[] }>('/tracks')),
    );

    expect(pages).toHaveLength(10);
    expect(pages.every((page) => page.items.length === 1)).toBe(true);
    expect(refreshes).toBe(1);
    expect(wire.store.values.get(sessionKeys.refreshToken)).toBe('refresh-9');
    expect(wire.tokens.accessToken).toBe('access-9');
  });

  it('does not refresh when the 401 is not token_expired', async () => {
    let refreshes = 0;
    const wire = harness({ origin: ORIGIN });
    wire.serve((call) => {
      if (call.path === '/api/v1/auth/login') return tokensReply();
      if (call.path === '/api/v1/auth/refresh') {
        refreshes += 1;
        return errorReply('invalid_grant');
      }
      return errorReply('unauthorized');
    });

    await wire.repository.login('owner@example.com', 'correct-horse');

    await expect(wire.api.request('/tracks')).rejects.toMatchObject({
      kind: 'server',
      status: 401,
      code: 'unauthorized',
    });
    expect(refreshes).toBe(0);
    expect(pathsOf(wire.calls).filter((path) => path === '/api/v1/tracks')).toHaveLength(1);
  });

  it('ends the session when the refresh itself fails, once, without retrying', async () => {
    const wire = harness({ origin: ORIGIN });
    const signedOut = jest.fn();
    wire.repository.onSignedOut(signedOut);
    wire.serve((call) => {
      if (call.path === '/api/v1/auth/login') return tokensReply();
      if (call.path === '/api/v1/auth/refresh') return errorReply('invalid_grant');
      return errorReply('token_expired');
    });

    await wire.repository.login('owner@example.com', 'correct-horse');
    expect(wire.tokens.accessToken).toBe('access-1');

    await expect(wire.api.request('/tracks')).rejects.toMatchObject({ code: 'token_expired' });

    expect(signedOut).toHaveBeenCalledTimes(1);
    expect(wire.store.values.has(sessionKeys.refreshToken)).toBe(false);
    expect(wire.tokens.accessToken).toBeNull();
    expect(pathsOf(wire.calls).filter((path) => path === '/api/v1/tracks')).toHaveLength(1);
  });

  it('keeps the keystore token and does not sign out when the refresh is unreachable', async () => {
    const wire = harness({ origin: ORIGIN });
    const signedOut = jest.fn();
    wire.repository.onSignedOut(signedOut);
    wire.serve((call) => {
      if (call.path === '/api/v1/auth/login') return tokensReply();
      if (call.path === '/api/v1/auth/refresh') throw new Error('getaddrinfo ENOTFOUND pi5.lan');
      return errorReply('token_expired');
    });

    await wire.repository.login('owner@example.com', 'correct-horse');

    await expect(wire.api.request('/tracks')).rejects.toMatchObject({ code: 'token_expired' });

    // The request still fails (there is no access token), but the session is not over: a DNS
    // error says nothing about whether the server still accepts the refresh token.
    expect(signedOut).not.toHaveBeenCalled();
    expect(wire.store.values.get(sessionKeys.refreshToken)).toBe('refresh-1');
    expect(wire.tokens.accessToken).toBeNull();
    expect(pathsOf(wire.calls).filter((path) => path === '/api/v1/tracks')).toHaveLength(1);
  });

  it('never treats a rejected login as an expired access token', async () => {
    let refreshes = 0;
    const wire = harness({ origin: ORIGIN });
    wire.serve((call) => {
      if (call.path === '/api/v1/auth/refresh') {
        refreshes += 1;
        return errorReply('invalid_grant');
      }
      return errorReply('invalid_credentials');
    });

    await expect(wire.repository.login('owner@example.com', 'wrong')).rejects.toMatchObject({
      kind: 'server',
      status: 401,
      code: 'invalid_credentials',
    });

    expect(refreshes).toBe(0);
    expect(pathsOf(wire.calls).filter((path) => path === '/api/v1/auth/login')).toHaveLength(1);
  });
});

describe('AuthRepository.restore', () => {
  it('answers null and makes no request when no refresh token is stored', async () => {
    const wire = harness({ origin: ORIGIN });

    await expect(wire.repository.restore()).resolves.toBeNull();
    expect(wire.calls).toHaveLength(0);
  });

  it('rotates the stored token, then reads the account from GET /auth/me', async () => {
    const wire = harness({ origin: ORIGIN, refreshToken: 'refresh-1' });
    wire.serve((call) => {
      if (call.path === '/api/v1/auth/refresh') {
        return tokensReply({ accessToken: 'access-2', refreshToken: 'refresh-2' });
      }
      if (call.path === '/api/v1/auth/me') return { status: 200, body: USER };
      return { status: 404 };
    });

    const session = await wire.repository.restore();

    expect(pathsOf(wire.calls)).toEqual(['/api/v1/auth/refresh', '/api/v1/auth/me']);
    expect(session?.account.displayName).toBe('Owner');
    // Rotation, never reuse: the spent token is replaced in the keystore.
    expect(wire.store.values.get(sessionKeys.refreshToken)).toBe('refresh-2');
    expect(wire.tokens.accessToken).toBe('access-2');
    expect([...wire.store.values.values()]).not.toContain('access-2');
  });

  it('throws invalid_grant and wipes the token when the server revokes it', async () => {
    const wire = harness({ origin: ORIGIN, refreshToken: 'refresh-1' });
    const signedOut = jest.fn();
    wire.repository.onSignedOut(signedOut);
    wire.serve(() => errorReply('invalid_grant'));

    await expect(wire.repository.restore()).rejects.toMatchObject({
      kind: 'server',
      status: 401,
      code: 'invalid_grant',
    });

    expect(wire.store.values.has(sessionKeys.refreshToken)).toBe(false);
    expect(wire.tokens.accessToken).toBeNull();
    expect(signedOut).toHaveBeenCalledTimes(1);
    // The origin is kept: the token is the thing that ended, not the server.
    expect(wire.store.values.get(sessionKeys.serverOrigin)).toBe(ORIGIN);
  });

  it('keeps the refresh token and surfaces a network failure when the server is unreachable', async () => {
    const wire = harness({ origin: ORIGIN, refreshToken: 'refresh-1' });
    const signedOut = jest.fn();
    wire.repository.onSignedOut(signedOut);
    wire.serve(() => {
      throw new Error('getaddrinfo ENOTFOUND pi5.lan');
    });

    const thrown: unknown = await wire.repository.restore().then(
      () => null,
      (error: unknown) => error,
    );

    // The recorded failure, not a fabricated `invalid_grant`: `authStore.boot()` renders this
    // instead of mapping it to null and dumping the user on Login with no explanation.
    expect(failureOf(thrown)).toMatchObject({ kind: 'network' });
    expect(failureMessage(failureOf(thrown))).toBe('Server unreachable. Retry.');

    expect(wire.store.values.get(sessionKeys.refreshToken)).toBe('refresh-1');
    expect(wire.tokens.accessToken).toBeNull();
    expect(signedOut).not.toHaveBeenCalled();
  });

  it('uses the kept token once the network answers, without a second sign-in', async () => {
    const wire = harness({ origin: ORIGIN, refreshToken: 'refresh-1' });
    let offline = true;
    wire.serve((call) => {
      if (offline) throw new Error('timed out');
      if (call.path === '/api/v1/auth/refresh') {
        return tokensReply({ accessToken: 'access-2', refreshToken: 'refresh-2' });
      }
      if (call.path === '/api/v1/auth/me') return { status: 200, body: USER };
      return { status: 404 };
    });

    await expect(wire.repository.restore()).rejects.toMatchObject({ kind: 'network' });

    offline = false;
    const session = await wire.repository.restore();

    expect(session?.account).toEqual(USER);
    expect(wire.store.values.get(sessionKeys.refreshToken)).toBe('refresh-2');
    // The retry presented the token the failure kept; it was never re-minted by a login.
    const rotations = wire.calls.filter((call) => call.path === '/api/v1/auth/refresh');
    expect(rotations).toHaveLength(2);
    expect(rotations[1]?.body).toEqual({ refreshToken: 'refresh-1' });
  });

  it('keeps the refresh token when the refresh answers a 5xx', async () => {
    const wire = harness({ origin: ORIGIN, refreshToken: 'refresh-1' });
    const signedOut = jest.fn();
    wire.repository.onSignedOut(signedOut);
    wire.serve(() => errorReply('service_unavailable', 503));

    await expect(wire.repository.restore()).rejects.toMatchObject({
      kind: 'server',
      status: 503,
      code: 'service_unavailable',
    });

    expect(wire.store.values.get(sessionKeys.refreshToken)).toBe('refresh-1');
    expect(wire.tokens.accessToken).toBeNull();
    expect(signedOut).not.toHaveBeenCalled();
  });
});

describe('AuthRepository.logout', () => {
  it('signs out every device with {allDevices: true} and clears the local session', async () => {
    const wire = harness({ origin: ORIGIN });
    wire.serve((call) => {
      if (call.path === '/api/v1/auth/login') return tokensReply();
      if (call.path === '/api/v1/auth/logout') return { status: 204 };
      return { status: 404 };
    });

    await wire.repository.login('owner@example.com', 'correct-horse');
    await wire.repository.logout(true);

    const logout = wire.calls.find((call) => call.path === '/api/v1/auth/logout');
    expect(logout).toMatchObject({ method: 'POST', body: { allDevices: true } });
    expect(Object.keys(logout?.body ?? {})).toEqual(['allDevices']);
    expect(wire.store.values.has(sessionKeys.refreshToken)).toBe(false);
    expect(wire.tokens.accessToken).toBeNull();
    expect(wire.repository.currentOrigin()).toBe(ORIGIN);
  });

  it('sends the refresh token when only this device is signed out', async () => {
    const wire = harness({ origin: ORIGIN });
    wire.serve((call) => {
      if (call.path === '/api/v1/auth/login') return tokensReply();
      if (call.path === '/api/v1/auth/logout') return { status: 204 };
      return { status: 404 };
    });

    await wire.repository.login('owner@example.com', 'correct-horse');
    await wire.repository.logout(false);

    const logout = wire.calls.find((call) => call.path === '/api/v1/auth/logout');
    expect(logout?.body).toEqual({ refreshToken: 'refresh-1' });
    expect(wire.store.values.has(sessionKeys.refreshToken)).toBe(false);
  });
});
