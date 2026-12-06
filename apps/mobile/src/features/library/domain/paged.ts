/**
 * One cursor page as the server returned it, plus the merge rule the client applies when
 * appending.
 *
 * The server is authoritative: an item it stops returning disappears on the next fetch, and a
 * duplicate id from an overlapping page keeps the copy already loaded (first occurrence wins) so
 * a page boundary cannot mutate a row the user is looking at (ADR-0007).
 */
export type Paged<T> = {
  items: T[];
  /** Opaque cursor for the next page; null on the last page. */
  nextCursor: string | null;
  /** Present only where the contract includes it (albums, artists). */
  total?: number | null;
};

export const emptyPage = <T,>(): Paged<T> => ({ items: [], nextCursor: null, total: null });

export function pageHasMore<T>(page: Paged<T>): boolean {
  return page.nextCursor !== null;
}

export function appendPage<T>(
  current: Paged<T>,
  next: Paged<T>,
  idOf: (item: T) => string,
): Paged<T> {
  const merged = new Map<string, T>();
  for (const item of current.items) merged.set(idOf(item), item);
  for (const item of next.items) {
    if (!merged.has(idOf(item))) merged.set(idOf(item), item);
  }
  return {
    items: [...merged.values()],
    nextCursor: next.nextCursor,
    total: next.total ?? current.total ?? null,
  };
}
