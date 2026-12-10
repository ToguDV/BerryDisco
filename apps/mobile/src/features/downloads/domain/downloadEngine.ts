/**
 * The download engine: the state machine, in order, over injected ports.
 *
 * Rules it owns, and nothing else does:
 *
 * 1. **One attempt at a time.** Downloads are serial on purpose: a phone on 4G downloading five
 *    FLACs in parallel finishes none of them sooner and starves the player's stream.
 * 2. **A failure is a row, not an exception.** `keepOffline` resolves once every queued row has
 *    reached `ready` or `failed`; the screen reads the rows and offers a retry per row.
 * 3. **The budget is enforced after every batch**, with the currently playing track pinned: an
 *    explicit download may be evicted, but never the thing the user is listening to.
 * 4. **Nothing is invented.** The metadata on a row is the server's, captured when the user asked
 *    for the download; the engine never fills a missing field.
 */

import { failureOf } from '@/core/errors/apiFailure';

import {
  failDownload,
  finishDownload,
  markDownloadPlayed,
  newDownload,
  retryDownload,
  startDownload,
  type DownloadMetadata,
  type DownloadRecord,
} from './downloadTask';
import type { DownloadStore, DownloadTransport } from './downloadPorts';
import { planEviction } from './eviction';

export type DownloadEngineDeps = {
  store: DownloadStore;
  transport: DownloadTransport;
  /** Storage the download list may occupy; 0 disables eviction. */
  budgetBytes: number;
  now?: () => number;
};

/** One contract-shaped code for a failed attempt; the screen translates it. */
function errorCodeOf(error: unknown): string {
  const failure = failureOf(error);
  if (failure.kind === 'network') return 'network';
  if (failure.kind === 'server') return failure.code ?? `http_${failure.status}`;
  return 'file_unreadable';
}

export class DownloadEngine {
  private readonly store: DownloadStore;
  private readonly transport: DownloadTransport;
  private readonly budgetBytes: number;
  private readonly now: () => number;
  /**
   * The tail of the drain queue. A pass runs to completion before the next one reads the store,
   * so a caller that queues rows during someone else's pass still gets its own pass afterwards.
   */
  private draining: Promise<void> = Promise.resolve();
  /** The track the player is using; eviction never touches it. */
  private playingTrackId: string | null = null;

  constructor(deps: DownloadEngineDeps) {
    this.store = deps.store;
    this.transport = deps.transport;
    this.budgetBytes = deps.budgetBytes;
    this.now = deps.now ?? (() => Date.now());
  }

  /** The offline manager's list, oldest download first. */
  async list(): Promise<DownloadRecord[]> {
    return this.store.all();
  }

  /** The row for one track, or null. The player asks this before it builds a source. */
  async get(trackId: string): Promise<DownloadRecord | null> {
    return this.store.get(trackId);
  }

  /**
   * Marks tracks for offline use and downloads them.
   *
   * An existing `ready` or in-flight row is left alone: tapping `Keep offline` twice cannot
   * produce a second file or a second request. A `failed` row is retried, because the user asked
   * again.
   */
  async keepOffline(targets: readonly DownloadMetadata[]): Promise<DownloadRecord[]> {
    for (const target of targets) {
      const existing = await this.store.get(target.trackId);
      if (existing && existing.stage !== 'failed') continue;
      const record = existing
        ? retryDownload(existing, this.now())
        : newDownload(target, this.now());
      await this.store.save(record);
    }
    await this.drain();
    return this.store.all();
  }

  /**
   * Downloads every `queued` row, oldest first, then enforces the budget.
   *
   * Passes are chained rather than skipped: a call that arrives while a pass is running waits for
   * it and then reads the store again. Returning early instead would leave the rows the caller
   * just queued in `queued` after `keepOffline` has resolved, with nothing to pick them up — the
   * offline manager draws `ready` and `failed` rows only, so they would simply not appear.
   */
  drain(): Promise<void> {
    const pass = this.draining.then(() => this.runPass());
    // The chain never rejects: one failed pass must not cancel the pass queued behind it. The
    // caller of the failed pass still sees the rejection through `pass`.
    this.draining = pass.then(
      () => undefined,
      () => undefined,
    );
    return pass;
  }

  private async runPass(): Promise<void> {
    const queued = (await this.store.all())
      .filter((record) => record.stage === 'queued')
      .sort((left, right) => left.createdAt - right.createdAt);
    for (const record of queued) {
      await this.attempt(record);
    }
    await this.enforceBudget();
  }

  private async attempt(record: DownloadRecord): Promise<DownloadRecord> {
    const started = startDownload(record, this.now());
    await this.store.save(started);
    try {
      const file = await this.transport.fetch(started);
      const finished = finishDownload(started, { ...file, now: this.now() });
      return this.store.save(finished);
    } catch (error) {
      const failed = failDownload(started, {
        errorCode: errorCodeOf(error),
        now: this.now(),
      });
      return this.store.save(failed);
    }
  }

  /**
   * Deletes the local file and the row.
   *
   * The order matters: the file goes first, so a crash between the two leaves a row whose
   * `localUri` no longer resolves — which the player reads as "not downloaded" — rather than a
   * stranded file nothing references.
   */
  async remove(trackId: string): Promise<void> {
    const record = await this.store.get(trackId);
    if (record?.localUri) await this.transport.delete(record.localUri);
    await this.store.remove(trackId);
  }

  /** Deletes every downloaded track of one album, file first, then row (`remove` per row). */
  async removeAlbum(albumId: string): Promise<void> {
    const rows = (await this.store.all()).filter((record) => record.albumId === albumId);
    for (const row of rows) {
      if (row.localUri) await this.transport.delete(row.localUri);
      await this.store.remove(row.trackId);
    }
  }

  /** Records that the local file played. Eviction orders on it. */
  async markPlayed(trackId: string): Promise<void> {
    const record = await this.store.get(trackId);
    if (!record) return;
    await this.store.save(markDownloadPlayed(record, this.now()));
  }

  /** Tells eviction which track the player currently holds. */
  setPlayingTrack(trackId: string | null): void {
    this.playingTrackId = trackId;
  }

  /** Evicts least-recently-used downloads until the budget fits. Returns the evicted ids. */
  async enforceBudget(): Promise<string[]> {
    const records = await this.store.all();
    const plan = planEviction(records, {
      budgetBytes: this.budgetBytes,
      pinnedTrackIds: this.playingTrackId ? [this.playingTrackId] : [],
    });
    for (const trackId of plan.evict) {
      const record = records.find((candidate) => candidate.trackId === trackId);
      if (record?.localUri) await this.transport.delete(record.localUri);
      await this.store.remove(trackId);
    }
    return plan.evict;
  }
}
