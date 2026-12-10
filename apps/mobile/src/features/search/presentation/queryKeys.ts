/**
 * Cache keys for the search field. One family, one entry per normalised query, because the
 * server's ranking is a pure function of `(query, types, limit)`: two mounts of the tab with the
 * same text share one cached answer.
 */

import type { SearchType } from '../domain/searchResults';

export const searchKeys = {
  all: () => ['search'] as const,
  results: (query: string, types: readonly SearchType[]) =>
    ['search', 'results', query, types.join(',')] as const,
};
