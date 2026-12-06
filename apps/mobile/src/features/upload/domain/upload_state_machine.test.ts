import {
  failureMessage,
  uploadFailureMessage,
  type ApiFailure,
  type UploadErrorCode,
} from '@/core/errors/apiFailure';

import {
  FakeClock,
  FakeFileSource,
  FakeUploadGateway,
  failureWithCode,
  RecordingKeepAlive,
} from '@/features/upload/domain/uploadFakes';
import { UploadEngine } from '@/features/upload/domain/uploadEngine';
import { MemoryUploadQueue } from '@/features/upload/data/memoryUploadQueue';
import {
  copyUploadTask,
  type NewUpload,
  type UploadStage,
  type UploadTask,
} from '@/features/upload/domain/uploadTask';
import { uploadNotificationLabel, uploadProgress } from '@/features/upload/domain/uploadTask';

/**
 * Ported from `test/features/upload/upload_state_machine_test.dart`.
 *
 * Every behaviour below is one the Flutter client had, including the copy: a test that only
 * asserted "failed" would let a regression through where the row says the wrong sentence.
 */

type Harness = {
  engine: UploadEngine;
  gateway: FakeUploadGateway;
  queue: MemoryUploadQueue;
  files: FakeFileSource;
  keepAlive: RecordingKeepAlive;
  clock: FakeClock;
  failures: { code: UploadErrorCode; failure?: ApiFailure }[];
};

function harness(options: {
  sizeBytes?: number;
  chunkSizeBytes?: number;
  chunkCount?: number;
  maxBytes?: number | null;
  maxPolls?: number;
  gateway?: FakeUploadGateway;
  queue?: MemoryUploadQueue;
  files?: FakeFileSource;
} = {}): Harness {
  const sizeBytes = options.sizeBytes ?? 20;
  const gateway =
    options.gateway ??
    new FakeUploadGateway({
      chunkSizeBytes: options.chunkSizeBytes ?? 8,
      chunkCount: options.chunkCount ?? 3,
      maxBytes: options.maxBytes === undefined ? 1 << 30 : options.maxBytes,
    });
  const queue = options.queue ?? new MemoryUploadQueue();
  const files = options.files ?? new FakeFileSource({ sizeBytes });
  const keepAlive = new RecordingKeepAlive();
  const clock = new FakeClock();
  const failures: Harness['failures'] = [];

  const engine = new UploadEngine({
    gateway,
    queue,
    files,
    keepAlive,
    now: clock.now,
    newId: () => '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99',
    onFailure: (code, failure) => failures.push({ code, ...(failure ? { failure } : {}) }),
    maxPolls: options.maxPolls ?? 20,
    // A test never waits for a retry or a poll.
    sleep: async () => undefined,
  });

  return { engine, gateway, queue, files, keepAlive, clock, failures };
}

const enqueueOne = (h: Harness): Promise<UploadTask> =>
  h.engine.enqueue({ filePath: '/music/a.flac', filename: 'a.flac', sizeBytes: 20 });

const upload = (name: string): NewUpload => ({
  filePath: `/music/${name}`,
  filename: name,
  sizeBytes: 20,
});

describe('upload state machine', () => {
  it('digest, open, every missing chunk, complete, poll: done', async () => {
    const h = harness();
    h.gateway.importStatuses = ['queued', 'running', 'succeeded'];

    await enqueueOne(h);
    await h.engine.pump();

    const rows = await h.queue.all();
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.stage).toBe('done');
    expect(row.trackId).toBe('track-1'); // the import is what produces the id
    expect(uploadProgress(row)).toBe(1);
    expect(row.bytesAcknowledged).toBe(20);

    // The digest is computed before the session is opened, so dedupe can happen server-side
    // before a single byte moves.
    expect(h.files.hashes).toBe(1);
    const open = h.gateway.callsNamed('open')[0]!;
    expect(open.args.sha256).toBe('a'.repeat(64));
    expect(open.args.filename).toBe('a.flac');
    expect(open.args.sizeBytes).toBe(20);
    expect(open.args.contentType).toBe('audio/flac');
    expect(open.args.idempotencyKey).toBe(row.openKey);

    // Chunks ascend, each declaring its own window, and the last one is short.
    expect(h.gateway.sentChunks).toEqual([0, 1, 2]);
    const ranges = h.gateway.callsNamed('putChunk').map((call) => call.args.contentRange);
    expect(ranges).toEqual(['bytes 0-7/20', 'bytes 8-15/20', 'bytes 16-19/20']);

    expect(h.gateway.callsNamed('complete')).toHaveLength(1);
    expect(h.gateway.callsNamed('importState')).toHaveLength(3);
    expect(h.failures).toEqual([]);
  });

  it('counts only acknowledged chunks as progress, and never goes backwards', async () => {
    const h = harness();
    h.gateway.failures.set('putChunk:1', failureWithCode('service_unavailable'));
    h.gateway.singleShot.add('putChunk:1');

    const acknowledged: number[] = [];
    h.engine.subscribe(() => {
      for (const task of h.engine.tasks) acknowledged.push(task.bytesAcknowledged);
    });

    await enqueueOne(h);
    await h.engine.pump();

    const row = (await h.queue.all())[0]!;
    expect(row.stage).toBe('done'); // the retry must succeed
    expect(h.gateway.callsNamed('putChunk').filter((call) => call.args.index === 1)).toHaveLength(2);
    for (let index = 1; index < acknowledged.length; index += 1) {
      expect(acknowledged[index]!).toBeGreaterThanOrEqual(acknowledged[index - 1]!);
    }
    expect(acknowledged[acknowledged.length - 1]).toBe(20);
  });

  it('alreadyExists at init skips the transfer and keeps the existing id', async () => {
    const h = harness({
      gateway: new FakeUploadGateway({
        chunkSizeBytes: 8,
        chunkCount: 3,
        alreadyExists: true,
        existingTrackId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11',
      }),
    });

    await enqueueOne(h);
    await h.engine.pump();

    const row = (await h.queue.all())[0]!;
    expect(row.stage).toBe('duplicate');
    expect(row.trackId).toBe('0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11');
    expect(h.gateway.callsNamed('putChunk')).toEqual([]);
    expect(h.gateway.callsNamed('complete')).toEqual([]);
  });

  it('treats a duplicate found at completion as a duplicate, not a failure', async () => {
    const h = harness();
    h.gateway.failures.set(
      'complete',
      failureWithCode('duplicate_track', {
        status: 409,
        details: { existingTrackId: 'track-7' },
      }),
    );

    await enqueueOne(h);
    await h.engine.pump();

    const row = (await h.queue.all())[0]!;
    expect(row.stage).toBe('duplicate');
    expect(row.trackId).toBe('track-7');
    expect(h.failures).toEqual([]); // a duplicate is not an error to show
  });

  it('refuses a file above limits.maxUploadBytes before hashing or any request', async () => {
    const h = harness({ maxBytes: 10 });

    await enqueueOne(h);
    await h.engine.pump();

    const row = (await h.queue.all())[0]!;
    expect(row.stage).toBe('failed');
    expect(row.errorCode).toBe('payload_too_large');
    expect(h.gateway.callsNamed('open')).toEqual([]); // AC-10: no bytes leave
    expect(h.files.hashes).toBe(0);
    expect(uploadFailureMessage(h.failures[0]!.code)).toBe(
      'That file is larger than the server allows.',
    );
  });

  it('an import failure carries the contract code and its copy', async () => {
    const h = harness();
    h.gateway.importStatuses = ['running', 'failed'];

    await enqueueOne(h);
    await h.engine.pump();

    const row = (await h.queue.all())[0]!;
    expect(row.stage).toBe('failed');
    expect(row.errorCode).toBe('unsupported_codec');
    expect(uploadFailureMessage(h.failures[0]!.code)).toBe('That codec cannot be imported.');
  });

  it('does not retry a deterministic chunk rejection', async () => {
    const h = harness();
    h.gateway.failures.set(
      'putChunk:1',
      failureWithCode('conflict', {
        status: 409,
        details: { reason: 'chunk_already_stored', index: 1 },
      }),
    );

    await enqueueOne(h);
    await h.engine.pump();

    const row = (await h.queue.all())[0]!;
    expect(row.stage).toBe('failed');
    expect(row.errorCode).toBe('conflict');
    expect(h.gateway.callsNamed('putChunk').filter((call) => call.args.index === 1)).toHaveLength(1);
    expect(failureMessage(h.failures[0]!.failure!)).toBe('That upload was corrupted. Upload it again.');
  });

  it('re-creates an expired session exactly once, from chunk 0', async () => {
    const h = harness();
    h.gateway.failures.set('inspect', failureWithCode('not_found', { status: 404 }));
    h.gateway.singleShot.add('inspect');

    // The row claims a session, as a previous process would have left it.
    const queued = await enqueueOne(h);
    await h.queue.save(
      copyUploadTask(queued, {
        stage: 'uploading',
        uploadId: 'session-gone',
        chunkSizeBytes: 8,
        chunkCount: 3,
        receivedChunks: [0],
        bytesAcknowledged: 8,
      }),
      { now: h.clock.now() },
    );

    await h.engine.pump();

    expect(h.gateway.callsNamed('inspect')).toHaveLength(1);
    expect(h.gateway.callsNamed('open')).toHaveLength(1);
    const row = (await h.queue.all())[0]!;
    expect(row.stage).toBe('done');
    expect(row.uploadId).toBe('session-1');
    expect(h.gateway.sentChunks).toEqual([0, 1, 2]); // the staged bytes were gone, so 0 is re-sent
  });

  it('fails a session the server rejects twice instead of looping', async () => {
    const h = harness();
    h.gateway.failures.set('inspect', failureWithCode('not_found', { status: 404 }));
    h.gateway.failures.set('open', failureWithCode('not_found', { status: 404 }));

    const queued = await enqueueOne(h);
    await h.queue.save(copyUploadTask(queued, { stage: 'uploading', uploadId: 'session-gone' }), {
      now: h.clock.now(),
    });

    await h.engine.pump();

    const row = (await h.queue.all())[0]!;
    expect(row.stage).toBe('failed');
    expect(h.gateway.callsNamed('inspect')).toHaveLength(1);
    expect(h.gateway.callsNamed('open')).toHaveLength(1);
  });

  it('leaves an import that does not settle importing, with its id kept', async () => {
    const h = harness({ maxPolls: 2 });
    h.gateway.importStatuses = ['running', 'running', 'running'];

    await enqueueOne(h);
    await h.engine.pump();

    const row = (await h.queue.all())[0]!;
    expect(row.stage).toBe('importing');
    expect(row.importId).toBe('import-1');
    expect(h.failures).toEqual([]); // a slow worker is not a failure
  });

  it('resumes polling an import a killed process already completed, without completing again', async () => {
    const h = harness();
    h.gateway.importStatuses = ['running', 'succeeded'];

    const queued = await enqueueOne(h);
    await h.queue.save(
      copyUploadTask(queued, { stage: 'importing', importId: 'import-9', bytesAcknowledged: 20 }),
      { now: h.clock.now() },
    );

    await h.engine.pump();

    const row = (await h.queue.all())[0]!;
    expect(row.stage).toBe('done');
    expect(h.gateway.callsNamed('complete')).toEqual([]); // the import id is persisted
    expect(h.gateway.callsNamed('importState')[0]!.args.importId).toBe('import-9');
  });

  it('cancel drops the row and asks the server to discard the session', async () => {
    const h = harness();
    const queued = await enqueueOne(h);
    await h.queue.save(copyUploadTask(queued, { uploadId: 'session-1' }), { now: h.clock.now() });

    await h.engine.cancel(queued.localId);

    expect(await h.queue.all()).toEqual([]);
    expect(h.gateway.callsNamed('cancel')[0]!.args.uploadId).toBe('session-1');
  });

  it('fails a file that changed size instead of sending it', async () => {
    const h = harness();
    // The row's declared size (999) no longer matches the 20 bytes on disk.
    await h.engine.enqueue({ filePath: '/music/a.flac', filename: 'a.flac', sizeBytes: 999 });

    await h.engine.pump();

    const row = (await h.queue.all())[0]!;
    expect(row.stage).toBe('failed');
    expect(row.errorCode).toBe('file_changed');
    expect(h.gateway.callsNamed('open')).toEqual([]);
  });

  it('fails an unreadable file with the client-side code', async () => {
    const h = harness({ files: new FakeFileSource({ sizeBytes: 20, readable: false }) });

    await enqueueOne(h);
    await h.engine.pump();

    const row = (await h.queue.all())[0]!;
    expect(row.stage).toBe('failed');
    expect(row.errorCode).toBe('file_unreadable');
    expect(h.gateway.callsNamed('open')).toEqual([]);
    expect(uploadFailureMessage(h.failures[0]!.code)).toBe('That file cannot be read.');
  });

  it('works the queue two files at a time (AC-08)', async () => {
    const h = harness();
    let active = 0;
    let peak = 0;
    const hashes = h.files.sha256.bind(h.files);
    h.files.sha256 = async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active -= 1;
      return hashes();
    };

    for (let index = 0; index < 4; index += 1) await h.engine.enqueue(upload(`${index}.flac`));
    await h.engine.pump();

    expect((await h.queue.all()).every((task) => task.stage === 'done')).toBe(true);
    expect(peak).toBe(2); // not one, and not all four
  });

  it('keeps a hashing row out of the transfer until the digest is saved', async () => {
    const h = harness();
    const stages: UploadStage[] = [];
    h.engine.subscribe(() => {
      const row = h.engine.tasks[0];
      if (row) stages.push(row.stage);
    });

    await enqueueOne(h);
    await h.engine.pump();

    expect(stages).toContain('hashing');
    expect(stages.indexOf('hashing')).toBeLessThan(stages.indexOf('uploading'));
  });
});

describe('foreground notification copy', () => {
  const task = (id: number, stage: UploadStage, acknowledged: number): UploadTask => ({
    localId: id,
    filePath: `/music/${id}.flac`,
    filename: `${id}.flac`,
    sizeBytes: 100,
    openKey: `key-${id}`,
    stage,
    createdAt: Date.UTC(2026),
    updatedAt: Date.UTC(2026),
    sha256: null,
    contentType: null,
    uploadId: null,
    chunkSizeBytes: null,
    chunkCount: null,
    receivedChunks: [],
    bytesAcknowledged: acknowledged,
    importId: null,
    trackId: null,
    errorCode: null,
  });

  it('names the file position and the aggregate percentage', () => {
    expect(
      uploadNotificationLabel([
        task(1, 'done', 100),
        task(2, 'uploading', 44),
        task(3, 'queued', 0),
        task(4, 'queued', 0),
      ]),
    ).toBe('Uploading 2 of 4 · 36%');
  });

  it('a finished batch says so in two words', () => {
    expect(uploadNotificationLabel([task(1, 'done', 100)])).toBe('Uploads finished');
    expect(uploadNotificationLabel([])).toBe('Idle');
  });
});
