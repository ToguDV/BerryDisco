/**
 * The ports the download engine needs.
 *
 * Two boundaries, both injected, and both exist so the engine is testable without a device:
 *
 * * `DownloadStore` — the persisted rows (`queued|downloading|ready|failed`). The device adapter
 *   is SQLite (`data/sqliteDownloadStore.ts`); the tests use `MemoryDownloadStore`, and a process
 *   kill is modelled as a new engine over the same store instance, which is what durability buys.
 * * `DownloadTransport` — bytes to a local file, and a local file to nothing. The device adapter
 *   writes under the app's document directory; the tests hand back a `file://` URI.
 *
 * The engine itself is UI-free and HTTP-free: it sequences the state machine, enforces the
 * storage budget and never invents metadata.
 */

import type { DownloadMetadata, DownloadRecord } from './downloadTask';

export type DownloadStore = {
  /** Every row, oldest first. */
  all(): Promise<DownloadRecord[]>;
  get(trackId: string): Promise<DownloadRecord | null>;
  /** Upserts by `track_id`; returns the stored row. */
  save(record: DownloadRecord): Promise<DownloadRecord>;
  /** Drops the row. The caller has already deleted the file. */
  remove(trackId: string): Promise<void>;
};

export type DownloadedFile = {
  localUri: string;
  sizeBytes: number;
};

export type DownloadTransport = {
  /** Fetches `GET /tracks/{id}/download` into a local file and reports where it landed. */
  fetch(target: DownloadMetadata): Promise<DownloadedFile>;
  /** Deletes a local file. A file that is already gone is not an error. */
  delete(localUri: string): Promise<void>;
  /**
   * Whether the file at `localUri` is still on disk. Optional: a transport that cannot ask
   * (a test fake) leaves the check to the caller, which then trusts the row as before.
   */
  exists?(localUri: string): boolean | Promise<boolean>;
};
