/**
 * The browse state machine at the hook/reducer level, ported from
 * `browse_state_machine_test.dart`.
 *
 * These tests drive the *real* client, token gate and repository against a fake transport, so
 * the assertions are about the request the contract sees and the state a screen renders — not
 * about a mocked hook.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { ApiClient } from '@/api/client';
import { failureMessage } from '@/core/errors/apiFailure';
import { TokenGate } from '@/core/http/tokenGate';

import { trackQuery, type TrackQuery } from '../domain/queries';
import { LibraryApiRepository } from '../data/libraryApiRepository';
import { trackWire } from '../data/testFixtures';
import { libraryKeys } from './queryKeys';
import { usePagedQuery } from './usePagedQuery';

type Reply = { status?: number; body: unknown };
type Call = { url: URL; headers: Record<string, string> };

const ACCESS_TOKEN = 'access-1';

function responseOf(body: unknown, status: number): Response {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => text,
    arrayBuffer: async () => new ArrayBuffer(0),
  } as unknown as Response;
}

function errorEnvelope(code: string): unknown {
  return {
    error: {
      code,
      message: 'Contract message, never shown by the client.',
      details: {},
      requestId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a0a',
    },
  };
}

function trackPage(ids: string[], nextCursor: string | null = null): unknown {
  return { items: ids.map((id) => trackWire({ id })), nextCursor };
}

/** A signed-in client whose socket is a function. Every request is recorded. */
function transport(handler: (url: URL) => Reply) {
  const calls: Call[] = [];
  const tokens = new TokenGate();
  tokens.setAccessToken(ACCESS_TOKEN);
  const api = new ApiClient({
    origin: () => 'http://localhost:8080',
    tokens,
    fetchImpl: async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      const headers: Record<string, string> = {};
      new Headers(init?.headers).forEach((value, key) => {
        headers[key] = value;
      });
      calls.push({ url, headers });
      const reply = handler(url);
      return responseOf(reply.body, reply.status ?? 200);
    },
  });
  return { repository: new LibraryApiRepository(api), calls };
}

async function setup(handler: (url: URL) => Reply, query: TrackQuery = trackQuery.all()) {
  const { repository, calls } = transport(handler);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const hook = await renderHook(
    () =>
      usePagedQuery(
        libraryKeys.tracks(query),
        (cursor) => repository.tracks(query, cursor),
        (track) => track.id,
      ),
    { wrapper },
  );
  return { ...hook, calls };
}

describe('usePagedQuery', () => {
  it('sends the contract query shape: limit 50, the filter, no sort, the bearer token', async () => {
    const { result, calls } = await setup(
      () => ({ body: trackPage(['t1']) }),
      trackQuery.album('album-1'),
    );

    await waitFor(() => expect(result.current.items).toHaveLength(1));

    const call = calls[0];
    if (!call) throw new Error('expected one request');
    expect(call.url.pathname).toBe('/api/v1/tracks');
    expect(call.url.searchParams.get('limit')).toBe('50');
    expect(call.url.searchParams.get('albumId')).toBe('album-1');
    expect(call.url.searchParams.has('sort')).toBe(false);
    expect(call.url.searchParams.has('cursor')).toBe(false);
    // `Headers` normalises names to lowercase; HTTP header names are case-insensitive.
    expect(call.headers.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
  });

  it('treats an empty page as empty, not as an error (AC-16)', async () => {
    const { result } = await setup(() => ({ body: trackPage([]) }));

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.items).toEqual([]);
    expect(result.current.hasMore).toBe(false);
    expect(result.current.failure).toBeNull();
    expect(result.current.loadMoreFailure).toBeNull();
  });

  it('surfaces a failed first page as a retryable failure', async () => {
    const { result } = await setup(() => ({
      status: 503,
      body: errorEnvelope('service_unavailable'),
    }));

    await waitFor(() => expect(result.current.failure).not.toBeNull());

    const failure = result.current.failure;
    if (!failure) throw new Error('expected a first-page failure');
    expect(failure.kind).toBe('server');
    expect(failure.kind === 'server' ? failure.code : null).toBe('service_unavailable');
    expect(failureMessage(failure)).toBe('Server unavailable. Retry.');
    expect(result.current.items).toEqual([]);
    expect(result.current.loading).toBe(false);
  });

  it('appends the next page, keeps server order and drops a repeated id', async () => {
    const { result } = await setup((url) =>
      // The server may repeat the boundary row; the client must not duplicate it.
      url.searchParams.has('cursor')
        ? { body: trackPage(['t2', 't3'], null) }
        : { body: trackPage(['t1', 't2'], 'cursor-1') },
    );
    await waitFor(() => expect(result.current.items).toHaveLength(2));
    expect(result.current.hasMore).toBe(true);

    await act(async () => {
      result.current.loadMore();
    });

    await waitFor(() => expect(result.current.items).toHaveLength(3));
    expect(result.current.items.map((track) => track.id)).toEqual(['t1', 't2', 't3']);
    expect(result.current.hasMore).toBe(false);
    expect(result.current.loadingMore).toBe(false);
  });

  it('a failed append keeps the loaded rows and the cursor', async () => {
    let calls = 0;
    const { result } = await setup(() => {
      calls += 1;
      if (calls > 1) {
        return { status: 503, body: errorEnvelope('service_unavailable') };
      }
      return { body: trackPage(['t1'], 'cursor-1') };
    });

    await waitFor(() => expect(result.current.items).toHaveLength(1));

    await act(async () => {
      result.current.loadMore();
    });

    await waitFor(() => expect(result.current.loadMoreFailure).not.toBeNull());

    expect(result.current.items.map((track) => track.id)).toEqual(['t1']);
    const appendFailure = result.current.loadMoreFailure;
    if (!appendFailure) throw new Error('expected an append failure');
    expect(failureMessage(appendFailure)).toBe('Server unavailable. Retry.');
    expect(result.current.failure).toBeNull();
    expect(result.current.hasMore).toBe(true);
  });

  it('pull-to-refresh discards the pages and reads page one again', async () => {
    const pages: string[][] = [['t1'], ['t2']];
    let call = 0;
    const { result, calls } = await setup(() => {
      const ids = pages[Math.min(call, pages.length - 1)] ?? [];
      call += 1;
      return { body: trackPage(ids, call === 1 ? 'cursor-1' : null) };
    });

    await waitFor(() => expect(result.current.items.map((track) => track.id)).toEqual(['t1']));
    await act(async () => {
      result.current.loadMore();
    });
    await waitFor(() => expect(result.current.items).toHaveLength(2));

    await act(async () => {
      await result.current.refresh();
    });

    await waitFor(() =>
      expect(result.current.items.map((track) => track.id)).toEqual(['t2']),
    );
    const last = calls[calls.length - 1];
    if (!last) throw new Error('expected a refresh request');
    expect(last.url.searchParams.has('cursor')).toBe(false);
  });
});

describe('LibraryApiRepository', () => {
  it('passes a known codec and drops a codec the contract does not know', async () => {
    const known = transport(() => ({ body: trackPage([]) }));
    await known.repository.tracks({ codec: 'mp3' });
    expect(known.calls[0]?.url.searchParams.get('codec')).toBe('mp3');

    const unknown = transport(() => ({ body: trackPage([]) }));
    await unknown.repository.tracks({ codec: 'wavpack' });
    expect(unknown.calls[0]?.url.searchParams.has('codec')).toBe(false);
  });

  it('reads a total for albums and none for genres', async () => {
    const albums = transport(() => ({
      body: { items: [], nextCursor: null, total: 388 },
    }));
    await expect(albums.repository.albums()).resolves.toMatchObject({ total: 388 });
    expect(albums.calls[0]?.url.searchParams.get('limit')).toBe('50');

    const genres = transport(() => ({ body: { items: [], nextCursor: null } }));
    const page = await genres.repository.genres();
    expect(page.total).toBeUndefined();
  });
});
