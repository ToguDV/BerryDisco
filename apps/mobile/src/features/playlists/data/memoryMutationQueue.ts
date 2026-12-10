import type { MutationQueue, PlaylistMutation, QueuedMutation } from '../domain/mutations';

/**
 * The offline queue in memory, for tests and for the host with no native SQLite driver.
 *
 * Same contract as `SqlitePlaylistMutationQueue`: one batch key, insertion order, discard only on
 * `acknowledge`. It is the implementation the replay rules are tested against (the pattern
 * `MemoryUploadQueue` established), because `expo-sqlite` needs a device.
 */
export class MemoryMutationQueue implements MutationQueue {
  private rows: QueuedMutation[] = [];
  private nextId = 1;

  constructor(initial: readonly QueuedMutation[] = []) {
    this.rows = [...initial];
    this.nextId = Math.max(0, ...initial.map((row) => row.localId)) + 1;
  }

  async enqueue(
    operation: PlaylistMutation,
    options: { newKey: () => string; now: number },
  ): Promise<QueuedMutation> {
    const openKey = this.rows.at(-1)?.batchKey;
    const row: QueuedMutation = {
      localId: this.nextId++,
      batchKey: openKey ?? options.newKey(),
      operation,
      createdAt: options.now,
    };
    this.rows.push(row);
    return row;
  }

  async pending(limit = 100): Promise<QueuedMutation[]> {
    return this.rows.slice(0, Math.max(0, limit));
  }

  async acknowledge(batchKey: string): Promise<void> {
    this.rows = this.rows.filter((row) => row.batchKey !== batchKey);
  }

  async count(): Promise<number> {
    return this.rows.length;
  }
}
