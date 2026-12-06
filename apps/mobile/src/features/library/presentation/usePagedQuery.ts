/**
 * One cursor list, as every browse screen needs it.
 *
 * This is the React Native port of the Flutter `PagedController` + `BrowseList`. TanStack owns
 * the page cache; this hook adds the four rules the screens rely on:
 *
 * 1. **The first page is the state.** Loading, failure and empty are the query's own states, not
 *    booleans a screen keeps beside it — so an empty page is empty, never an error (AC-16).
 * 2. **An append keeps the loaded rows.** A failed `fetchNextPage` leaves `data` untouched and
 *    the cursor in place; the failure is exposed as `loadMoreFailure` and the footer offers a
 *    retry, because losing a half-read library is worse than a banner (DESIGN.md P3).
 * 3. **The cursor is the server's.** `nextCursor === null` is the last page; nothing constructs
 *    or persists a cursor.
 * 4. **Pull-to-refresh resets.** `refresh()` drops the pages and fetches page one again, instead
 *    of re-reading every loaded page.
 *
 * The merge itself is pure and lives in `pagedMerge.ts`.
 */

import { useInfiniteQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useCallback } from 'react';

import { failureOf, type ApiFailure } from '@/core/errors/apiFailure';

import type { Paged } from '../domain/paged';
import { foldPages } from './pagedMerge';

export type PagedQuery<T> = {
  /** The merged, de-duplicated rows in server order. */
  items: readonly T[];
  /** Present only where the contract includes it (albums, artists). */
  total: number | null;
  /** First page in flight and nothing on screen yet. */
  loading: boolean;
  /** The first page failed; there are no rows to keep. */
  failure: ApiFailure | null;
  /** An append failed; `items` and the cursor stay as they were. */
  loadMoreFailure: ApiFailure | null;
  loadingMore: boolean;
  hasMore: boolean;
  loadMore: () => void;
  /** Pull-to-refresh and "Retry" on the first page: discard the pages, fetch page one. */
  refresh: () => Promise<void>;
  /** Re-reads the pages already loaded; the footer's retry after a failed append. */
  refetch: () => Promise<void>;
};

export function usePagedQuery<T>(
  key: QueryKey,
  fetchPage: (cursor: string | null) => Promise<Paged<T>>,
  idOf: (item: T) => string,
): PagedQuery<T> {
  const queryClient = useQueryClient();
  const query = useInfiniteQuery<Paged<T>, ApiFailure, Paged<T>, QueryKey, string | null>({
    queryKey: key,
    initialPageParam: null,
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    select: (data) => foldPages(data.pages, idOf),
  });

  const hasData = query.data !== undefined;
  const failure = !hasData && query.error ? failureOf(query.error) : null;
  const loadMoreFailure = hasData && query.error ? failureOf(query.error) : null;

  const loadMore = useCallback(() => {
    if (!query.hasNextPage || query.isFetchingNextPage) return;
    // The rejection is a state the screen renders (`loadMoreFailure`); it is not an unhandled
    // promise on a button press.
    void query.fetchNextPage().catch(() => undefined);
  }, [query.hasNextPage, query.isFetchingNextPage, query.fetchNextPage]);

  const refresh = useCallback(async () => {
    await queryClient.resetQueries({ queryKey: key });
    // `resetQueries` refetches active queries; the observer is active while the screen is mounted.
  }, [key, queryClient]);

  const refetch = useCallback(async () => {
    await query.refetch();
  }, [query.refetch]);

  return {
    items: query.data?.items ?? [],
    total: query.data?.total ?? null,
    loading: query.isPending,
    failure,
    loadMoreFailure,
    loadingMore: query.isFetchingNextPage,
    hasMore: query.hasNextPage,
    loadMore,
    refresh,
    refetch,
  };
}
