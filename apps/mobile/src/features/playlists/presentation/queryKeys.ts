/** Cache keys for playlists and collections. One family, so one invalidation refreshes a write. */

export const playlistsKeys = {
  all: () => ['playlists'] as const,
  list: () => ['playlists', 'list'] as const,
  collections: () => ['playlists', 'collections'] as const,
  detail: (id: string) => ['playlists', 'detail', id] as const,
  entries: (id: string) => ['playlists', 'entries', id] as const,
  collectionTracks: (id: string) => ['playlists', 'collections', id, 'tracks'] as const,
};
