/**
 * Row selection for the desktop tables, as a pure model.
 *
 * Selection is separate from focus (`DESIGN.md` §6.3): focus is where the keyboard is, selection
 * is what a bulk action applies to. The set holds track ids, never indexes — an index means the
 * row after the next page is appended, and a delete must not miss a row because a page landed.
 */
export type Selection = ReadonlySet<string>;

/** Additive selection: `Ctrl/Cmd+click` and `Ctrl/Cmd+A` only ever add, so a stray click cannot
 * drop a row the user already picked before confirming a removal. Clicking a selected row again
 * removes it, which is the one gesture every file list agrees on. */
export function toggleSelection(current: Selection, id: string): Set<string> {
  const next = new Set(current);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function selectAll(ids: readonly string[]): Set<string> {
  return new Set(ids);
}

/**
 * Drop ids that are no longer on screen: after a delete, or after a filter change that removed
 * them. Keeping them would silently widen the next removal to rows the user cannot see.
 */
export function pruneSelection(current: Selection, visible: readonly string[]): Set<string> {
  const alive = new Set(visible);
  const next = new Set<string>();
  for (const id of current) if (alive.has(id)) next.add(id);
  return next;
}

export function sameSelection(left: Selection, right: Selection): boolean {
  if (left.size !== right.size) return false;
  for (const id of left) if (!right.has(id)) return false;
  return true;
}
