import {
  FakeClock,
  FakeFileSource,
  FakeUploadGateway,
  RecordingKeepAlive,
} from '@/features/upload/domain/uploadFakes';
import { UploadEngine } from '@/features/upload/domain/uploadEngine';
import { MemoryUploadQueue } from '@/features/upload/data/memoryUploadQueue';
import {
  copyUploadTask,
  type NewUpload,
  type UploadTask,
} from '@/features/upload/domain/uploadTask';

/**
 * Ported from `test/features/upload/upload_queue_resume_test.dart`, against the queue contract
 * instead of a real SQLite file.
 *
 * AC-09 and `ROADMAP.md` M2 exit criterion 4: "both clients resume an interrupted 500 MB upload
 * after a process kill". A device cannot be attached to this host, and `expo-sqlite` cannot run
 * in this Node/Jest environment, so the kill is injected the way the Flutter test injected it:
 * the engine is stopped mid-transfer, a *second* engine is built over the same queue, and the
 * test asserts which indexes the second run sends. The claim being proven is the one that
 * matters — the resume starts at the persisted offset, not at byte 0.
 */

const aFile: NewUpload = { filePath: '/music/a.flac', filename: 'a.flac', sizeBytes: 20 };

function engineOver(
  queue: MemoryUploadQueue,
  gateway: FakeUploadGateway,
  keepAlive = new RecordingKeepAlive(),
): UploadEngine {
  const clock = new FakeClock();
  return new UploadEngine({
    gateway,
    queue,
    files: new FakeFileSource({ sizeBytes: 20 }),
    keepAlive,
    now: clock.now,
    newId: () => '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99',
    maxPolls: 5,
    sleep: async () => undefined,
  });
}

const bytesSent = (gateway: FakeUploadGateway): number =>
  gateway.callsNamed('putChunk').reduce((sum, call) => sum + Number(call.args.length), 0);

describe('resume after a kill', () => {
  it('a kill after two acknowledged chunks resumes at chunk 2, not byte 0', async () => {
    const queue = new MemoryUploadQueue();
    const first = new FakeUploadGateway({ chunkSizeBytes: 8, chunkCount: 3 });
    const engine = engineOver(queue, first);
    // The kill happens once the second chunk is committed locally: the row now claims chunks 0
    // and 1 and 16 acknowledged bytes.
    engine.subscribe(() => {
      const row = engine.tasks[0];
      if (row && row.receivedChunks.length === 2) engine.stop();
    });

    await engine.enqueue(aFile);
    await engine.pump();

    const persisted = (await queue.all())[0]!;
    expect(persisted.stage).toBe('uploading');
    expect(persisted.uploadId).toBe('session-1');
    expect(persisted.receivedChunks).toEqual([0, 1]);
    expect(persisted.bytesAcknowledged).toBe(16);
    expect(first.sentChunks).toEqual([0, 1]); // the kill stopped the third chunk
    expect(first.callsNamed('complete')).toEqual([]);

    // The process died. A new engine over the same queue, and a server that already holds 0/1.
    const second = new FakeUploadGateway({ chunkSizeBytes: 8, chunkCount: 3, serverChunks: [0, 1] });
    const restarted = engineOver(queue, second);
    await restarted.pump();

    expect(second.callsNamed('inspect')[0]!.args.uploadId).toBe('session-1');
    expect(second.callsNamed('putChunk').map((call) => call.args.index)).toEqual([2]);
    expect(second.callsNamed('putChunk')[0]!.args.contentRange).toBe('bytes 16-19/20');
    expect((await queue.all())[0]!.receivedChunks).toEqual([0, 1, 2]);

    // AC-09: total bytes transferred stay within 1.05× the file size. Summing the chunk lengths
    // is the only honest measure: retransmitting one chunk is what would break the budget.
    expect([...first.sentChunks, ...second.sentChunks]).toEqual([0, 1, 2]);
    expect(bytesSent(first) + bytesSent(second)).toBe(20);
    expect(bytesSent(first) + bytesSent(second)).toBeLessThanOrEqual(20 * 1.05);
  });

  it('the server list wins over a stale local row', async () => {
    const queue = new MemoryUploadQueue();
    const first = new FakeUploadGateway({ chunkSizeBytes: 8, chunkCount: 3 });
    const engine = engineOver(queue, first);
    // Killed *inside* the second PUT: the server stored it, the local commit never ran, so the
    // row claims one chunk fewer than the server holds.
    first.after.set('putChunk:1', () => engine.stop());

    await engine.enqueue(aFile);
    await engine.pump();

    const stale = (await queue.all())[0]!;
    expect(stale.receivedChunks).toEqual([0]);
    expect(stale.bytesAcknowledged).toBe(8);

    const second = new FakeUploadGateway({ chunkSizeBytes: 8, chunkCount: 3, serverChunks: [0, 1] });
    await engineOver(queue, second).pump();

    expect(second.callsNamed('putChunk').map((call) => call.args.index)).toEqual([2]);
    const resumed = (await queue.all())[0]!;
    expect(resumed.stage).toBe('done');
    expect(resumed.receivedChunks).toEqual([0, 1, 2]);
  });

  it('a kill before the first chunk keeps the idempotency key', async () => {
    const queue = new MemoryUploadQueue();
    const enqueued = await engineOver(queue, new FakeUploadGateway()).enqueue(aFile);

    const second = new FakeUploadGateway({ chunkSizeBytes: 8, chunkCount: 3 });
    await engineOver(queue, second).pump();

    // A replayed POST /uploads with the same key returns the same session.
    expect(second.callsNamed('open')[0]!.args.idempotencyKey).toBe(enqueued.openKey);
    expect(second.callsNamed('open')[0]!.args.sha256).toBe('a'.repeat(64));
  });

  it('enqueueing the same path twice while it is open reuses the row', async () => {
    const queue = new MemoryUploadQueue();
    const engine = engineOver(queue, new FakeUploadGateway());

    const first = await engine.enqueue(aFile);
    const second = await engine.enqueue(aFile);

    expect(second.localId).toBe(first.localId);
    expect(await queue.all()).toHaveLength(1);
  });

  it('a finished row is not worked again', async () => {
    const queue = new MemoryUploadQueue();
    const first = new FakeUploadGateway({ chunkSizeBytes: 8, chunkCount: 3 });
    const engine = engineOver(queue, first);
    await engine.enqueue(aFile);
    await engine.pump();
    expect((await queue.all())[0]!.stage).toBe('done');

    const callsAfterFirstRun = first.calls.length;
    await engine.pump();
    expect(first.calls.length).toBe(callsAfterFirstRun); // terminal rows are skipped
  });
});

describe('upload queue contract', () => {
  const at = (clock: FakeClock): number => clock.now();

  it('orders rows by created_at then id, and pending excludes terminals', async () => {
    const queue = new MemoryUploadQueue();
    const clock = new FakeClock();
    const first = await queue.enqueue({ ...aFile, filePath: '/music/a.flac' }, { openKey: 'k1', now: at(clock) });
    clock.advance(10);
    const second = await queue.enqueue(
      { ...aFile, filePath: '/music/b.flac', filename: 'b.flac' },
      { openKey: 'k2', now: at(clock) },
    );
    clock.advance(10);
    const third = await queue.enqueue(
      { ...aFile, filePath: '/music/c.flac', filename: 'c.flac' },
      { openKey: 'k3', now: at(clock) },
    );

    expect((await queue.pending()).map((task) => task.localId)).toEqual([
      first.localId,
      second.localId,
      third.localId,
    ]);

    await queue.save(copyUploadTask(second, { stage: 'done', trackId: 't1' }), { now: at(clock) });
    expect((await queue.pending()).map((task) => task.localId)).toEqual([
      first.localId,
      third.localId,
    ]);
    expect((await queue.all()).map((task) => task.localId)).toEqual([
      first.localId,
      second.localId,
      third.localId,
    ]);
  });

  it('reuses an open row for the same path and creates a new one once it settled', async () => {
    const queue = new MemoryUploadQueue();
    const clock = new FakeClock();
    const first = await queue.enqueue(aFile, { openKey: 'k1', now: at(clock) });
    const again = await queue.enqueue(aFile, { openKey: 'k2', now: at(clock) });
    expect(again.localId).toBe(first.localId);
    expect(again.openKey).toBe('k1');

    await queue.save(copyUploadTask(first, { stage: 'done' }), { now: at(clock) });
    const after = await queue.enqueue(aFile, { openKey: 'k3', now: at(clock) });
    expect(after.localId).not.toBe(first.localId);
    expect(after.openKey).toBe('k3');
    expect(await queue.all()).toHaveLength(2);
  });

  it('saveChunk moves the index and the byte count together, once', async () => {
    const queue = new MemoryUploadQueue();
    const task = await queue.enqueue(aFile, { openKey: 'k1', now: 1 });

    const afterOne = await queue.saveChunk({
      task,
      index: 0,
      chunkLength: 8,
      receivedChunks: [0],
      now: 2,
    });
    expect(afterOne.stage).toBe('uploading');
    expect(afterOne.bytesAcknowledged).toBe(8);
    expect(afterOne.receivedChunks).toEqual([0]);

    // Out of order and repeated: the contract is a set, sorted, counted by the caller's length.
    const afterTwo = await queue.saveChunk({
      task: afterOne,
      index: 2,
      chunkLength: 4,
      receivedChunks: [0, 2, 2],
      now: 3,
    });
    expect(afterTwo.receivedChunks).toEqual([0, 2]);
    expect(afterTwo.bytesAcknowledged).toBe(12);
  });

  it('reset clears remote state and the error but keeps the digest and the open key', async () => {
    const queue = new MemoryUploadQueue();
    const created = await queue.enqueue(aFile, { openKey: 'open-key', now: 1 });
    const failed = await queue.save(
      copyUploadTask(created, {
        stage: 'failed',
        sha256: 'a'.repeat(64),
        uploadId: 'session-1',
        chunkSizeBytes: 8,
        chunkCount: 3,
        receivedChunks: [0, 1],
        bytesAcknowledged: 16,
        importId: 'import-1',
        trackId: 'track-1',
        errorCode: 'conflict',
      }),
      { now: 2 },
    );

    const reset = await queue.reset(failed, { now: 3 });

    expect(reset.stage).toBe('queued');
    expect(reset.uploadId).toBeNull();
    expect(reset.chunkSizeBytes).toBeNull();
    expect(reset.chunkCount).toBeNull();
    expect(reset.receivedChunks).toEqual([]);
    expect(reset.bytesAcknowledged).toBe(0);
    expect(reset.importId).toBeNull();
    expect(reset.trackId).toBeNull();
    expect(reset.errorCode).toBeNull();
    expect(reset.sha256).toBe('a'.repeat(64));
    expect(reset.openKey).toBe('open-key');
    expect(reset.updatedAt).toBe(3);
    expect((await queue.all())[0]!.stage).toBe('queued');
  });

  it('remove drops exactly one row', async () => {
    const queue = new MemoryUploadQueue();
    const first = await queue.enqueue(aFile, { openKey: 'k1', now: 1 });
    const second = await queue.enqueue(
      { ...aFile, filePath: '/music/b.flac', filename: 'b.flac' },
      { openKey: 'k2', now: 2 },
    );

    await queue.remove(first.localId);

    const rows = await queue.all();
    expect(rows.map((task: UploadTask) => task.localId)).toEqual([second.localId]);
  });
});
