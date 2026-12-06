/**
 * A track query, matching the contract's filter and sort vocabulary exactly. Equality matters:
 * it is the TanStack Query key, so two screens asking for the same album share one cached page.
 */
export type TrackQuery = {
  albumId?: string;
  artistId?: string;
  albumArtistId?: string;
  genreId?: string;
  /** Contract enum value (`flac`, `mp3`, …), not a display label. */
  codec?: string;
  /** Contract sort syntax: `title`, `-addedAt`, … */
  sort?: string;
};

export const trackQuery = {
  all: (): TrackQuery => ({}),
  album: (albumId: string): TrackQuery => ({ albumId }),
  artist: (artistId: string): TrackQuery => ({ artistId }),
  genre: (genreId: string): TrackQuery => ({ genreId }),
};

/** Stable key for the query cache and the network call. */
export function trackQueryKey(query: TrackQuery): string {
  return [
    `album=${query.albumId ?? ''}`,
    `artist=${query.artistId ?? ''}`,
    `albumArtist=${query.albumArtistId ?? ''}`,
    `genre=${query.genreId ?? ''}`,
    `codec=${query.codec ?? ''}`,
    `sort=${query.sort ?? ''}`,
  ].join('&');
}
