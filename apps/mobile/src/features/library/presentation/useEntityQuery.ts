/**
 * One entity read (an album, an artist, a track), as a screen consumes it.
 *
 * Same state vocabulary as `usePagedQuery`: the query's own states, a normalised `ApiFailure`,
 * and a `retry` that re-runs the read. No `useEffect`: TanStack owns the fetch.
 */

import { useQuery, type QueryKey } from '@tanstack/react-query';
import { useCallback } from 'react';

import { failureOf, type ApiFailure } from '@/core/errors/apiFailure';

export type EntityQuery<T> = {
  data: T | undefined;
  loading: boolean;
  failure: ApiFailure | null;
  retry: () => void;
};

export function useEntityQuery<T>(key: QueryKey, load: () => Promise<T>): EntityQuery<T> {
  const query = useQuery<T, ApiFailure>({ queryKey: key, queryFn: load });
  const retry = useCallback(() => {
    void query.refetch();
  }, [query.refetch]);
  return {
    data: query.data,
    loading: query.isPending,
    failure: query.error ? failureOf(query.error) : null,
    retry,
  };
}
