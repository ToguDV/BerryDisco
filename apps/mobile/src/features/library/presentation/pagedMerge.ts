/**
 * The merge rule for a cursor list, kept pure so it can be tested without a renderer.
 *
 * `appendPage` (domain) already implements "first occurrence of an id wins, server order is
 * kept, the total carries through". This module only folds the pages an infinite query holds
 * into the one list the screen renders, and turns a scroll offset into "fetch the next page".
 */

import { appendPage, emptyPage, type Paged } from '../domain/paged';

/** Folds fetched pages, in order, into one list. */
export function foldPages<T>(pages: readonly Paged<T>[], idOf: (item: T) => string): Paged<T> {
  let merged = emptyPage<T>();
  for (const page of pages) merged = appendPage(merged, page, idOf);
  return merged;
}

export type ScrollMetrics = {
  /** `contentSize.height` from the scroll event. */
  contentHeight: number;
  /** `layoutMeasurement.height` — the viewport. */
  viewportHeight: number;
  /** `contentOffset.y`. */
  offsetY: number;
};

/**
 * The Flutter client's rule: request the next page when less than
 * `apiConfig.paginationPrefetchPx` (600) of content is left below the viewport. Prefetching one
 * page early is what makes the list feel continuous; the explicit footer button is still the
 * keyboard/reduced-motion path (DESIGN.md §10 anti-pattern 9).
 */
export function isNearEnd(metrics: ScrollMetrics, prefetchPx: number): boolean {
  const extentAfter = metrics.contentHeight - metrics.offsetY - metrics.viewportHeight;
  return extentAfter < prefetchPx;
}
