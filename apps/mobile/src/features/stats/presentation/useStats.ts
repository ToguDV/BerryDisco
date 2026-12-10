/**
 * The three rankings, each with its own state.
 *
 * One section failing must not blank the others: a stats screen with two sections and one retry
 * is more useful than a full-screen error, so each query keeps its own `failure`/`retry`.
 * Nothing is fetched while the capability gate is closed — `enabled` is the gate, and the screen
 * never mounts a query it cannot answer.
 */

import { useQuery } from '@tanstack/react-query';

import { failureOf, type ApiFailure } from '@/core/errors/apiFailure';

import {
  statsRepository,
  type StatsRepository,
  type StatsWindow,
} from '../data/statsRepository';
import type { AlbumStat, ArtistStat, TrackStat } from '../domain/stats';
import { statsKeys } from './queryKeys';

export type StatsSection<T> = {
  items: readonly T[];
  loading: boolean;
  failure: ApiFailure | null;
  retry: () => void;
};

function section<T>(
  key: readonly unknown[],
  load: () => Promise<T[]>,
  enabled: boolean,
): StatsSection<T> {
  const query = useQuery<T[], ApiFailure>({ queryKey: key, queryFn: load, enabled });
  return {
    items: query.data ?? [],
    loading: enabled && query.isPending,
    failure: query.error ? failureOf(query.error) : null,
    retry: () => void query.refetch(),
  };
}

export type StatsQueries = {
  tracks: StatsSection<TrackStat>;
  albums: StatsSection<AlbumStat>;
  artists: StatsSection<ArtistStat>;
};

export function useStats(
  enabled: boolean,
  window: StatsWindow = {},
  repository: StatsRepository = statsRepository,
): StatsQueries {
  return {
    tracks: section(statsKeys.tracks(window), () => repository.tracks(window), enabled),
    albums: section(statsKeys.albums(window), () => repository.albums(window), enabled),
    artists: section(statsKeys.artists(window), () => repository.artists(window), enabled),
  };
}
