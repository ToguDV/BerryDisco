export function streamUrl(mediaBaseUrl: string | null, trackId: string): string | null {
  return mediaBaseUrl ? `${mediaBaseUrl}/stream/${trackId}` : null;
}

export function coverUrl(mediaBaseUrl: string | null, trackId: string): string | null {
  return mediaBaseUrl ? `${mediaBaseUrl}/cover/${trackId}` : null;
}

export function artistImageUrl(mediaBaseUrl: string | null, artistId: string): string | null {
  return mediaBaseUrl ? `${mediaBaseUrl}/artist-image/${artistId}` : null;
}

export function albumCoverUrl(mediaBaseUrl: string | null, albumId: string): string | null {
  return mediaBaseUrl ? `${mediaBaseUrl}/album-cover/${albumId}` : null;
}

/**
 * Cover URL for a track: its embedded cover when present, the album's cached external cover
 * otherwise (ADR-0029). Null when neither exists, so callers fall back to the monogram.
 */
export function trackCoverUrl(
  mediaBaseUrl: string | null,
  track: { id: string; albumId: string; hasCover: boolean; hasExternalCover?: boolean },
): string | null {
  if (track.hasCover) return coverUrl(mediaBaseUrl, track.id);
  return track.hasExternalCover ? albumCoverUrl(mediaBaseUrl, track.albumId) : null;
}

export function artworkIndex(seed: string): number {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  return (hash % 6) + 1;
}

export function monogram(value: string): string {
  const first = Array.from(value.trim())[0] ?? '?';
  return first.toUpperCase();
}
