import type { ApiFailure } from '@/core/errors/apiFailure';

/**
 * The offline playlist queue, as data.
 *
 * `ARCHITECTURE.md` §9 says writes are online-only in the MVP with one M3 exception: "a persisted,
 * idempotent mutation queue for playlist edits only (replay-safe thanks to `Idempotency-Key`)". This
 * module is the client half of that exception, and it states the three rules the screens and the
 * replay both rely on:
 *
 * 1. **One batch, one key — and the key freezes when the batch is sent.** Queued operations below
 *    the contract's ceiling (100) form one batch and share one `Idempotency-Key`, minted when the
 *    *first* operation is queued. The key is stored with the rows, so a replay after a process
 *    kill sends the same key with the same body — which is exactly the case
 *    `POST /playlists/mutations` answers with its stored response and `Idempotent-Replay: true`. A
 *    second attempt therefore cannot apply anything twice. Because of that, a row may only join an
 *    *open* batch: once a batch has been sent it is sealed, and an edit made after the send starts
 *    gets a fresh key (`MutationQueue.seal`), or it would ride a key the server already knows and
 *    be answered with the stored response — applied nothing, dropped silently.
 * 2. **Discard only on acknowledgement, and only what was sent.** Rows leave the queue when the
 *    server answered 200, addressed by `localId` — never by batch key and never on a send. A
 *    response lost in flight leaves the batch queued under the same key, and the next replay is a
 *    no-op on the server.
 * 3. **The queue is ordered and bounded.** Operations replay in the order they were made (API.md
 *    §8.4: the batch is atomic and applies in array order), and a batch is never more than 100
 *    operations: rows past the ceiling are sealed into the next batch by `MutationQueue.seal` and
 *    stay queued for the next replay, so a long offline session replays in batches instead of
 *    being refused with a 400 — and the acknowledgement of the first 100 cannot take the tail with
 *    it.
 *
 * What is *not* queued, and why: a create names no server id yet, so it would need an alias table
 * and an overlay of pending playlists for the list and the detail route to agree with it, and a
 * rename returns the updated playlist as its response — the screen renders that answer, so it has
 * to exist. Both stay online-only, where the failure banner already says the server is
 * unreachable (`ADR-0007`'s "rejected with a clear state and a Retry action").
 */

/** The operations of `POST /playlists/mutations` this client queues, in the contract's shape. */
export type PlaylistMutation =
  | { type: 'patch_playlist'; playlistId: string; patch: { name?: string } }
  | { type: 'add_items'; playlistId: string; trackIds: string[]; position?: number }
  | { type: 'replace_items'; playlistId: string; itemIds: string[] }
  | { type: 'remove_item'; playlistId: string; itemId: string }
  | { type: 'delete_playlist'; playlistId: string };

/** One queued row: the operation, the batch key it belongs to, and its durable id. */
export type QueuedMutation = {
  localId: number;
  /** `Idempotency-Key` of the batch this row belongs to. Stable for the batch's whole life. */
  batchKey: string;
  operation: PlaylistMutation;
  createdAt: number;
};

/** What the replay answered, per operation, in request order (API.md §8.4). */
export type MutationReplayResult = {
  appliedCount: number;
  results: {
    index: number;
    type: string;
    playlistId: string;
    clientId: string | null;
    itemCount: number;
  }[];
};

/** The durable store. One implementation is SQLite (`sqliteMutationQueue.ts`), one is memory. */
export interface MutationQueue {
  /**
   * Appends an operation to the open batch, or starts a batch with `newKey`. A sealed batch is
   * closed: the row starts a new one, because a key that has been sent cannot accept a new body.
   */
  enqueue(
    operation: PlaylistMutation,
    options: { newKey: () => string; now: number },
  ): Promise<QueuedMutation>;
  /** Rows in insertion order, at most `limit`. */
  pending(limit?: number): Promise<QueuedMutation[]>;
  /**
   * Freezes the batch about to be sent: the rows in `sent` are sealed under `batchKey`, and any row
   * of that batch that is *not* in `sent` — the tail past the ceiling, an edit that arrived while a
   * previous attempt was in flight — is moved to a fresh key minted by `newKey`, still unsealed.
   * Returns how many rows moved. Called before the request goes out, so the body cannot grow
   * between the decision to send and the send itself.
   */
  seal(
    batchKey: string,
    sent: readonly number[],
    options: { newKey: () => string },
  ): Promise<number>;
  /** Drops exactly the rows the server acknowledged, by `localId`. Never a batch key. */
  acknowledge(localIds: readonly number[]): Promise<void>;
  /**
   * Drops every row, sealed or not. Session end only: the rows name one server's playlist
   * ids, so carrying them into another origin's session would replay foreign edits there
   * (and, the head batch being unanswerable, block that queue behind them for ever).
   */
  clear(): Promise<void>;
  /** How many rows are waiting, for the settings line and for tests. */
  count(): Promise<number>;
}

/**
 * The head batch: the oldest key and the rows that share it, up to the contract's ceiling of 100.
 * A batch is never merged with a newer one, because the server applies operations in array order
 * and one batch is one transaction.
 */
export function batchOf(rows: readonly QueuedMutation[], limit = 100): QueuedMutation[] {
  const first = rows[0];
  if (!first) return [];
  const max = Math.min(limit, 100);
  const batch: QueuedMutation[] = [];
  for (const row of rows) {
    if (row.batchKey !== first.batchKey) break;
    if (batch.length >= max) break;
    batch.push(row);
  }
  return batch;
}

type WireMutation =
  | { type: 'patch_playlist'; playlistId: string; playlist: { name?: string } }
  | { type: 'add_items'; playlistId: string; trackIds: string[]; position?: number }
  | { type: 'replace_items'; playlistId: string; itemIds: string[] }
  | { type: 'remove_item'; playlistId: string; itemId: string }
  | { type: 'delete_playlist'; playlistId: string };

/** The request body for a batch: `{operations}` in queue order, exactly as the contract wants it. */
export function operationsOf(batch: readonly QueuedMutation[]): { operations: WireMutation[] } {
  return { operations: batch.map((row) => toWireOperation(row.operation)) };
}

/**
 * The domain operation to the contract's body. A rename nests its patch under `playlist`, because
 * the operation reuses `PlaylistPatch` (API.md §8.4); every other operation is flat.
 */
export function toWireOperation(operation: PlaylistMutation): WireMutation {
  switch (operation.type) {
    case 'patch_playlist':
      return { type: 'patch_playlist', playlistId: operation.playlistId, playlist: operation.patch };
    case 'add_items':
      return {
        type: 'add_items',
        playlistId: operation.playlistId,
        trackIds: [...operation.trackIds],
        ...(operation.position === undefined ? {} : { position: operation.position }),
      };
    case 'replace_items':
      return {
        type: 'replace_items',
        playlistId: operation.playlistId,
        itemIds: [...operation.itemIds],
      };
    case 'remove_item':
      return { type: 'remove_item', playlistId: operation.playlistId, itemId: operation.itemId };
    case 'delete_playlist':
      return { type: 'delete_playlist', playlistId: operation.playlistId };
  }
}

/**
 * The alias table a replay builds: `clientId` → server `playlistId`. Empty for this client today
 * (it queues no creates), kept because the response carries the mapping and the next operation of a
 * batch may name it.
 */
export function aliasesFromResults(results: MutationReplayResult['results']): Map<string, string> {
  const aliases = new Map<string, string>();
  for (const result of results) {
    if (result.clientId) aliases.set(result.clientId, result.playlistId);
  }
  return aliases;
}

/**
 * Whether a failure means "the server never saw it", which is the only case worth queueing.
 *
 * A validation or conflict answer is the server refusing the edit, and queueing it would replay
 * the same refusal forever. Only a transport failure — or `service_unavailable`, the one transient
 * code that already means "retryable" (`apiFailure.ts`) — means the edit may still land later.
 */
export function shouldQueueOffline(failure: ApiFailure): boolean {
  if (failure.kind === 'network') return true;
  return failure.kind === 'server' && failure.code === 'service_unavailable';
}
