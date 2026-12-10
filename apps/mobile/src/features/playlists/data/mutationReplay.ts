import type { ApiClient } from '@/api/client';
import type { components } from '@/api/schema.g';
import { api } from '@/core/services';
import { uuidv7 } from '@/core/uuid';

import {
  aliasesFromResults,
  batchOf,
  operationsOf,
  type MutationQueue,
  type MutationReplayResult,
  type PlaylistMutation,
} from '../domain/mutations';

type WireReplayResult = components['schemas']['PlaylistMutationReplayResult'];

/** What one replay attempt did, for the caller's copy and for the tests. */
export type ReplayOutcome =
  | { kind: 'empty' }
  | { kind: 'applied'; appliedCount: number; aliases: Map<string, string> }
  | { kind: 'failed'; message: string };

export type MutationReplayOptions = {
  queue: MutationQueue;
  apiClient?: ApiClient;
  /** The key of a batch is minted once, when its first operation is queued. */
  newKey?: () => string;
  now?: () => number;
};

/**
 * `POST /playlists/mutations` for one batch (ADR-0007, API.md §8.4).
 *
 * The rules the server's idempotency buys us, stated once here instead of in every screen:
 *
 * - **Replay only the head batch.** A batch's operations are ordered and a create's `clientId`
 *   alias only resolves inside its own batch, so batches never interleave.
 * - **Send the stored key, not a fresh one.** That is what makes a second delivery a replay: the
 *   server answers with the original response and applies nothing, so a client that never saw the
 *   first response cannot duplicate a playlist, a track or a reorder.
 * - **Seal the batch before the request, not after the answer.** The rows about to be sent are
 *   frozen under their key, and anything the batch did not carry — the tail past the ceiling of
 *   100, an edit made while the request was in flight — moves to a fresh key first. A key the server
 *   has stored an answer for never grows: its answer would apply the new operations not at all.
 * - **Discard only on 200, and only what was sent.** A failed attempt leaves every row queued; the
 *   next attempt sends the same bytes under the same key. A success drops exactly the rows of the
 *   request, by `localId`, so an edit that arrived mid-flight stays pending.
 * - **One attempt at a time.** A replay already in flight is returned rather than started again, so
 *   two triggers (app start and foreground) cannot double-send.
 */
export class MutationReplay {
  private readonly newKey: () => string;
  private readonly now: () => number;
  private inFlight: Promise<ReplayOutcome> | null = null;

  constructor(private readonly options: MutationReplayOptions) {
    this.newKey = options.newKey ?? (() => uuidv7());
    this.now = options.now ?? (() => Date.now());
  }

  get queue(): MutationQueue {
    return this.options.queue;
  }

  /** Appends one edit to the offline queue, joining the open batch. */
  async enqueue(operation: PlaylistMutation): Promise<void> {
    await this.options.queue.enqueue(operation, { newKey: () => this.newKey(), now: this.now() });
  }

  async pendingCount(): Promise<number> {
    return this.options.queue.count();
  }

  /** Drops the whole queue (session end); see `MutationQueue.clear`. */
  async clear(): Promise<void> {
    await this.options.queue.clear();
  }

  /** Sends the head batch once. Safe to call from several triggers: one send at a time. */
  async replay(): Promise<ReplayOutcome> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.send().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async send(): Promise<ReplayOutcome> {
    const apiClient = this.options.apiClient ?? api;
    try {
      const batch = batchOf(await this.options.queue.pending(100));
      const key = batch[0]?.batchKey;
      if (key === undefined) return { kind: 'empty' };
      const sent = batch.map((row) => row.localId);
      // Before the network call: the batch stops accepting rows and the tail moves to a fresh key,
      // so neither a mid-flight edit nor the rows past 100 can ride a key this request is about to
      // make known to the server.
      await this.options.queue.seal(key, sent, { newKey: () => this.newKey() });
      const response = await apiClient.request<WireReplayResult>('/playlists/mutations', {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: operationsOf(batch),
      });
      const result: MutationReplayResult = {
        appliedCount: response.appliedCount,
        results: (response.results ?? []).map((entry) => ({
          index: entry.index,
          type: entry.type,
          playlistId: entry.playlistId,
          clientId: entry.clientId ?? null,
          itemCount: entry.itemCount,
        })),
      };
      // Acknowledged: the rows of this request may go. Anything the server refused never reaches
      // this line, so a rejected batch stays queued under its key and is not silently lost.
      await this.options.queue.acknowledge(sent);
      return {
        kind: 'applied',
        appliedCount: result.appliedCount,
        aliases: aliasesFromResults(result.results),
      };
    } catch (error) {
      return { kind: 'failed', message: failureCodeOf(error) };
    }
  }
}

/** The error `code` when there is one, the failure kind otherwise. Never the server's prose. */
function failureCodeOf(error: unknown): string {
  if (error && typeof error === 'object' && 'kind' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    return String((error as { kind: unknown }).kind);
  }
  return 'unknown';
}
