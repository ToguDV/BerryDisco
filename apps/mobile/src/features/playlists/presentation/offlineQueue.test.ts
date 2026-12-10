import { serverFailure, type NetworkFailure } from '@/core/errors/apiFailure';
import {
  aliasesFromResults,
  batchOf,
  operationsOf,
  shouldQueueOffline,
  type QueuedMutation,
} from '../domain/mutations';
import { ApiClient } from '@/api/client';
import { TokenGate } from '@/core/http/tokenGate';
import { MemoryMutationQueue } from '../data/memoryMutationQueue';
import { MutationReplay } from '../data/mutationReplay';
import { OfflineFirstPlaylistsRepository } from '../data/offlineFirstPlaylistsRepository';
import type { PlaylistsRepository } from '../data/playlistsApiRepository';
import type { PlaylistEntry, PlaylistSummary } from '../domain/entities';

/**
 * The offline playlist queue: one batch, one key, discarded only on acknowledgement, replayed once.
 *
 * The assertions that matter are the ones the failure mode is about. A batch that was sent but whose
 * response was lost must replay *the same bytes under the same key*, because that is what makes the
 * server's second answer a no-op; a batch that was rejected must stay queued, not be dropped; and a
 * second attempt must not produce a second playlist, a second track or a second reorder. The fake
 * server below keeps one stored response per key, exactly as `POST /playlists/mutations` does.
 */

const ACCESS_TOKEN = 'access-1';

function responseOf(body: unknown, status: number): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
    arrayBuffer: async () => new ArrayBuffer(0),
  } as unknown as Response;
}

/**
 * A server that stores one response per `Idempotency-Key` and applies each batch once.
 *
 * `failNext` simulates the case this feature exists for: the request applied, and the response never
 * arrived. The stored answer is what the retry must receive.
 */
class FakeMutationServer {
  readonly keys: string[] = [];
  readonly bodies: unknown[] = [];
  /** How many times each operation was applied for real, keyed by operation type. */
  readonly applied: string[] = [];
  failNext = false;
  rejectWith: { status: number; code: string } | null = null;
  /** Runs inside the request, before the answer: the seam for "an edit while one is in flight". */
  duringFlight: (() => Promise<void>) | null = null;
  private readonly stored = new Map<string, unknown>();
  private readonly tokens = new TokenGate();

  constructor() {
    this.tokens.setAccessToken(ACCESS_TOKEN);
  }

  client(): ApiClient {
    return new ApiClient({
      origin: () => 'http://localhost:8080',
      tokens: this.tokens,
      fetchImpl: async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input.toString());
        const headers = new Headers(init?.headers);
        const key = headers.get('idempotency-key') ?? '';
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        this.keys.push(`${init?.method ?? 'GET'} ${url.pathname} ${key}`);
        this.bodies.push(body);
        if (url.pathname !== '/api/v1/playlists/mutations') {
          return responseOf({ code: 'not_found' }, 404);
        }
        if (this.failNext) {
          this.failNext = false;
          throw new TypeError('fetch failed');
        }
        if (this.rejectWith) {
          // The contract's envelope: `{ error: { code } }` (API.md §3).
          return responseOf({ error: { code: this.rejectWith.code } }, this.rejectWith.status);
        }
        if (this.duringFlight) {
          const hook = this.duringFlight;
          this.duringFlight = null;
          await hook();
        }
        const stored = this.stored.get(key);
        if (stored) return responseOf(stored, 200);
        const operations = (body as { operations?: { type: string }[] }).operations ?? [];
        for (const operation of operations) this.applied.push(operation.type);
        const response = {
          appliedCount: operations.length,
          results: operations.map((operation, index) => ({
            index,
            type: operation.type,
            playlistId: 'playlist-server-id',
            clientId: null,
            itemCount: 1,
            items: [],
          })),
        };
        this.stored.set(key, response);
        return responseOf(response, 200);
      },
    });
  }
}

function build(server = new FakeMutationServer()) {
  const queue = new MemoryMutationQueue();
  let keys = 0;
  const replay = new MutationReplay({
    queue,
    apiClient: server.client(),
    newKey: () => `key-${++keys}`,
    now: () => 1_000,
  });
  return { server, queue, replay };
}

describe('batchOf', () => {
  const row = (localId: number, batchKey: string): QueuedMutation => ({
    localId,
    batchKey,
    operation: { type: 'delete_playlist', playlistId: 'p1' },
    createdAt: localId,
  });

  it('takes only the head batch and never mixes keys', () => {
    const rows = [row(1, 'a'), row(2, 'a'), row(3, 'b')];
    expect(batchOf(rows).map((entry) => entry.localId)).toEqual([1, 2]);
  });

  it('caps a batch at the contract ceiling of 100 operations', () => {
    const rows = Array.from({ length: 150 }, (_value, index) => row(index + 1, 'a'));
    expect(batchOf(rows, 500)).toHaveLength(100);
    expect(batchOf(rows, 10)).toHaveLength(10);
    expect(batchOf([])).toEqual([]);
  });
});

describe('operationsOf', () => {
  it('writes the contract body: a create nests its patch, the rest are flat', () => {
    expect(
      operationsOf([
        {
          localId: 1,
          batchKey: 'a',
          createdAt: 1,
          operation: { type: 'patch_playlist', playlistId: 'p1', patch: { name: 'Late night' } },
        },
        {
          localId: 2,
          batchKey: 'a',
          createdAt: 2,
          operation: { type: 'add_items', playlistId: 'p1', trackIds: ['t1'] },
        },
      ]),
    ).toEqual({
      operations: [
        { type: 'patch_playlist', playlistId: 'p1', playlist: { name: 'Late night' } },
        { type: 'add_items', playlistId: 'p1', trackIds: ['t1'] },
      ],
    });
  });

  it('keeps a reorder a full permutation and a delete idempotent by shape', () => {
    const operation = { type: 'replace_items' as const, playlistId: 'p1', itemIds: ['i2', 'i1'] };
    expect(operationsOf([{ localId: 1, batchKey: 'a', createdAt: 1, operation }])).toEqual({
      operations: [operation],
    });
  });
});

describe('aliases', () => {
  it('maps a create alias to the server id and leaves real ids alone', () => {
    const aliases = aliasesFromResults([
      { index: 0, type: 'create_playlist', playlistId: 's1', clientId: 'c1', itemCount: 0 },
      { index: 1, type: 'add_items', playlistId: 's1', clientId: null, itemCount: 2 },
    ]);
    expect(aliases.get('c1')).toBe('s1');
    expect(aliases.get('s1')).toBeUndefined();
  });
});

describe('shouldQueueOffline', () => {
  it('queues only failures that mean the server never saw the edit', () => {
    const network: NetworkFailure = { kind: 'network' };
    expect(shouldQueueOffline(network)).toBe(true);
    expect(shouldQueueOffline(serverFailure(503, 'service_unavailable'))).toBe(true);
    expect(shouldQueueOffline(serverFailure(422, 'validation_failed'))).toBe(false);
    expect(shouldQueueOffline(serverFailure(409, 'conflict'))).toBe(false);
    expect(shouldQueueOffline({ kind: 'input', message: 'bad' })).toBe(false);
  });
});

describe('MutationReplay', () => {
  it('sends one batch under one key and empties the queue on 200', async () => {
    const { server, queue, replay } = build();
    await replay.enqueue({ type: 'replace_items', playlistId: 'p1', itemIds: ['i2', 'i1'] });
    await replay.enqueue({ type: 'remove_item', playlistId: 'p1', itemId: 'i9' });

    const outcome = await replay.replay();

    expect(outcome).toMatchObject({ kind: 'applied', appliedCount: 2 });
    expect(await queue.count()).toBe(0);
    expect(server.keys).toEqual(['POST /api/v1/playlists/mutations key-1']);
    expect(server.bodies[0]).toEqual({
      operations: [
        { type: 'replace_items', playlistId: 'p1', itemIds: ['i2', 'i1'] },
        { type: 'remove_item', playlistId: 'p1', itemId: 'i9' },
      ],
    });
  });

  it('a lost response replays the same key and the same body, and applies nothing twice', async () => {
    const { server, queue, replay } = build();
    await replay.enqueue({ type: 'delete_playlist', playlistId: 'p1' });

    // The server applied it; the response never arrived.
    server.failNext = true;
    const first = await replay.replay();
    expect(first.kind).toBe('failed');
    expect(await queue.count()).toBe(1);

    const second = await replay.replay();

    expect(second.kind).toBe('applied');
    expect(await queue.count()).toBe(0);
    // Both attempts carried the same key and the same bytes: that is what makes the second a
    // replay rather than a second delete.
    expect(server.keys).toEqual([
      'POST /api/v1/playlists/mutations key-1',
      'POST /api/v1/playlists/mutations key-1',
    ]);
    expect(server.bodies[0]).toEqual(server.bodies[1]);
    expect(server.applied).toEqual(['delete_playlist']);
  });

  it('a rejected batch stays queued under its key instead of being dropped', async () => {
    const { server, queue, replay } = build();
    await replay.enqueue({ type: 'add_items', playlistId: 'p1', trackIds: ['t1'] });
    server.rejectWith = { status: 422, code: 'validation_failed' };

    const outcome = await replay.replay();

    expect(outcome).toEqual({ kind: 'failed', message: 'validation_failed' });
    expect(await queue.count()).toBe(1);
  });

  it('a second trigger while one attempt is in flight does not send twice', async () => {
    const { server, replay } = build();
    await replay.enqueue({ type: 'delete_playlist', playlistId: 'p1' });

    const [a, b] = await Promise.all([replay.replay(), replay.replay()]);

    expect(a).toBe(b);
    expect(server.keys).toHaveLength(1);
  });

  it('sends the 101st edit only on the next replay, under a key of its own', async () => {
    const { server, queue, replay } = build();
    for (let index = 0; index < 101; index += 1) {
      await replay.enqueue({ type: 'remove_item', playlistId: 'p1', itemId: `i${index}` });
    }
    expect(await queue.count()).toBe(101);

    const first = await replay.replay();

    // The ceiling is 100 operations, so the tail is still queued — and still queued means the
    // acknowledgement of the first 100 did not take it with them.
    expect(first).toMatchObject({ kind: 'applied', appliedCount: 100 });
    expect(await queue.count()).toBe(1);
    expect(server.keys).toEqual(['POST /api/v1/playlists/mutations key-1']);
    expect(server.applied).toHaveLength(100);

    const second = await replay.replay();

    expect(second).toMatchObject({ kind: 'applied', appliedCount: 1 });
    expect(await queue.count()).toBe(0);
    // A fresh key, not key-1: the server stores one answer per key, so reusing it would have
    // answered the 101st edit with the response of the first 100 and applied nothing.
    expect(server.keys).toEqual([
      'POST /api/v1/playlists/mutations key-1',
      'POST /api/v1/playlists/mutations key-2',
    ]);
    expect(server.bodies[1]).toEqual({
      operations: [{ type: 'remove_item', playlistId: 'p1', itemId: 'i100' }],
    });
    expect(server.applied).toHaveLength(101);
  });

  it('an edit made while a replay is in flight stays pending instead of riding the sent key', async () => {
    const { server, queue, replay } = build();
    await replay.enqueue({ type: 'remove_item', playlistId: 'p1', itemId: 'i1' });
    server.duringFlight = () => replay.enqueue({ type: 'add_items', playlistId: 'p1', trackIds: ['t9'] });

    const first = await replay.replay();

    // The batch was sealed before the request, so the body could not grow with the new edit and the
    // edit's row landed under a new key.
    expect(first).toMatchObject({ kind: 'applied', appliedCount: 1 });
    expect(server.bodies[0]).toEqual({
      operations: [{ type: 'remove_item', playlistId: 'p1', itemId: 'i1' }],
    });
    expect(await queue.count()).toBe(1);

    const second = await replay.replay();

    expect(second).toMatchObject({ kind: 'applied', appliedCount: 1 });
    expect(await queue.count()).toBe(0);
    expect(server.keys).toEqual([
      'POST /api/v1/playlists/mutations key-1',
      'POST /api/v1/playlists/mutations key-2',
    ]);
    expect(server.bodies[1]).toEqual({
      operations: [{ type: 'add_items', playlistId: 'p1', trackIds: ['t9'] }],
    });
  });

  it('reports an empty queue without a request, and keeps a new key per batch', async () => {
    const { server, queue, replay } = build();
    expect(await replay.replay()).toEqual({ kind: 'empty' });

    await replay.enqueue({ type: 'delete_playlist', playlistId: 'p1' });
    await replay.replay();
    await replay.enqueue({ type: 'delete_playlist', playlistId: 'p2' });
    await replay.replay();

    expect(server.keys).toEqual([
      'POST /api/v1/playlists/mutations key-1',
      'POST /api/v1/playlists/mutations key-2',
    ]);
    expect(await queue.count()).toBe(0);
  });
});

describe('MemoryMutationQueue', () => {
  it('joins the open batch, keeps insertion order and discards the acknowledged rows', async () => {
    const queue = new MemoryMutationQueue();
    let keys = 0;
    const options = { newKey: () => `key-${++keys}`, now: 5 };

    const first = await queue.enqueue({ type: 'delete_playlist', playlistId: 'p1' }, options);
    const second = await queue.enqueue({ type: 'delete_playlist', playlistId: 'p2' }, options);
    expect(first.batchKey).toBe('key-1');
    expect(second.batchKey).toBe('key-1');

    await queue.acknowledge([first.localId]);
    expect(await queue.count()).toBe(1);
    expect((await queue.pending()).map((row) => row.localId)).toEqual([second.localId]);

    await queue.acknowledge([second.localId]);
    const third = await queue.enqueue({ type: 'delete_playlist', playlistId: 'p3' }, options);
    expect(third.batchKey).toBe('key-2');
  });

  it('clear drops every row, sealed or not, and the next enqueue starts a fresh batch', async () => {
    const queue = new MemoryMutationQueue();
    let keys = 0;
    const options = { newKey: () => `key-${++keys}`, now: 5 };

    const sent = await queue.enqueue({ type: 'delete_playlist', playlistId: 'p1' }, options);
    await queue.enqueue({ type: 'delete_playlist', playlistId: 'p2' }, options);
    await queue.seal('key-1', [sent.localId], { newKey: () => `key-${++keys}` });

    await queue.clear();

    expect(await queue.count()).toBe(0);
    expect(await queue.pending()).toEqual([]);
    const after = await queue.enqueue({ type: 'delete_playlist', playlistId: 'p3' }, options);
    expect(after.batchKey).toBe('key-3');
  });

  it('closes a sealed batch: later rows get a fresh key, and the tail moves with them', async () => {
    const queue = new MemoryMutationQueue();
    let keys = 0;
    const options = { newKey: () => `key-${++keys}`, now: 5 };

    const sent = await queue.enqueue({ type: 'delete_playlist', playlistId: 'p1' }, options);
    const tail = await queue.enqueue({ type: 'delete_playlist', playlistId: 'p2' }, options);

    // Only the first row is sent: the second is the tail past a ceiling (or an edit that arrived
    // mid-flight) and must not be acknowledged with it.
    const moved = await queue.seal('key-1', [sent.localId], { newKey: () => `key-${++keys}` });
    expect(moved).toBe(1);

    const after = await queue.enqueue({ type: 'delete_playlist', playlistId: 'p3' }, options);
    expect(after.batchKey).toBe('key-2');
    expect((await queue.pending()).map((row) => row.batchKey)).toEqual(['key-1', 'key-2', 'key-2']);
    expect((await queue.pending())[1]?.localId).toBe(tail.localId);
  });
});

describe('OfflineFirstPlaylistsRepository', () => {
  const summary: PlaylistSummary = {
    id: 'p1',
    name: 'Late night',
    description: null,
    isSmart: false,
    itemCount: 2,
    durationMs: 0,
    updatedAt: '2026-12-05T10:30:00Z',
    rules: null,
  };
  const entry: PlaylistEntry = {
    itemId: 'i1',
    trackId: 't1',
    position: 0,
    track: null,
  };

  function repository(failure: unknown | null) {
    const calls: string[] = [];
    const inner: PlaylistsRepository = {
      playlists: async () => [summary],
      playlist: async () => summary,
      entries: async () => [entry],
      collections: async () => [],
      collectionTracks: async () => ({ items: [], nextCursor: null }),
      createManual: async () => summary,
      createSmart: async () => summary,
      updateRules: async () => summary,
      rename: async () => summary,
      delete: async () => {
        calls.push('delete');
        if (failure) throw failure;
      },
      addTracks: async () => {
        calls.push('addTracks');
        if (failure) throw failure;
      },
      removeItem: async () => {
        calls.push('removeItem');
        if (failure) throw failure;
      },
      reorder: async () => {
        calls.push('reorder');
        if (failure) throw failure;
      },
    };
    const queued: string[] = [];
    const queue = {
      enqueue: async (operation: { type: string }): Promise<void> => {
        queued.push(operation.type);
      },
    };
    return { repository: new OfflineFirstPlaylistsRepository(inner, queue), calls, queued };
  }

  it('queues a reorder the server never saw, so the optimistic order is not rolled back', async () => {
    const { repository: subject, calls, queued } = repository({ kind: 'network' });

    await expect(subject.reorder('p1', ['i2', 'i1'])).resolves.toBeUndefined();

    expect(calls).toEqual(['reorder']);
    expect(queued).toEqual(['replace_items']);
  });

  it('queues each void mutation as its contract operation', async () => {
    const { repository: subject, queued } = repository({ kind: 'network' });
    await subject.removeItem('p1', 'i1');
    await subject.addTracks('p1', ['t1']);
    await subject.delete('p1');
    expect(queued).toEqual(['remove_item', 'add_items', 'delete_playlist']);
  });

  it('re-throws a rejection, because a refused edit must not replay forever', async () => {
    const rejection = serverFailure(422, 'validation_failed');
    const { repository: subject, queued } = repository(rejection);

    await expect(subject.reorder('p1', ['i2', 'i1'])).rejects.toBe(rejection);
    expect(queued).toEqual([]);
  });

  it('passes the online success straight through, with nothing queued', async () => {
    const { repository: subject, queued } = repository(null);
    await subject.reorder('p1', ['i2', 'i1']);
    expect(queued).toEqual([]);
  });

  it('does not queue a rename: its response is what the screen renders', async () => {
    const { repository: subject, queued } = repository({ kind: 'network' });
    // The wrapper delegates rename (and the reads) to the inner repository unchanged.
    await expect(subject.rename('p1', 'Late night')).resolves.toEqual(summary);
    expect(queued).toEqual([]);
  });
});
