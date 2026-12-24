import type { Track } from '@berrydisco/contracts';
import { get, queryString, type Page } from './api';

/** Query key for the representative track whose embedded cover an album list card shows. */
export function albumRepresentativeTrackKey(albumId: string): readonly unknown[] {
  return ['album-cover-track', albumId];
}

/**
 * The first track of an album, used to reach `/tracks/{id}/cover` (embedded artwork).
 * `GET /albums/{id}/cover` is enrichment-only and 404s for an album with embedded cover
 * art only (ADR-0029), so list cards resolve the album's embedded cover through a track.
 */
export async function fetchAlbumRepresentativeTrack(albumId: string): Promise<Track | null> {
  const page = await get<Page<Track>>(
    `/tracks${queryString({ albumId, limit: 1, sort: 'title' })}`,
  );
  return page.items[0] ?? null;
}
