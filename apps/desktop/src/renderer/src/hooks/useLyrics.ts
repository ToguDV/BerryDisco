import { useRef } from 'react';
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import type { TrackLyrics } from '@berrydisco/contracts';
import { get, request } from '../lib/api';
import { canViewLyrics } from '../lib/capabilities';
import { QueryError } from '../lib/errors';
import { lyricsErrorReason, nextLyricsPoll, type LyricsPollWindow } from '../lib/lyrics';
import { useSessionState } from '../lib/session';

function isPendingError(error: unknown): boolean {
  return error instanceof QueryError && lyricsErrorReason(error) === 'lyrics_pending';
}

export interface UseLyricsResult {
  enabled: boolean;
  query: UseQueryResult<TrackLyrics, QueryError>;
}

/**
 * Lyrics for one track (ADR-0032). Enabled only while `/server/info` advertises both the
 * `lyrics` capability and `features.lyrics`; the query is the prefetch on play, so the Now
 * Playing overlay has the row by the time it opens. A `lyrics_pending` 404 polls every 1.5 s for
 * a bounded window while the worker fetches the row; the cache is immutable (staleTime Infinity)
 * because the server owns it and a manual refresh replaces it explicitly.
 */
export function useLyrics(trackId: string | null): UseLyricsResult {
  const session = useSessionState();
  const enabled = Boolean(trackId) && canViewLyrics(session?.serverInfo ?? undefined);
  const windowRef = useRef<LyricsPollWindow | null>(null);
  const query = useQuery<TrackLyrics, QueryError>({
    queryKey: ['lyrics', trackId],
    enabled,
    staleTime: Infinity,
    gcTime: 10 * 60_000,
    retry: false,
    queryFn: () => get<TrackLyrics>(`/tracks/${trackId}/lyrics`),
    refetchInterval: (current) => {
      const decision = nextLyricsPoll({
        pending: isPendingError(current.state.error),
        trackId: trackId ?? '',
        window: windowRef.current,
        now: Date.now(),
      });
      windowRef.current = decision.window;
      return decision.intervalMs;
    },
  });
  return { enabled, query };
}

/** Manual refresh: `POST /tracks/{id}/lyrics/refresh`, then the query cache takes the answer. */
export function useRefreshLyrics(
  trackId: string | null,
): UseMutationResult<TrackLyrics, QueryError, void> {
  const queryClient = useQueryClient();
  return useMutation<TrackLyrics, QueryError, void>({
    mutationFn: () => request<TrackLyrics>('POST', `/tracks/${trackId}/lyrics/refresh`),
    onSuccess: (data) => {
      queryClient.setQueryData(['lyrics', trackId], data);
    },
    onError: () => {
      // The refresh recorded an attempt on the server; re-read the cache-derived state.
      void queryClient.invalidateQueries({ queryKey: ['lyrics', trackId] });
    },
  });
}
