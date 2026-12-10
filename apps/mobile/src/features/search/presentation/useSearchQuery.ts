/**
 * One search request, owned by TanStack.
 *
 * `useDeferredValue` keeps typing responsive without a timer: React renders the field from the
 * immediate value and the query from the deferred one. It is a transition hint, not a debounce
 * — on an idle renderer it settles on each keystroke, so fast typing can still issue one
 * request per settled keystroke (bounded by the server's rate limit); what it removes is the
 * render blocking on each one. `keepPreviousData` keeps the last answered page on screen
 * while the next query is in flight, instead of flashing the skeleton list per keystroke.
 * No `useEffect` is involved in fetching — the rule in `AGENTS.md` §5 — and `enabled` is the
 * whole gate: an unsearchable query is not a request.
 */

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useDeferredValue } from 'react';

import { failureOf, type ApiFailure } from '@/core/errors/apiFailure';

import { searchRepository, type SearchRepository } from '../data/searchRepository';
import {
  SEARCH_TYPES,
  isSearchable,
  normaliseSearchQuery,
  type SearchResults,
} from '../domain/searchResults';
import { searchKeys } from './queryKeys';

export type SearchQuery = {
  /** The last answered page, or undefined before the first answer. */
  results: SearchResults | undefined;
  /** A request for the current text is in flight and nothing is on screen yet. */
  loading: boolean;
  failure: ApiFailure | null;
  retry: () => void;
  /** The normalised text this hook asked about; the screen shows results for it, not for `raw`. */
  query: string;
  /** False while the text is shorter than the trigram threshold: the screen shows the idle state. */
  searchable: boolean;
};

export function useSearchQuery(
  raw: string,
  options: { enabled: boolean; repository?: SearchRepository } = { enabled: true },
): SearchQuery {
  const deferred = useDeferredValue(raw);
  const query = normaliseSearchQuery(deferred);
  const searchable = isSearchable(query);
  const enabled = options.enabled && searchable;
  const repository = options.repository ?? searchRepository;

  const result = useQuery<SearchResults, ApiFailure>({
    queryKey: searchKeys.results(query, SEARCH_TYPES),
    queryFn: () => repository.search({ query, types: SEARCH_TYPES }),
    enabled,
    // Ranks move as the library changes, and a stale search is worse than one extra request.
    staleTime: 0,
    placeholderData: keepPreviousData,
  });

  return {
    results: result.data,
    loading: enabled && result.isPending,
    failure: result.error ? failureOf(result.error) : null,
    retry: () => void result.refetch(),
    query,
    searchable,
  };
}
