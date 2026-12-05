import { useInfiniteQuery } from '@tanstack/react-query';
import type { Track } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';

export interface TrackFeedParams {
  albumId?: string;
  artistId?: string;
  albumArtistId?: string;
  genreId?: string;
  codec?: string;
  metadataConfidence?: string;
  sort?: string;
  limit?: number;
}

export function useTrackFeed(params: TrackFeedParams, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['tracks', params],
    queryFn: ({ pageParam }) =>
      get<Page<Track>>(
        `/tracks${queryString({
          limit: params.limit ?? 100,
          sort: params.sort ?? 'title',
          cursor: pageParam || undefined,
          albumId: params.albumId,
          artistId: params.artistId,
          albumArtistId: params.albumArtistId,
          genreId: params.genreId,
          codec: params.codec,
          metadataConfidence: params.metadataConfidence,
        })}`,
      ),
    initialPageParam: '',
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled,
    staleTime: 30_000,
  });
}

export function flattenTracks(data: { pages: Page<Track>[] } | undefined): Track[] {
  return data?.pages.flatMap((page) => page.items) ?? [];
}
