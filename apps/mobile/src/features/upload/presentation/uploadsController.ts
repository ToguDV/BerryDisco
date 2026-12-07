import type { AudioPicker } from '../domain/audioPicker';
import type { CodecAllowList } from '../domain/codecAllowList';
import type { UploadEngine } from '../domain/uploadEngine';
import { isTerminalStage, type NewUpload, type UploadTask } from '../domain/uploadTask';

/** What the sheet renders: the rows plus whether a pass is running. */
export type UploadsSnapshot = {
  tasks: readonly UploadTask[];
  working: boolean;
};

/** The snapshot plus the four derived numbers the sheet draws. */
export type UploadsSummary = UploadsSnapshot & {
  pending: number;
  done: number;
  duplicates: number;
  failed: number;
  /** Files a stop would actually stop: not finished, not already importing. */
  stoppable: number;
  /** Aggregate acknowledged bytes over expected bytes (AC-08: ±2 % of the truth). */
  progress: number;
};

/** Aggregate acknowledged bytes over expected bytes, clamped to 0–1. Pure, so it is tested. */
export function summarizeUploads(tasks: readonly UploadTask[], working: boolean): UploadsSummary {
  let expected = 0;
  let acknowledged = 0;
  let pending = 0;
  let done = 0;
  let duplicates = 0;
  let failed = 0;
  let stoppable = 0;

  for (const task of tasks) {
    expected += Math.max(0, task.sizeBytes);
    const finished = task.stage === 'done' || task.stage === 'duplicate';
    // A finished row counts in full; a failed one only for the bytes the server acknowledged,
    // so the bar never claims progress that was rejected.
    acknowledged += finished
      ? Math.max(0, task.sizeBytes)
      : Math.min(Math.max(0, task.bytesAcknowledged), Math.max(0, task.sizeBytes));
    if (!isTerminalStage(task.stage)) pending += 1;
    if (task.stage === 'done') done += 1;
    if (task.stage === 'duplicate') duplicates += 1;
    if (task.stage === 'failed') failed += 1;
    // The engine's own rule (`cancelAll` leaves `importing` alone, because those bytes are on
    // the server and the import is queued), so the label and the rows cannot disagree.
    if (!isTerminalStage(task.stage) && task.stage !== 'importing') stoppable += 1;
  }

  return {
    tasks,
    working,
    pending,
    done,
    duplicates,
    failed,
    stoppable,
    progress: expected <= 0 ? 0 : Math.min(1, Math.max(0, acknowledged / expected)),
  };
}

/**
 * What the sheet talks to: a snapshot it subscribes to, and the verbs on the engine.
 *
 * The sheet never opens a session, holds a transfer or reads the queue: everything it shows is
 * the persisted state, so closing the sheet changes nothing about the upload. This interface is
 * also the seam the sheet test injects a fake into.
 */
export type UploadsController = {
  readonly allowList: CodecAllowList;
  getSnapshot(): UploadsSummary;
  subscribe(listener: () => void): () => void;
  /**
   * Works the queue until it stops moving or `maxPassesPerPump` is reached. Re-entrant calls are
   * ignored, not queued.
   */
  pump(): Promise<void>;
  /** Adds files to the queue and starts transferring them. */
  enqueue(files: readonly NewUpload[]): Promise<void>;
  cancel(localId: number): Promise<void>;
  retry(localId: number): Promise<void>;
  /** Stops the whole queue and returns how many rows it stopped. Does not pump afterwards. */
  cancelAll(): Promise<number>;
  /** Opens the device dialog; returns what it chose, unfiltered. */
  pickFiles(): Promise<NewUpload[]>;
};

export type CreateUploadsControllerDeps = {
  engine: UploadsEngine;
  picker: AudioPicker;
  allowList: CodecAllowList;
};

/**
 * The engine verbs the controller drives.
 *
 * `UploadEngine` satisfies it and a fake engine in a test is cheap to write; the controller does
 * not need the state machine, only the queue it can read, the pass it can run and the verbs the
 * sheet offers.
 */
export type UploadsEngine = Pick<
  UploadEngine,
  'tasks' | 'subscribe' | 'pump' | 'enqueue' | 'cancel' | 'retry' | 'cancelAll'
>;

/**
 * How many passes one `pump()` may run.
 *
 * One pass transfers two files and stops, so a folder import would otherwise wait for the user
 * to re-open the sheet, and a file the server answered `429` to would wait forever. A pass that
 * changed nothing ends the call; the cap is what keeps a server that always says "later" from
 * spinning this loop.
 */
export const maxPassesPerPump = 20;

/**
 * What a pass can move: acknowledged bytes, and the stage of every row.
 *
 * Comparing before and after is how "still making progress" is decided without asking the
 * engine for a counter it does not keep. A pass that fails a row changes its stage, which is
 * progress; a pass that leaves every row where it was is not, and the drain stops there.
 */
function progressOf(tasks: readonly UploadTask[]): { bytes: number; stages: string } {
  let bytes = 0;
  let stages = '';
  for (const task of tasks) {
    bytes += Math.max(0, task.bytesAcknowledged);
    stages += `${task.localId}:${task.stage};`;
  }
  return { bytes, stages };
}

/**
 * Runs the queue outside any screen.
 *
 * It is the app's upload owner the way `playback.ts` is the player's: one per process, pumping
 * the queue when asked and surviving navigation, rotation and rebuilds, because none of them
 * owns a transfer. The engine owns the state machine; this owns the two facts a screen needs —
 * the rows and whether a pass is running — and re-entrancy around `pump`.
 *
 * A `pump()` is a drain, not a single pass: as long as rows are pending and the last pass moved
 * a byte or a stage, the next pass runs in the same call. The sheet mounting is no longer what
 * keeps a folder import — or a file the server rate-limited — moving.
 */
export function createUploadsController(deps: CreateUploadsControllerDeps): UploadsController {
  const { engine, picker, allowList } = deps;
  const listeners = new Set<() => void>();

  let working = false;
  let snapshot = summarizeUploads(engine.tasks, working);
  let pumping = false;

  const rebuild = (): void => {
    snapshot = summarizeUploads(engine.tasks, working);
  };
  const notify = (): void => {
    rebuild();
    for (const listener of listeners) listener();
  };

  engine.subscribe(notify);

  const setWorking = (next: boolean): void => {
    working = next;
    notify();
  };

  const pump = async (): Promise<void> => {
    // The guard is held for the whole drain, not one pass: a second caller (a re-mounted sheet,
    // the boot pump) joins the drain in progress instead of starting a parallel one, and
    // `working` stays true across the extra passes so the sheet cannot claim it is idle.
    if (pumping) return;
    pumping = true;
    setWorking(true);
    try {
      for (let pass = 0; pass < maxPassesPerPump; pass += 1) {
        const before = progressOf(engine.tasks);
        await engine.pump();
        const after = progressOf(engine.tasks);
        // Nothing left to do, or the pass changed nothing: another pass would be the same
        // request against the same answer.
        if (!engine.tasks.some((task) => !isTerminalStage(task.stage))) return;
        if (before.bytes === after.bytes && before.stages === after.stages) return;
      }
    } finally {
      pumping = false;
      setWorking(false);
    }
  };

  return {
    allowList,
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    pump,
    async enqueue(files) {
      for (const file of files) await engine.enqueue(file);
      await pump();
    },
    async cancel(localId) {
      await engine.cancel(localId);
      await pump();
    },
    async retry(localId) {
      await engine.retry(localId);
      await pump();
    },
    cancelAll: () => engine.cancelAll(),
    pickFiles: () => picker.pickAudioFiles(),
  };
}
