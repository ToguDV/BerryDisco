import type { QueryClient } from '@tanstack/react-query';

/**
 * Prefixes an import can change. Every cache derived from the library lives here, including
 * the Home/For You aggregates (`['home', …]`, `['foryou', …]`) and the recommendation lists
 * (`['rec-discovery']`, `['rec-forgotten']`): a 60 s `staleTime` on those surfaces must not
 * hide a newly imported track or album. `session`, `uploads` and `album-cover` are excluded
 * on purpose — the upload drawer is fed by deltas, the session by its own change stream and
 * cover bytes are ETag-cached per album.
 */
export const LIBRARY_QUERY_KEYS: readonly unknown[][] = [
  ['tracks'],
  ['albums'],
  ['album'],
  ['album-tracks'],
  ['artists'],
  ['artist'],
  ['artist-albums'],
  ['genres'],
  ['collections'],
  ['server-stats'],
  ['stats'],
  ['home'],
  ['foryou'],
  ['rec-discovery'],
  ['rec-forgotten'],
  ['search'],
];

/**
 * Playlist mutations change the playlist lists, a detail/items page when one is open, and
 * Home's "Made for you" smart-playlist rail. `['playlists']` is always invalidated first so
 * existing callers/tests keep seeing that exact prefix.
 */
export function invalidatePlaylistQueries(
  queryClient: QueryClient,
  playlistId?: string,
): void {
  if (playlistId) {
    void queryClient.invalidateQueries({ queryKey: ['playlists'] });
    void queryClient.invalidateQueries({ queryKey: ['playlist', playlistId] });
    void queryClient.invalidateQueries({ queryKey: ['playlist-items', playlistId] });
  } else {
    void queryClient.invalidateQueries({ queryKey: ['playlists'] });
    void queryClient.invalidateQueries({ queryKey: ['playlist'] });
    void queryClient.invalidateQueries({ queryKey: ['playlist-items'] });
  }
  void queryClient.invalidateQueries({ queryKey: ['home'] });
}

export function invalidateLibraryQueries(queryClient: QueryClient): void {
  for (const key of LIBRARY_QUERY_KEYS) {
    void queryClient.invalidateQueries({ queryKey: key });
  }
}
