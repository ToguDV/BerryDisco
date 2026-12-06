/**
 * Drag-to-reorder arithmetic, without a gesture, a list or a server.
 *
 * The contract takes the **whole** new order (`PATCH /playlists/{id}/items`, a permutation of the
 * item ids), so a drag is two pure steps: decide the final index, then move the entry and
 * renumber `position` from 0. Keeping both here means the drag handler has no arithmetic to get
 * wrong and the rollback path is a saved array, not a diff.
 *
 * Index vocabulary: `from` is the row's index before the drag; `to` is the index it should end up
 * at in the *resulting* list (0..length-1). The screen derives `to` from the handle's vertical
 * offset, `Math.round(dy / rowHeight) + from`.
 */

import type { PlaylistEntry } from '../domain/entities';

export function clampIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  if (index < 0) return 0;
  if (index > length - 1) return length - 1;
  return index;
}

/** The index a row dragged from `from` to `to` lands on, clamped to the list. */
export function targetIndex(from: number, to: number, length: number): number {
  if (length <= 0) return 0;
  return clampIndex(to, length);
}

/** A new array with the entry at `from` moved to final index `to`. Pure: no mutation. */
export function moveEntry<T>(items: readonly T[], from: number, to: number): T[] {
  if (items.length === 0) return [...items];
  const start = clampIndex(from, items.length);
  const target = clampIndex(to, items.length);
  if (start === target) return [...items];
  const next = [...items];
  const [moved] = next.splice(start, 1);
  if (moved === undefined) return [...items];
  next.splice(target, 0, moved);
  return next;
}

/** `position` is the server's ordering field; it stays contiguous from zero after every move. */
export function renumber(entries: readonly PlaylistEntry[]): PlaylistEntry[] {
  return entries.map((entry, position) => ({ ...entry, position }));
}

/** The optimistic order for a drag: moved, then renumbered. */
export function reorderEntries(
  entries: readonly PlaylistEntry[],
  from: number,
  to: number,
): PlaylistEntry[] {
  return renumber(moveEntry(entries, from, targetIndex(from, to, entries.length)));
}

/** The one request a reorder sends: every item id, in the new order. */
export function permutationOf(entries: readonly PlaylistEntry[]): string[] {
  return entries.map((entry) => entry.itemId);
}

/**
 * Turn a drag distance into a final index. The handle's `dy` is the only input, so a release
 * never needs the gesture's start row to be recalculated.
 */
export function draggedIndex(from: number, dy: number, rowHeight: number, length: number): number {
  if (rowHeight <= 0) return clampIndex(from, length);
  return targetIndex(from, from + Math.round(dy / rowHeight), length);
}
