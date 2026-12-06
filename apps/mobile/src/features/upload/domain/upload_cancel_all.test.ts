import {
  FakeClock,
  FakeFileSource,
  FakeUploadGateway,
  failureWithCode,
  RecordingKeepAlive,
} from '@/features/upload/domain/uploadFakes';
import { UploadEngine } from '@/features/upload/domain/uploadEngine';
import { MemoryUploadQueue } from '@/features/upload/data/memoryUploadQueue';
import type { NewUpload } from '@/features/upload/domain/uploadTask';

/**
 * Ported from `test/features/upload/upload_cancel_all_test.dart`.
 *
 * "Stop all", at the level the presentation layer calls (`const stopped = await
 * controller.cancelAll()`). It stops rather than hides: the transfer in flight is aborted, the
 * persisted rows are deleted so a restart cannot resume them, open sessions are discarded and
 * the keep-alive ends.
 */

type Harness = {
  engine: UploadEngine;
  gateway: FakeUploadGateway;
  queue: MemoryUploadQueue;
  keepAlive: RecordingKeepAlive;
};

function build(
  gateway: FakeUploadGateway,
  queue = new MemoryUploadQueue(),
  keepAlive = new RecordingKeepAlive(),
  maxPolls = 20,
): Harness {
  const clock = new FakeClock();
  const engine = new UploadEngine({
    gateway,
    queue,
    files: new FakeFileSource({ sizeBytes: 20 }),
    keepAlive,
    now: clock.now,
    newId: () => '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99',
    sleep: async () => undefined,
    maxPolls,
  });
  return { engine, gateway, queue, keepAlive };
}

const upload = (name: string): NewUpload => ({
  filePath: `/music/${name}`,
  filename: name,
  sizeBytes: 20,
});

describe('cancelAll', () => {
  it('deletes every pending row, returns the count and stops the keep-alive', async () => {
    const h = build(new FakeUploadGateway());
    await h.engine.enqueue(upload('a.flac'));
    await h.engine.enqueue(upload('b.flac'));
    expect(await h.queue.all()).toHaveLength(2);

    const stopped = await h.engine.cancelAll();

    expect(stopped).toBe(2);
    expect(await h.queue.all()).toEqual([]); // a restart must not resume a stopped batch
    expect(h.engine.tasks).toEqual([]);
    expect(h.keepAlive.ended).toBeGreaterThan(0);
  });

  it('aborts the chunk in flight and writes no row back', async () => {
    const gateway = new FakeUploadGateway();
    // The PUT blocks until `abortInFlight()` — the `CancelToken`/`AbortController` the real
    // gateway holds. Without the abort, "stop all" would wait for the current chunk.
    gateway.chunkGate = gateway.aborted;
    let started: () => void = () => undefined;
    const chunkStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    gateway.onChunkStarted = () => started();

    const h = build(gateway);
    await h.engine.enqueue(upload('a.flac'));
    const pumped = h.engine.pump();
    await chunkStarted;

    const stopped = await h.engine.cancelAll();
    await pumped;

    expect(stopped).toBe(1);
    expect(gateway.aborts).toBe(1);
    expect(await h.queue.all()).toEqual([]);
    expect(h.engine.tasks).toEqual([]);
  });

  it('leaves an import that is already queued', async () => {
    const gateway = new FakeUploadGateway({ importStatuses: ['running', 'running'] });
    const h = build(gateway, new MemoryUploadQueue(), new RecordingKeepAlive(), 2);

    await h.engine.enqueue(upload('a.flac'));
    await h.engine.pump();
    expect((await h.queue.all())[0]!.stage).toBe('importing');

    const stopped = await h.engine.cancelAll();

    // Stopping cannot un-queue a server-side import, so the row is left to finish instead of
    // being counted as stopped.
    expect(stopped).toBe(0);
    expect((await h.queue.all())[0]!.stage).toBe('importing');
  });

  it('requeues a rate-limited file instead of failing it', async () => {
    const gateway = new FakeUploadGateway();
    gateway.failures.set('open', failureWithCode('rate_limited'));
    const h = build(gateway);

    await h.engine.enqueue(upload('a.flac'));
    await h.engine.pump();

    const row = (await h.queue.all())[0]!;
    expect(row.stage).not.toBe('failed');
    expect(row.stage).toBe('queued');
    expect(row.errorCode).toBeNull();
  });

  it('keeps the session and the acknowledged bytes of a rate-limited transfer', async () => {
    const gateway = new FakeUploadGateway();
    gateway.failures.set('putChunk:1', failureWithCode('rate_limited'));
    const h = build(gateway);

    await h.engine.enqueue(upload('a.flac'));
    await h.engine.pump();

    const row = (await h.queue.all())[0]!;
    expect(row.stage).toBe('queued');
    expect(row.errorCode).toBeNull();
    expect(row.uploadId).toBe('session-1');
    expect(row.receivedChunks).toEqual([0]);
    expect(row.bytesAcknowledged).toBe(8);
  });

  it('skips terminal rows and keeps their history', async () => {
    const h = build(new FakeUploadGateway({ chunkSizeBytes: 8, chunkCount: 3 }));
    await h.engine.enqueue(upload('done.flac'));
    await h.engine.pump();
    expect((await h.queue.all())[0]!.stage).toBe('done');

    await h.engine.enqueue(upload('next.flac'));
    const stopped = await h.engine.cancelAll();

    expect(stopped).toBe(1);
    const rows = await h.queue.all();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.filename).toBe('done.flac');
    expect(rows[0]!.stage).toBe('done');
  });

  it('does not revive a row cancelled mid-transfer', async () => {
    // Per-row Cancel deletes the row; the chunk in flight then succeeds and tries to save. The
    // queue is an UPDATE by id, not an upsert, so the row stays gone (as SQLite's UPDATE would).
    const gateway = new FakeUploadGateway();
    let release: () => void = () => undefined;
    gateway.chunkGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started: () => void = () => undefined;
    const chunkStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    gateway.onChunkStarted = () => started();

    const h = build(gateway);
    const queued = await h.engine.enqueue(upload('a.flac'));
    const pumped = h.engine.pump();
    await chunkStarted;

    await h.engine.cancel(queued.localId);
    release();
    await pumped;

    expect(await h.queue.all()).toEqual([]);
  });

  it('does not resume a row a cancelled coroutine tries to save', async () => {
    // Stop lands while a chunk PUT is in flight. The server then accepts it, so the coroutine
    // has a chunk to acknowledge after the row is gone; the tombstone in the engine is what
    // stops it writing the row back and reviving the upload by itself.
    const gateway = new FakeUploadGateway();
    let release: () => void = () => undefined;
    gateway.chunkGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started: () => void = () => undefined;
    const chunkStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    gateway.onChunkStarted = () => started();

    const h = build(gateway);
    await h.engine.enqueue(upload('a.flac'));
    const pumped = h.engine.pump();
    await chunkStarted;

    await h.engine.cancelAll();
    release();
    await pumped;

    expect(await h.queue.all()).toEqual([]);
    expect(h.engine.tasks).toEqual([]);
  });
});
