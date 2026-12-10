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

/** A promise the test releases by hand, so one transfer can be held inside `fetch`. */
function deferred(): { promise: Promise<void>; release: () => void } {
  let release = (): void => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

/** Lets every pending microtask and timer run once: the engine reaches its next `await`. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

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

describe('DownloadEngine.drain', () => {
  it('downloads the rows a second keepOffline queued while a pass is in flight', async () => {
    const store = new MemoryDownloadStore();
    const gates = new Map([
      ['first', deferred()],
      ['second', deferred()],
    ]);
    const transport: DownloadTransport = {
      fetch: async (target) => {
        await gates.get(target.trackId)?.promise;
        return { localUri: `file:///downloads/${target.trackId}.flac`, sizeBytes: 10_000 };
      },
      delete: async () => {},
    };
    const engine = new DownloadEngine({ store, transport, budgetBytes: 1_000_000, now: () => 1 });
    const first = makeMetadata({ trackId: 'first', trackNo: 1 });
    const second = makeMetadata({ trackId: 'second', trackNo: 2 });

    const firstCall = engine.keepOffline([first]);
    await settle();
    // The first pass is inside `transport.fetch`, so its row is already `downloading`.
    expect((await store.get('first'))?.stage).toBe('downloading');

    // The second tap lands mid-pass, the way `Retry downloads` from /offline can while an album
    // download is still running through the same engine.
    const secondCall = engine.keepOffline([second]);
    let secondResolved = false;
    void secondCall.then(() => {
      secondResolved = true;
    });
    await settle();
    expect(secondResolved).toBe(false);

    gates.get('first')?.release();
    await firstCall;
    await settle();
    // The second pass is running: the caller must not have resolved with its row still queued.
    expect(secondResolved).toBe(false);
    expect((await store.get('second'))?.stage).toBe('downloading');

    gates.get('second')?.release();
    const rows = await secondCall;

    expect(secondResolved).toBe(true);
    expect(rows.map((row) => [row.trackId, row.stage])).toEqual([
      ['first', 'ready'],
      ['second', 'ready'],
    ]);
  });
});

describe('DownloadEngine.interrupted rows', () => {
  it('fails a downloading row no live attempt owns, so the manager can show and retry it', async () => {
    const store = new MemoryDownloadStore([
      makeRecord({ stage: 'downloading', localUri: 'file:///partial', sizeBytes: 5 }),
    ]);
    const engine = engineOver(store);

    const rows = await engine.list();

    expect(rows[0]).toMatchObject({
      stage: 'failed',
      errorCode: 'interrupted',
      localUri: null,
      sizeBytes: 0,
    });
    // Persisted, not just projected: a second read over the same store agrees.
    expect((await store.get('t1'))?.stage).toBe('failed');
  });

  it('downloads an interrupted row again when the user taps Keep offline', async () => {
    const store = new MemoryDownloadStore([
      makeRecord({ trackId: 'good', stage: 'downloading' }),
    ]);
    const engine = engineOver(store);

    const rows = await engine.keepOffline([good]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ trackId: 'good', stage: 'ready' });
  });

  it('does not recover the row this engine is fetching right now', async () => {
    const gate = deferred();
    const store = new MemoryDownloadStore();
    const transport: DownloadTransport = {
      fetch: async (target) => {
        await gate.promise;
        return { localUri: `file:///downloads/${target.trackId}.flac`, sizeBytes: 10 };
      },
      delete: async () => {},
    };
    const engine = new DownloadEngine({ store, transport, budgetBytes: 1_000_000, now: () => 1 });

    const pending = engine.keepOffline([good]);
    await settle();
    expect((await store.get('good'))?.stage).toBe('downloading');

    // A read mid-transfer must not fail the live attempt out from under the engine.
    expect((await engine.list()).find((row) => row.trackId === 'good')?.stage).toBe('downloading');

    gate.release();
    const rows = await pending;
    expect(rows.find((row) => row.trackId === 'good')?.stage).toBe('ready');
  });
});

describe('DownloadEngine.markFileMissing', () => {
  it('demotes a ready row whose file is gone to a retryable failure', async () => {
    const store = new MemoryDownloadStore([
      makeRecord({ stage: 'ready', localUri: 'file:///gone.flac', sizeBytes: 10 }),
    ]);
    const engine = engineOver(store);

    await engine.markFileMissing('t1');

    expect(await store.get('t1')).toMatchObject({
      stage: 'failed',
      errorCode: 'file_missing',
      localUri: null,
      sizeBytes: 0,
    });
  });

  it('leaves a non-ready row alone', async () => {
    const store = new MemoryDownloadStore([makeRecord({ stage: 'queued' })]);
    const engine = engineOver(store);

    await engine.markFileMissing('t1');

    expect((await store.get('t1'))?.stage).toBe('queued');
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
