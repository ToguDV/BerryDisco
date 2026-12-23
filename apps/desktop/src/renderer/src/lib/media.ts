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
