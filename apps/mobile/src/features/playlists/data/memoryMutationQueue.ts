import type { MutationQueue, PlaylistMutation, QueuedMutation } from '../domain/mutations';

/**
 * The offline queue in memory, for tests and for the host with no native SQLite driver.
 *
 * Same contract as `SqlitePlaylistMutationQueue`: one open batch key, insertion order, sealed before
 * a send, discarded by `localId` only after the server acknowledged it. It is the implementation the
 * replay rules are tested against (the pattern `MemoryUploadQueue` established), because
 * `expo-sqlite` needs a device.
 */
export class MemoryMutationQueue implements MutationQueue {
  private rows: QueuedMutation[] = [];
  private nextId = 1;
  /** Keys that have been sent: a row may not join one, because the server stores its answer. */
  private readonly sealed = new Set<string>();

  constructor(initial: readonly QueuedMutation[] = []) {
    this.rows = [...initial];
    this.nextId = Math.max(0, ...initial.map((row) => row.localId)) + 1;
  }

  async enqueue(
    operation: PlaylistMutation,
    options: { newKey: () => string; now: number },
  ): Promise<QueuedMutation> {
    const openKey = this.rows.at(-1)?.batchKey;
    const batchKey = openKey !== undefined && !this.sealed.has(openKey) ? openKey : options.newKey();
    const row: QueuedMutation = {
      localId: this.nextId++,
      batchKey,
      operation,
      createdAt: options.now,
    };
    this.rows.push(row);
    return row;
  }

  async pending(limit = 100): Promise<QueuedMutation[]> {
    return this.rows.slice(0, Math.max(0, limit));
  }

  async seal(
    batchKey: string,
    sent: readonly number[],
    options: { newKey: () => string },
  ): Promise<number> {
    this.sealed.add(batchKey);
    const sentIds = new Set(sent);
    const tail = this.rows.filter((row) => row.batchKey === batchKey && !sentIds.has(row.localId));
    if (tail.length === 0) return 0;
    const freshKey = options.newKey();
    this.rows = this.rows.map((row) =>
      row.batchKey === batchKey && !sentIds.has(row.localId) ? { ...row, batchKey: freshKey } : row,
    );
    return tail.length;
  }

  async acknowledge(localIds: readonly number[]): Promise<void> {
    const drop = new Set(localIds);
    this.rows = this.rows.filter((row) => !drop.has(row.localId));
  }

  async clear(): Promise<void> {
    this.rows = [];
    this.sealed.clear();
  }

  async count(): Promise<number> {
    return this.rows.length;
  }
}
