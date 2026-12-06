import type { UploadRow, UploadsDelta, UploadsSnapshot } from '@berrydisco/contracts';

/**
 * The renderer's copy of the upload queue, as a pure reducer.
 *
 * Main sends deltas (`UploadsDelta`): a revision, the rows that changed and tombstones
 * for the rows that disappeared. This module is the only place that turns them into the
 * array the drawer renders, so every rule the queue obeys is testable without React,
 * without a window and without an engine.
 *
 * The four things it encodes:
 *
 *  - A revision is a version, not a hint. Applying `rev <= state.rev` twice is a no-op,
 *    and a jump of more than one means a delta was missed: the caller resyncs from
 *    `uploads.list()` instead of inventing the rows in between (ADR-0007).
 *  - An upsert replaces in place. Array position is the row's age, and rows never
 *    reorder after creation (`design/DESIGN.md` §5.3); the list is virtualised by index
 *    (ADR-0017), so a reorder is a visible jump, not a cosmetic one.
 *  - A `removed` id is dropped. That is the whole point of the tombstone: the renderer
 *    may only show rows main still has.
 *  - Nothing here invents a row or a status. The renderer applies what it is given,
 *    which is what makes the server authoritative (AGENTS.md §2.2).
 */

export interface UploadsCacheState {
  /** The last revision applied. `-1` means "no snapshot yet": nothing to compare against. */
  readonly rev: number;
  readonly rows: UploadRow[];
}

/** Before the first `uploads.list()`. A snapshot at `rev: 0` beats it. */
export const NO_UPLOADS_CACHE: UploadsCacheState = { rev: -1, rows: [] };

export type UploadsDeltaResult =
  /** Applied: `state` is the new cache. */
  | { readonly kind: 'applied'; readonly state: UploadsCacheState }
  /** Already seen (or older): `state` is unchanged, and nothing should re-render. */
  | { readonly kind: 'stale'; readonly state: UploadsCacheState }
  /** A revision was missed: `state` is unchanged and the caller must resync. */
  | { readonly kind: 'gap'; readonly state: UploadsCacheState };

/**
 * One delta, applied.
 *
 * The returned `rows` keeps its identity when the delta carried nothing (see
 * `UploadsDeltaResult`): React and the query cache then have nothing to compare, which
 * is what lets a 500-row queue that is not moving cost zero renders.
 */
export function applyUploadsDelta(
  state: UploadsCacheState,
  delta: UploadsDelta,
): UploadsDeltaResult {
  // Duplicate or out-of-order. Deliberately not applied: replaying an old delta would
  // resurrect a row status main has already moved past.
  if (delta.rev <= state.rev) return { kind: 'stale', state };
  // A hole. The rows in between are unknown, and guessing them is what ADR-0007 forbids.
  if (delta.rev > state.rev + 1) return { kind: 'gap', state };

  if (delta.upserts.length === 0 && delta.removed.length === 0) {
    // The revision advances, the array does not: the next delta must still be `rev + 1`.
    return { kind: 'applied', state: { rev: delta.rev, rows: state.rows } };
  }

  // Last write wins for a repeated id inside one delta, which is what a coalescing
  // engine produces when a row changed twice inside one 180 ms window. A tombstone for
  // an id the same delta upserts is a contradiction; the removal wins, because showing a
  // row main has dropped is the one mistake the renderer cannot make (ADR-0007).
  const gone = new Set(delta.removed);
  const pending = new Map<string, UploadRow>();
  for (const row of delta.upserts) {
    if (!gone.has(row.id)) pending.set(row.id, row);
  }

  const rows: UploadRow[] = [];
  let changed = false;
  for (const row of state.rows) {
    if (gone.has(row.id)) {
      changed = true;
      continue;
    }
    const replacement = pending.get(row.id);
    if (replacement === undefined) {
      rows.push(row);
      continue;
    }
    pending.delete(row.id);
    rows.push(replacement);
    if (replacement !== row) changed = true;
  }
  // A row we have never seen is appended, in the order main created it.
  for (const row of delta.upserts) {
    if (!pending.delete(row.id)) continue;
    rows.push(row);
    changed = true;
  }

  if (!changed) return { kind: 'applied', state: { rev: delta.rev, rows: state.rows } };
  return { kind: 'applied', state: { rev: delta.rev, rows } };
}

/**
 * The full list, adopted as-is.
 *
 * This is the resync path and the mount path: a renderer that starts in the middle of a
 * long upload is correct from this one call. A snapshot older than what is already in
 * the cache is ignored, so a resync response that lands after a delta cannot roll the
 * queue backwards.
 */
export function applyUploadsSnapshot(
  state: UploadsCacheState,
  snapshot: UploadsSnapshot,
): UploadsCacheState {
  if (snapshot.rev <= state.rev) return state;
  return { rev: snapshot.rev, rows: snapshot.rows };
}
