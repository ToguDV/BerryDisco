import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { CodecAllowList } from '@/features/upload/domain/codecAllowList';
import type { NewUpload, UploadStage, UploadTask } from '@/features/upload/domain/uploadTask';
import {
  summarizeUploads,
  type UploadsController,
  type UploadsSummary,
} from '@/features/upload/presentation/uploadsController';
import { UploadSheet } from '@/features/upload/presentation/UploadSheet';

// `lucide-react-native` ships ESM behind its `react-native` export condition and the repo's jest
// config does not transform node_modules, so the icon table is stubbed here. The sheet is
// exercised for layout and behaviour, not for SVG path data.
jest.mock('lucide-react-native', () => {
  const Glyph = () => null;
  const target: Record<string, unknown> = { __esModule: true };
  return new Proxy(target, {
    get: (source, property) =>
      property in source ? source[property as string] : Glyph,
  });
});

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

/**
 * Ported from `test/features/upload/upload_sheet_test.dart`.
 *
 * The sheet consumes the controller's snapshot and nothing else: one row per queue row, the
 * shared copy for a failure, and the controller's own cancel/retry/cancelAll.
 */

function task(options: {
  id: number;
  stage: UploadStage;
  filename?: string;
  sizeBytes?: number;
  acknowledged?: number;
  errorCode?: string | null;
}): UploadTask {
  return {
    localId: options.id,
    filePath: `/tmp/${options.filename ?? 'Xtal.flac'}`,
    filename: options.filename ?? 'Xtal.flac',
    sizeBytes: options.sizeBytes ?? 30_015_488,
    openKey: `open-${options.id}`,
    stage: options.stage,
    createdAt: Date.UTC(2026, 11, 5, 12),
    updatedAt: Date.UTC(2026, 11, 5, 12),
    sha256: null,
    contentType: null,
    uploadId: null,
    chunkSizeBytes: null,
    chunkCount: null,
    receivedChunks: [],
    bytesAcknowledged: options.acknowledged ?? 0,
    importId: null,
    trackId: null,
    errorCode: options.errorCode ?? null,
  };
}

class FakeUploadsController implements UploadsController {
  readonly allowList = new CodecAllowList();
  pickedFiles: NewUpload[] = [];

  pumps = 0;
  cancelAlls = 0;
  readonly cancelled: number[] = [];
  readonly retried: number[] = [];
  readonly enqueued: NewUpload[][] = [];

  private snapshot: UploadsSummary;
  private readonly listeners = new Set<() => void>();

  constructor(tasks: UploadTask[], working = false) {
    this.snapshot = summarizeUploads(tasks, working);
  }

  getSnapshot = (): UploadsSummary => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  set(tasks: UploadTask[], working = false): void {
    this.snapshot = summarizeUploads(tasks, working);
    for (const listener of this.listeners) listener();
  }

  async pump(): Promise<void> {
    this.pumps += 1;
  }

  async enqueue(files: readonly NewUpload[]): Promise<void> {
    this.enqueued.push([...files]);
  }

  async cancel(localId: number): Promise<void> {
    this.cancelled.push(localId);
  }

  async retry(localId: number): Promise<void> {
    this.retried.push(localId);
  }

  /** The engine deletes the rows it stopped; the fake does the same, so the receipt can show. */
  async cancelAll(): Promise<number> {
    this.cancelAlls += 1;
    const stopped = this.snapshot.stoppable;
    this.set([]);
    return stopped;
  }

  async pickFiles(): Promise<NewUpload[]> {
    return this.pickedFiles;
  }
}

describe('UploadSheet', () => {
  it('an empty queue offers the picker and says nothing else', async () => {
    const controller = new FakeUploadsController([]);
    const view = await render(<UploadSheet controller={controller} />);

    expect(view.getByText('No uploads')).toBeTruthy();
    // One primary action on the surface: the header's picker. The empty state carries copy only.
    expect(view.getAllByText('Choose files')).toHaveLength(1);
    expect(controller.pumps).toBe(1); // one pass on mount, not one per render
  });

  it('shows the stage the queue persisted, per file', async () => {
    const controller = new FakeUploadsController(
      [
        task({ id: 1, stage: 'uploading', acknowledged: 12_582_912 }),
        task({ id: 2, stage: 'duplicate', filename: 'Ageispolis.flac' }),
        task({ id: 3, stage: 'done', filename: 'Ptolemy.flac' }),
        task({ id: 4, stage: 'importing', filename: 'Heliosphan.flac' }),
      ],
      true,
    );
    const view = await render(<UploadSheet controller={controller} />);

    // 12 582 912 of 30 015 488 bytes acknowledged: the percentage comes from acknowledged
    // chunks, not from bytes written to a socket.
    expect(view.getByText('Uploading 42 %')).toBeTruthy();
    expect(view.getByText('Already in library')).toBeTruthy();
    expect(view.getByText('Added')).toBeTruthy();
    expect(view.getByText('Importing')).toBeTruthy();
    expect(view.getAllByText('28.6 MB')).toHaveLength(4);
  });

  it('offers no stop control when nothing is stoppable', async () => {
    const controller = new FakeUploadsController([
      // Importing is left alone by `cancelAll`, so it is not offered as stoppable.
      task({ id: 1, stage: 'importing' }),
      task({ id: 2, stage: 'done', filename: 'Ptolemy.flac' }),
    ]);
    const view = await render(<UploadSheet controller={controller} />);

    expect(view.queryByText(/Stop/)).toBeNull();
  });

  it('stops the queue by count and leaves a single line', async () => {
    const controller = new FakeUploadsController(
      [
        task({ id: 1, stage: 'queued' }),
        task({ id: 2, stage: 'hashing', filename: 'Ageispolis.flac' }),
        task({ id: 3, stage: 'importing', filename: 'Heliosphan.flac' }),
      ],
      true,
    );
    const view = await render(<UploadSheet controller={controller} />);

    // Two rows are stoppable; the importing one is not, and the label says so.
    expect(view.getByText('Stop 2 uploads')).toBeTruthy();

    await fireEvent.press(view.getByText('Stop 2 uploads'));

    await waitFor(() => expect(view.getByText('Stopped 2 uploads')).toBeTruthy());
    expect(controller.cancelAlls).toBe(1);
    expect(view.queryByText('Stop 2 uploads')).toBeNull();
    // One line, not a report: no per-file row survives the tap.
    expect(view.queryByText('Checking')).toBeNull();
    // The queue is empty, so the sheet is back to its own empty state under the receipt.
    expect(view.getByText('No uploads')).toBeTruthy();
  });

  it('counts a stopped single file in the singular', async () => {
    const controller = new FakeUploadsController([task({ id: 1, stage: 'uploading' })], true);
    const view = await render(<UploadSheet controller={controller} />);

    expect(view.getByText('Stop 1 upload')).toBeTruthy();
    await fireEvent.press(view.getByText('Stop 1 upload'));

    await waitFor(() => expect(view.getByText('Stopped 1 upload')).toBeTruthy());
  });

  it('uses the shared copy for a failure and offers retry only there', async () => {
    const controller = new FakeUploadsController([
      task({ id: 9, stage: 'failed', errorCode: 'unsupported_codec' }),
      task({ id: 10, stage: 'failed', filename: 'B.flac', errorCode: 'file_changed' }),
      task({ id: 11, stage: 'uploading', filename: 'C.flac', acknowledged: 1_000 }),
    ]);
    const view = await render(<UploadSheet controller={controller} />);

    expect(view.getByText('That codec cannot be imported.')).toBeTruthy();
    expect(view.getByText('That file changed. Add it again.')).toBeTruthy();
    expect(view.getAllByLabelText('Retry')).toHaveLength(2);

    await fireEvent.press(view.getAllByLabelText('Retry')[0]!);
    expect(controller.retried).toEqual([9]);
  });

  it('cancels an open row and never a finished one', async () => {
    const controller = new FakeUploadsController([
      task({ id: 1, stage: 'hashing' }),
      task({ id: 2, stage: 'done', filename: 'Ptolemy.flac' }),
    ]);
    const view = await render(<UploadSheet controller={controller} />);

    expect(view.getByText('Checking')).toBeTruthy();
    expect(view.getAllByLabelText('Cancel')).toHaveLength(1);

    await fireEvent.press(view.getByLabelText('Cancel'));
    expect(controller.cancelled).toEqual([1]);
  });

  it('hands picked files to the controller, not to the engine', async () => {
    const controller = new FakeUploadsController([]);
    controller.pickedFiles = [
      { filePath: '/tmp/a.flac', filename: 'a.flac', sizeBytes: 10 },
      { filePath: '/tmp/b.mp3', filename: 'b.mp3', sizeBytes: 20 },
    ];
    const view = await render(<UploadSheet controller={controller} />);

    await fireEvent.press(view.getByTestId('choose-files'));

    await waitFor(() => expect(controller.enqueued).toHaveLength(1));
    expect(controller.enqueued[0]!.map((file) => file.filename)).toEqual(['a.flac', 'b.mp3']);
  });

  it('shows one count line for a pick with refused files, no row each', async () => {
    const controller = new FakeUploadsController([]);
    controller.pickedFiles = [
      { filePath: '/tmp/a.flac', filename: 'a.flac', sizeBytes: 10 },
      { filePath: '/tmp/x.wma', filename: 'x.wma', sizeBytes: 10 },
      { filePath: '/tmp/y.ape', filename: 'y.ape', sizeBytes: 10 },
      { filePath: '/tmp/z.dsf', filename: 'z.dsf', sizeBytes: 10 },
      // Not audio: ignored, never counted and never announced.
      { filePath: '/tmp/cover.jpg', filename: 'cover.jpg', sizeBytes: 10 },
    ];
    const view = await render(<UploadSheet controller={controller} />);

    await fireEvent.press(view.getByTestId('choose-files'));

    await waitFor(() => expect(view.getByText('3 files skipped')).toBeTruthy());
    expect(controller.enqueued).toHaveLength(1);
    expect(controller.enqueued[0]!.map((file) => file.filename)).toEqual(['a.flac']);
  });

  it('queues nothing and says so once when a pick has nothing supported', async () => {
    const controller = new FakeUploadsController([]);
    controller.pickedFiles = [
      { filePath: '/tmp/x.wma', filename: 'x.wma', sizeBytes: 10 },
      { filePath: '/tmp/y.ape', filename: 'y.ape', sizeBytes: 10 },
    ];
    const view = await render(<UploadSheet controller={controller} />);

    await fireEvent.press(view.getByTestId('choose-files'));

    await waitFor(() => expect(view.getByText('2 files skipped')).toBeTruthy());
    expect(controller.enqueued).toEqual([]);
    expect(view.queryByText('That codec cannot be imported.')).toBeNull();
  });

  it('closes through the Close control when the route wires one', async () => {
    const controller = new FakeUploadsController([]);
    const close = jest.fn();
    const view = await render(<UploadSheet controller={controller} onClose={close} />);

    await fireEvent.press(view.getByLabelText('Close'));

    expect(close).toHaveBeenCalledTimes(1);
  });
});
