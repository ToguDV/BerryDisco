/**
 * Entities the client displays.
 *
 * These are read-only projections of the server's index, never a local source of truth: fields
 * map to `components.schemas` in the contract and nothing is derived that the server did not
 * send (ADR-0007). Identity is the id; a reload returns a new object with the same id and the
 * lists rely on that.
 */

export type ArtistRef = { id: string; name: string };

export type Track = {
  id: string;
  title: string;
  artists: ArtistRef[];
  albumId: string;
  albumTitle: string;
  albumArtistId: string;
  albumArtistName: string;
  genreId: string | null;
  genreName: string | null;
  discNo: number;
  trackNo: number;
  year: number | null;
  durationMs: number;
  /** Contract enum value (`flac`, `mp3`, …), never a display label. */
  codec: string;
  container: string;
  bitrateKbps: number;
  /** `bitrateMode === 'lossless'`; the UI shows the codec, never a quality tier. */
  lossless: boolean;
  sampleRateHz: number;
  channels: number;
  fileSizeBytes: number;
  metadataConfidence: string;
  playCount: number;
  /** ISO-8601 UTC instant, or null when never played. */
  lastPlayedAt: string | null;
  /** ISO-8601 UTC instant. */
  addedAt: string;
  hasCover: boolean;
};

export type Album = {
  id: string;
  title: string;
  albumArtistId: string;
  albumArtistName: string;
  year: number | null;
  trackCount: number;
  durationMs: number;
  addedAt: string;
  hasCover: boolean;
};

export type Artist = {
  id: string;
  name: string;
  sortName: string;
  albumCount: number;
  trackCount: number;
};

export type Genre = {
  id: string;
  slug: string;
  name: string;
  trackCount: number;
};

/** One secondary line for a row: artists, joined. Never an explanation. */
export function artistLine(track: Pick<Track, 'artists'>): string {
  return track.artists.map((artist) => artist.name).join(', ');
}

/** Stable key for a query family — see `TrackQuery.cacheKey`. */
export type QueryKey = string;
