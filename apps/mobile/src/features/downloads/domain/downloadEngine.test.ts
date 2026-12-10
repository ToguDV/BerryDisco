/**
 * The engine over the two ports: what a "download" is, in order, and what a failure leaves behind.
 * No network and no filesystem: the transport is a function, so the assertions are about the rows.
 */

import { MemoryDownloadStore } from '../data/memoryDownloadStore';
import type { DownloadStore, DownloadTransport } from './downloadPorts';
import { DownloadEngine } from './downloadEngine';
import { makeMetadata, makeRecord } from './downloadFixtures';

function fakeTransport(options: { fail?: Set<string> } = {}): DownloadTransport {
  const deleted: string[] = [];
  return {
    fetch: async (target) => {
      if (options.fail?.has(target.trackId)) throw { kind: 'network' };
      return {
        localUri: `file:///downloads/${target.trackId}.flac`,
        sizeBytes: 10_000,
      };
    },
    delete: async (localUri) => {
      deleted.push(localUri);
    },
  };
}

function engineOver(store: DownloadStore, budgetBytes = 1_000_000) {
  return new DownloadEngine({
    store,
    transport: fakeTransport({ fail: new Set(['bad']) }),
    budgetBytes,
    now: () => 1_000,
  });
}

const good = makeMetadata({ trackId: 'good', trackNo: 1 });
const bad = makeMetadata({ trackId: 'bad', trackNo: 2 });

describe('DownloadEngine.keepOffline', () => {
  it('leaves every requested track ready with a local file', async () => {
    const store = new MemoryDownloadStore();
    const engine = engineOver(store);

    const rows = await engine.keepOffline([good]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      trackId: 'good',
      stage: 'ready',
      localUri: 'file:///downloads/good.flac',
      sizeBytes: 10_000,
    });
  });

  it('records a failure as a row and keeps going with the rest', async () => {
    const store = new MemoryDownloadStore();
    const engine = engineOver(store);

    const rows = await engine.keepOffline([bad, good]);

    expect(rows.map((row) => [row.trackId, row.stage])).toEqual([
      ['bad', 'failed'],
      ['good', 'ready'],
    ]);
    expect(rows[0]?.errorCode).toBe('network');
  });

  it('does not re-download a track that is already ready', async () => {
    const store = new MemoryDownloadStore();
    const engine = engineOver(store);
    await engine.keepOffline([good]);

    const rows = await engine.keepOffline([good]);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.stage).toBe('ready');
  });

  it('retries a failed row when the user asks again', async () => {
    const failing = fakeTransport({ fail: new Set(['bad']) });
    const store = new MemoryDownloadStore();
    const engine = new DownloadEngine({ store, transport: failing, budgetBytes: 1_000_000, now: () => 1 });
    const first = await engine.keepOffline([bad]);
    expect(first[0]?.stage).toBe('failed');

    const fixed = { ...failing, fetch: async (target: typeof bad) => ({
      localUri: `file:///downloads/${target.trackId}.flac`,
      sizeBytes: 10,
    }) };
    const second = new DownloadEngine({ store, transport: fixed, budgetBytes: 1_000_000, now: () => 2 });
    const rows = await second.keepOffline([bad]);

    expect(rows[0]?.stage).toBe('ready');
  });
});

describe('DownloadEngine.remove', () => {
  it('deletes the file before the row, so no row points at a missing file', async () => {
    const order: string[] = [];
    const store = new MemoryDownloadStore([makeRecord({ stage: 'ready', localUri: 'file:///x', sizeBytes: 1 })]);
    const engine = new DownloadEngine({
      store: {
        all: () => store.all(),
        get: (trackId: string) => store.get(trackId),
        save: (record: Parameters<DownloadStore['save']>[0]) => store.save(record),
        remove: async (trackId: string) => {
          order.push(`row:${trackId}`);
          await store.remove(trackId);
        },
      },
      transport: {
        fetch: async () => ({ localUri: 'file:///x', sizeBytes: 1 }),
        delete: async (uri) => {
          order.push(`file:${uri}`);
        },
      },
      budgetBytes: 1_000_000,
    });

    await engine.remove('t1');

    expect(order).toEqual(['file:file:///x', 'row:t1']);
    expect(await store.get('t1')).toBeNull();
  });
});

describe('DownloadEngine.enforceBudget', () => {
  it('evicts the oldest download once the batch exceeds the budget', async () => {
    const store = new MemoryDownloadStore([
      makeRecord({ trackId: 'old', stage: 'ready', sizeBytes: 700, localUri: 'file:///old', completedAt: 1 }),
      makeRecord({ trackId: 'new', stage: 'ready', sizeBytes: 700, localUri: 'file:///new', completedAt: 2 }),
    ]);
    const engine = new DownloadEngine({
      store,
      transport: fakeTransport(),
      budgetBytes: 800,
      now: () => 3,
    });

    const evicted = await engine.enforceBudget();

    expect(evicted).toEqual(['old']);
    expect(await store.get('new')).not.toBeNull();
  });

  it('never evicts the track the player holds', async () => {
    const store = new MemoryDownloadStore([
      makeRecord({ trackId: 'old', stage: 'ready', sizeBytes: 700, localUri: 'file:///old', completedAt: 1 }),
      makeRecord({ trackId: 'new', stage: 'ready', sizeBytes: 700, localUri: 'file:///new', completedAt: 2 }),
    ]);
    const engine = new DownloadEngine({ store, transport: fakeTransport(), budgetBytes: 800, now: () => 3 });
    engine.setPlayingTrack('old');

    const evicted = await engine.enforceBudget();

    expect(evicted).toEqual(['new']);
    expect(await store.get('old')).not.toBeNull();
  });
});

describe('DownloadEngine.markPlayed', () => {
  it('stamps the play so eviction keeps a used file over an unused one', async () => {
    const store = new MemoryDownloadStore([makeRecord({ stage: 'ready', localUri: 'file:///t1' })]);
    const engine = new DownloadEngine({ store, transport: fakeTransport(), budgetBytes: 1_000_000, now: () => 42 });

    await engine.markPlayed('t1');

    expect((await store.get('t1'))?.lastPlayedAt).toBe(42);
  });
});
