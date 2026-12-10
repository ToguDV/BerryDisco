/**
 * Cache keys for the library. One family per entity, with the track filter set encoded by the
 * domain's `trackQueryKey`, so two screens asking for the same album share one cached page.
 */

import { trackQueryKey, type TrackQuery } from '../domain/queries';

export const libraryKeys = {
  /** Every cached library page, entity and count: what a removal invalidates in one call. */
  all: () => ['library'] as const,
  tracks: (query: TrackQuery) => ['library', 'tracks', trackQueryKey(query)] as const,
  albums: () => ['library', 'albums'] as const,
  artists: () => ['library', 'artists'] as const,
  genres: () => ['library', 'genres'] as const,
  artistAlbums: (artistId: string) => ['library', 'artists', artistId, 'albums'] as const,
  album: (id: string) => ['library', 'albums', id] as const,
  artist: (id: string) => ['library', 'artists', id] as const,
  track: (id: string) => ['library', 'tracks', 'track', id] as const,
};
