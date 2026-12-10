/**
 * Playlist reads and the three optimistic item writes.
 *
 * The rules, ported from the Flutter `PlaylistEntriesController`:
 *
 * 1. **The first page is the state.** Loading, failure and empty are the query's states.
 * 2. **A reorder is optimistic and rolls back** (AC-28): the new order is written to the cache,
 *    one request carries the whole permutation, and a failure puts the previous array back and
 *    hands the reason to the one failure surface. Nothing is left half-moved.
 * 3. **A removal is optimistic and rolls back** the same way; a successful write refreshes the
 *    summary, because the count and the duration changed.
 * 4. **An add is not optimistic.** The server assigns item ids, and inventing one would break the
 *    permutation a later drag sends — so the row waits for the server.
 */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { failureOf, type ApiFailure } from '@/core/errors/apiFailure';
import { useFailureSurface } from '@/core/errors/failureSurface';

import type { PlaylistEntry, PlaylistSummary } from '../domain/entities';
import type { PlaylistsRepository } from '../data/playlistsApiRepository';
import { playlistsRepository } from '../data/playlistService';
import { permutationOf, reorderEntries } from './reorder';
import { playlistsKeys } from './queryKeys';

export type PlaylistDetailState = {
  playlist: PlaylistSummary | undefined;
  loading: boolean;
  failure: ApiFailure | null;
  retry: () => void;
};

export function usePlaylistDetail(
  playlistId: string,
  repository: PlaylistsRepository = playlistsRepository,
): PlaylistDetailState {
  const query = useQuery<PlaylistSummary, ApiFailure>({
    queryKey: playlistsKeys.detail(playlistId),
    queryFn: () => repository.playlist(playlistId),
  });
  const retry = useCallback(() => {
    void query.refetch();
  }, [query.refetch]);
  return {
    playlist: query.data,
    loading: query.isPending,
    failure: query.error ? failureOf(query.error) : null,
    retry,
  };
}

export type PlaylistEntriesState = {
  entries: readonly PlaylistEntry[];
  loading: boolean;
  failure: ApiFailure | null;
  retry: () => void;
  reorder: (from: number, to: number) => Promise<void>;
  remove: (itemId: string) => Promise<void>;
  addTracks: (trackIds: readonly string[]) => Promise<boolean>;
};

export function usePlaylistEntries(
  playlistId: string,
  repository: PlaylistsRepository = playlistsRepository,
): PlaylistEntriesState {
  const queryClient = useQueryClient();
  const key = playlistsKeys.entries(playlistId);
  const showFailure = useFailureSurface((state) => state.show);
  const query = useQuery<PlaylistEntry[], ApiFailure>({
    queryKey: key,
    queryFn: () => repository.entries(playlistId),
  });

  const refreshSummary = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: playlistsKeys.list() });
    void queryClient.invalidateQueries({ queryKey: playlistsKeys.detail(playlistId) });
  }, [playlistId, queryClient]);

  const retry = useCallback(() => {
    void query.refetch();
  }, [query.refetch]);

  const reorder = useCallback(
    async (from: number, to: number) => {
      const current = queryClient.getQueryData<PlaylistEntry[]>(key);
      if (!current || current.length === 0) return;
      const next = reorderEntries(current, from, to);
      const order = permutationOf(next);
      if (order.join('|') === permutationOf(current).join('|')) return;
      queryClient.setQueryData(key, next);
      try {
        await repository.reorder(playlistId, order);
        refreshSummary();
      } catch (error) {
        // The previous array, not a re-derivation: a concurrent refetch cannot leave a half move.
        queryClient.setQueryData(key, current);
        showFailure(failureOf(error));
      }
    },
    [key, playlistId, queryClient, refreshSummary, repository, showFailure],
  );

  const remove = useCallback(
    async (itemId: string) => {
      const current = queryClient.getQueryData<PlaylistEntry[]>(key);
      if (!current) return;
      const next = current
        .filter((entry) => entry.itemId !== itemId)
        .map((entry, position) => ({ ...entry, position }));
      if (next.length === current.length) return;
      queryClient.setQueryData(key, next);
      try {
        await repository.removeItem(playlistId, itemId);
        refreshSummary();
      } catch (error) {
        queryClient.setQueryData(key, current);
        showFailure(failureOf(error));
      }
    },
    [key, playlistId, queryClient, refreshSummary, repository, showFailure],
  );

  const addTracks = useCallback(
    async (trackIds: readonly string[]) => {
      if (trackIds.length === 0) return false;
      try {
        await repository.addTracks(playlistId, trackIds);
        await queryClient.invalidateQueries({ queryKey: key });
        refreshSummary();
        return true;
      } catch (error) {
        showFailure(failureOf(error));
        return false;
      }
    },
    [key, playlistId, queryClient, refreshSummary, repository, showFailure],
  );

  return {
    entries: query.data ?? [],
    loading: query.isPending,
    failure: query.error ? failureOf(query.error) : null,
    retry,
    reorder,
    remove,
    addTracks,
  };
}
