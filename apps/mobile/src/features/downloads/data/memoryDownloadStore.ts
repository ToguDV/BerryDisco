/**
 * The download rows in memory.
 *
 * Used by the state-machine, eviction and offline-playback tests. The SQLite adapter implements
 * the same port on a device; a process kill is modelled here as a **new engine over the same
 * store instance**, which is exactly the durability the real table buys.
 */

import type { DownloadStore } from '../domain/downloadPorts';
import type { DownloadRecord } from '../domain/downloadTask';

export class MemoryDownloadStore implements DownloadStore {
  private readonly rows = new Map<string, DownloadRecord>();

  constructor(initial: readonly DownloadRecord[] = []) {
    for (const record of initial) this.rows.set(record.trackId, { ...record });
  }

  async all(): Promise<DownloadRecord[]> {
    return [...this.rows.values()]
      .sort((left, right) => left.createdAt - right.createdAt)
      .map((record) => ({ ...record }));
  }

  async get(trackId: string): Promise<DownloadRecord | null> {
    const record = this.rows.get(trackId);
    return record ? { ...record } : null;
  }

  async save(record: DownloadRecord): Promise<DownloadRecord> {
    this.rows.set(record.trackId, { ...record });
    return { ...record };
  }

  async remove(trackId: string): Promise<void> {
    this.rows.delete(trackId);
  }
}
