import { ApiClient } from './client';
import { TokenGate } from '@/core/http/tokenGate';
import type { ApiFailure } from '@/core/errors/apiFailure';

type Call = { url: string; method: string; headers: Record<string, string>; body?: string };

function fakeFetch(handler: (call: Call, index: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = Object.fromEntries(
      Object.entries((init?.headers ?? {}) as Record<string, string>).map(([key, value]) => [key.toLowerCase(), value]),
    );
    const call: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers,
      ...(typeof init?.body === 'string' ? { body: init.body } : {}),
    };
    calls.push(call);
    return handler(call, calls.length - 1);
  }) as typeof fetch;
  return { impl, calls };
}

function clientWith(fetchImpl: typeof fetch, origin = 'https://pi5.lan', tokens = new TokenGate()) {
  return {
    api: new ApiClient({ origin: () => origin, tokens, fetchImpl }),
    tokens,
  };
}

const ok = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-request-id': 'req_1' } });

const failureBody = (code: string) =>
  new Response(JSON.stringify({ error: { code, message: 'server prose', requestId: 'req_1', details: {} } }), {
    status: 401,
    headers: { 'content-type': 'application/json' },
  });

describe('ApiClient', () => {
  it('builds the contract URL with the /api/v1 prefix and skips empty query values', async () => {
    const { impl, calls } = fakeFetch(() => ok({ items: [] }));
    const { api } = clientWith(impl);
    await api.request('/tracks', { query: { limit: 50, albumId: 'a1', sort: undefined, codec: null } });
    const url = new URL(calls[0]?.url ?? '');
    expect(url.pathname).toBe('/api/v1/tracks');
    expect(url.searchParams.get('limit')).toBe('50');
    expect(url.searchParams.get('albumId')).toBe('a1');
    expect(url.searchParams.has('sort')).toBe(false);
    expect(url.searchParams.has('codec')).toBe(false);
  });

  it('adds the bearer header from the gate and nothing else', async () => {
    const { impl, calls } = fakeFetch(() => ok({ items: [] }));
    const { api, tokens } = clientWith(impl);
    tokens.setAccessToken('access-1');
    await api.request('/tracks');
    expect(calls[0]?.headers.authorization).toBe('Bearer access-1');
  });

  it('ignores an Authorization header passed by a caller', async () => {
    const { impl, calls } = fakeFetch(() => ok({ items: [] }));
    const { api, tokens } = clientWith(impl);
    tokens.setAccessToken('access-1');
    await api.request('/tracks', { headers: { Authorization: 'Bearer attacker' } });
    expect(calls[0]?.headers.authorization).toBe('Bearer access-1');
  });

  it('throws a contract failure and never the server prose', async () => {
    const { impl } = fakeFetch(() => failureBody('invalid_credentials'));
    const { api } = clientWith(impl);
    const failure = await api.request('/auth/login', { method: 'POST', body: {} }).catch((error) => error as ApiFailure);
    expect(failure).toMatchObject({
      kind: 'server',
      status: 401,
      code: 'invalid_credentials',
      requestId: 'req_1',
    });
  });

  it('refreshes once on token_expired and replays the request with the new header', async () => {
    let rotations = 0;
    const { impl, calls } = fakeFetch((_call, index) => (index === 0 ? failureBody('token_expired') : ok({ ok: true })));
    const { api, tokens } = clientWith(impl);
    tokens.setAccessToken('stale');
    tokens.attach(async () => {
      rotations += 1;
      tokens.setAccessToken('fresh');
      return 'fresh';
    });
    await expect(api.request('/tracks')).resolves.toEqual({ ok: true });
    expect(rotations).toBe(1);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.headers.authorization).toBe('Bearer stale');
    expect(calls[1]?.headers.authorization).toBe('Bearer fresh');
  });

  it('does not refresh when the 401 is not token_expired', async () => {
    let rotations = 0;
    const { impl, calls } = fakeFetch(() => failureBody('invalid_grant'));
    const { api, tokens } = clientWith(impl);
    tokens.attach(async () => {
      rotations += 1;
      return 'fresh';
    });
    await expect(api.request('/tracks')).rejects.toMatchObject({ code: 'invalid_grant' });
    expect(rotations).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it('never retries an /auth/ path, which is where a refresh loop would start', async () => {
    let rotations = 0;
    const { impl, calls } = fakeFetch(() => failureBody('token_expired'));
    const { api, tokens } = clientWith(impl);
    tokens.attach(async () => {
      rotations += 1;
      return 'fresh';
    });
    await expect(api.request('/auth/refresh', { method: 'POST' })).rejects.toMatchObject({ code: 'token_expired' });
    expect(rotations).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it('maps a transport failure to a retryable network failure naming the host', async () => {
    const impl = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const { api } = clientWith(impl);
    await expect(api.request('/tracks')).rejects.toMatchObject({ kind: 'network', host: 'pi5.lan' });
  });

  it('treats a 404 cover as "no cover art", not an error', async () => {
    const { impl } = fakeFetch(
      () => new Response(JSON.stringify({ error: { code: 'not_found' } }), { status: 404 }),
    );
    const { api } = clientWith(impl);
    await expect(api.bytes('/tracks/t1/cover')).resolves.toBeNull();
  });

  it('returns bytes for an image response', async () => {
    const { impl } = fakeFetch(
      () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/png' } }),
    );
    const { api } = clientWith(impl);
    const answer = await api.bytes('/tracks/t1/cover');
    expect(answer?.contentType).toBe('image/png');
    expect(Array.from(answer?.bytes ?? [])).toEqual([1, 2, 3]);
  });
});
