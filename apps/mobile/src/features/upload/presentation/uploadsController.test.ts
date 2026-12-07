import type { AudioPicker } from '@/features/upload/domain/audioPicker';
import { CodecAllowList } from '@/features/upload/domain/codecAllowList';
import type { NewUpload, UploadStage, UploadTask } from '@/features/upload/domain/uploadTask';
import {
  createUploadsController,
  maxPassesPerPump,
  type UploadsController,
  type UploadsEngine,
} from '@/features/upload/presentation/uploadsController';

/**
 * The controller owns one rule no screen can own: a `pump()` is a drain, and it keeps going
 * while the queue is still moving.
 *
 * The engine is faked, not driven through SQLite and a socket: which rows a pass moves is the
 * input here, and the real engine's own rules are asserted in `domain/` (TESTING.md §8).
 */

function task(id: number, stage: UploadStage, acknowledged = 0): UploadTask {
  return {
    localId: id,
    filePath: `/music/${id}.flac`,
    filename: `${id}.flac`,
    sizeBytes: 100,
    openKey: `open-${id}`,
    stage,
    createdAt: Date.UTC(2026, 11, 5, 12),
    updatedAt: Date.UTC(2026, 11, 5, 12),
    sha256: null,
    contentType: 'audio/flac',
    uploadId: stage === 'uploading' || stage === 'importing' ? `session-${id}` : null,
    chunkSizeBytes: stage === 'uploading' || stage === 'importing' ? 100 : null,
    chunkCount: stage === 'uploading' || stage === 'importing' ? 1 : null,
    receivedChunks: [],
    bytesAcknowledged: acknowledged,
    importId: null,
    trackId: null,
    errorCode: null,
  };
}

/** A scripted queue: `step` is what one pass does to the rows. */
class FakeEngine implements UploadsEngine {
  rows: readonly UploadTask[];
  pumps = 0;
  step: (rows: readonly UploadTask[], pass: number) => readonly UploadTask[] = (rows) => rows;

  private readonly listeners = new Set<() => void>();

  constructor(rows: readonly UploadTask[]) {
    this.rows = rows;
  }

  get tasks(): readonly UploadTask[] {
    return this.rows;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async pump(): Promise<void> {
    this.pumps += 1;
    this.rows = this.step(this.rows, this.pumps);
    for (const listener of this.listeners) listener();
  }

  async enqueue(upload: NewUpload): Promise<UploadTask> {
    const row = task(this.rows.length + 1, 'queued');
    this.rows = [...this.rows, { ...row, filePath: upload.filePath, filename: upload.filename }];
    return this.rows[this.rows.length - 1]!;
  }

  async cancel(localId: number): Promise<void> {
    this.rows = this.rows.filter((row) => row.localId !== localId);
  }

  async retry(localId: number): Promise<void> {
    this.rows = this.rows.map((row) =>
      row.localId === localId ? { ...row, stage: 'queued', errorCode: null } : row,
    );
  }

  async cancelAll(): Promise<number> {
    return 0;
  }
}

const picker: AudioPicker = { pickAudioFiles: async () => [] };
const allowList = new CodecAllowList();

function controllerWith(engine: FakeEngine): UploadsController {
  return createUploadsController({ engine, picker, allowList });
}

describe('uploadsController pump', () => {
  it('drains a folder import while each pass moves the queue, without a second tap', async () => {
    const engine = new FakeEngine([task(1, 'queued'), task(2, 'queued'), task(3, 'queued')]);
    // One file per pass, which is what a two-at-a-time transfer of three files looks like.
    engine.step = (rows) => {
      const next = rows.findIndex((row) => row.stage !== 'done');
      if (next < 0) return rows;
      return rows.map((row, position) =>
        position === next ? { ...row, stage: 'done', bytesAcknowledged: row.sizeBytes } : row,
      );
    };
    const controller = controllerWith(engine);

    await controller.pump();

    expect(engine.pumps).toBe(3);
    expect(controller.getSnapshot().tasks.every((row) => row.stage === 'done')).toBe(true);
    expect(controller.getSnapshot().pending).toBe(0);
    expect(controller.getSnapshot().working).toBe(false);
  });

  it('stops when a pass leaves the rows where they were, like a 429 that re-queued the file', async () => {
    // The engine puts a rate-limited row back to `queued` with the same acknowledged bytes, so
    // the pass moved nothing; asking again immediately would be the same request.
    const engine = new FakeEngine([task(1, 'queued')]);
    const controller = controllerWith(engine);

    await controller.pump();

    expect(engine.pumps).toBe(1);
  });

  it('stops at the pass cap when every pass moves but the queue never empties', async () => {
    const engine = new FakeEngine([task(1, 'uploading')]);
    const workingDuringPass: boolean[] = [];
    // The engine step runs inside pump(), after the controller exists: a holder keeps the
    // reference assignment const-correct without reading it before initialisation.
    const holder: { controller?: UploadsController } = {};
    engine.step = (rows) => {
      workingDuringPass.push(holder.controller?.getSnapshot().working ?? false);
      return rows.map((row) => ({ ...row, bytesAcknowledged: row.bytesAcknowledged + 1 }));
    };
    const controller = controllerWith(engine);
    holder.controller = controller;

    await controller.pump();

    expect(engine.pumps).toBe(maxPassesPerPump);
    // The guard is held across the extra passes, so the sheet never reads "idle" mid-drain.
    expect(workingDuringPass).toHaveLength(maxPassesPerPump);
    expect(workingDuringPass.every(Boolean)).toBe(true);
    expect(controller.getSnapshot().working).toBe(false);
  });

  it('ignores a concurrent pump instead of starting a parallel drain', async () => {
    const engine = new FakeEngine([task(1, 'uploading')]);
    engine.step = (rows) => rows.map((row) => ({ ...row, bytesAcknowledged: row.bytesAcknowledged + 1 }));
    const controller = controllerWith(engine);

    await Promise.all([controller.pump(), controller.pump()]);

    expect(engine.pumps).toBe(maxPassesPerPump);
  });
});
