/**
 * The delete request the contract sees: `POST /tracks/delete` with one `Idempotency-Key` and the
 * whole selection (`API.md` §8.2), and what the repository does with the two answer lists.
 */

import { ApiClient } from '@/api/client';
import { TokenGate } from '@/core/http/tokenGate';
import { failureOf } from '@/core/errors/apiFailure';

import { LibraryApiRepository } from './libraryApiRepository';

type Recorded = { url: URL; method: string; headers: Record<string, string>; body: unknown };

function responseOf(body: unknown, status: number): Response {
  const text = body === undefined ? '' : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => text,
    arrayBuffer: async () => new ArrayBuffer(0),
  } as unknown as Response;
}

function repositoryWith(reply: { status?: number; body: unknown }) {
  const calls: Recorded[] = [];
  const tokens = new TokenGate();
  tokens.setAccessToken('access-1');
  const api = new ApiClient({
    origin: () => 'http://localhost:8080',
    tokens,
    fetchImpl: async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      const headers: Record<string, string> = {};
      new Headers(init?.headers).forEach((value, key) => {
        headers[key] = value;
      });
      calls.push({
        url,
        method: init?.method ?? 'GET',
        headers,
        body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
      });
      return responseOf(reply.body, reply.status ?? 200);
    },
  });
  return { repository: new LibraryApiRepository(api), calls };
}

describe('LibraryApiRepository.deleteTracks', () => {
  it('posts the whole selection with an Idempotency-Key', async () => {
    const { repository, calls } = repositoryWith({
      body: { deleted: ['t1', 't2'], missing: [], deleteFiles: true },
    });

    const result = await repository.deleteTracks(['t1', 't2'], true);

    const call = calls[0];
    if (!call) throw new Error('expected one request');
    expect(call.method).toBe('POST');
    expect(call.url.pathname).toBe('/api/v1/tracks/delete');
    expect(call.body).toEqual({ trackIds: ['t1', 't2'], deleteFiles: true });
    expect(call.headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(call.headers.authorization).toBe('Bearer access-1');
    expect(result).toEqual({ deleted: ['t1', 't2'], missing: [] });
  });

  it('reports ids the server no longer had as missing, not as a failure', async () => {
    const { repository } = repositoryWith({
      body: { deleted: ['t1'], missing: ['gone'], deleteFiles: false },
    });

    await expect(repository.deleteTracks(['t1', 'gone'], false)).resolves.toEqual({
      deleted: ['t1'],
      missing: ['gone'],
    });
  });

  it('throws an ApiFailure with the code when the server refuses', async () => {
    const { repository } = repositoryWith({
      status: 422,
      body: {
        error: {
          code: 'validation_failed',
          message: 'Contract message, never shown by the client.',
          details: {},
          requestId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a0a',
        },
      },
    });

    const thrown = await repository.deleteTracks([], true).catch((error: unknown) => error);
    expect(failureOf(thrown)).toMatchObject({
      kind: 'server',
      status: 422,
      code: 'validation_failed',
    });
  });
});
