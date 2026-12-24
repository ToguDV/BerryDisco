import type { SearchResults, Track } from '@berrydisco/contracts';
import { get, queryString, type Page } from './api';
import { usePlayer } from '../store/player';
import type { PlayQueueOptions } from '../store/player';

/**
 * Hard safety ceiling for collection pagination: 5,000 pages × 200 tracks is one million
 * rows, far above the 100,000-track supported envelope. Reaching it (or a repeated cursor)
 * throws an explicit error instead of silently truncating the queue.
 */
export const MAX_COLLECTION_PAGES = 5_000;

function incompleteQueueError(): Error {
  return new Error('queue_incomplete');
}

async function collectPages<T>(
  loadPage: (cursor: string | null) => Promise<{ items: readonly T[]; nextCursor: string | null }>,
): Promise<T[]> {
  const items: T[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | null = null;
  for (let pageIndex = 0; pageIndex < MAX_COLLECTION_PAGES; pageIndex += 1) {
    const page = await loadPage(cursor);
    items.push(...page.items);
    const next = page.nextCursor;
    if (!next) return items;
    if (seenCursors.has(next)) throw incompleteQueueError();
    seenCursors.add(next);
    cursor = next;
  }
  throw incompleteQueueError();
}

export async function fetchAlbumTracks(albumId: string): Promise<Track[]> {
  const tracks = await fetchAllTrackPages({ albumId });
  return tracks.sort((left, right) => {
    if (left.discNo !== right.discNo) return left.discNo - right.discNo;
    if (left.trackNo !== right.trackNo) return left.trackNo - right.trackNo;
    return left.title.localeCompare(right.title);
  });
}

async function fetchAllTrackPages(params: Record<string, string | number | undefined>): Promise<Track[]> {
  const sort = typeof params.sort === 'string' ? params.sort : 'title';
  return collectPages(async (cursor) => {
    const page: Page<Track> = await get<Page<Track>>(
      `/tracks${queryString({
        ...params,
        limit: 200,
        sort,
        cursor: cursor || undefined,
      })}`,
    );
    return { items: page.items, nextCursor: page.nextCursor };
  });
}

export async function fetchGenreTracks(genreId: string): Promise<Track[]> {
  return fetchAllTrackPages({ genreId });
}

export async function fetchArtistTracks(artistId: string): Promise<Track[]> {
  return fetchAllTrackPages({ artistId, sort: '-playCount' });
}

/** All tracks matching a server full-text search, following the tracks-group cursor. */
export async function fetchSearchTracks(query: string): Promise<Track[]> {
  const term = query.trim();
  if (!term) return [];
  return collectPages(async (cursor) => {
    const page: SearchResults = await get<SearchResults>(
      `/search${queryString({
        q: term,
        types: 'tracks',
        limit: 50,
        cursor: cursor || undefined,
      })}`,
    );
    return { items: page.tracks, nextCursor: page.nextCursors?.tracks ?? null };
  });
}

export async function fetchPlaylistTracks(playlistId: string): Promise<Track[]> {
  return collectPages(async (cursor) => {
    const page: Page<{ track: Track | null }> = await get<Page<{ track: Track | null }>>(
      `/playlists/${playlistId}/items${queryString({ limit: 200, cursor: cursor || undefined })}`,
    );
    return {
      items: page.items.flatMap((item) => (item.track ? [item.track] : [])),
      nextCursor: page.nextCursor,
    };
  });
}

export async function fetchLibraryTracks(): Promise<Track[]> {
  return fetchAllTrackPages({});
}

export async function fetchLibraryTracksFiltered(filters: {
  genreId?: string;
  codec?: string;
}): Promise<Track[]> {
  return fetchAllTrackPages({ genreId: filters.genreId, codec: filters.codec });
}

export function playTracks(tracks: Track[], index: number, label: string, options?: PlayQueueOptions): void {
  if (tracks.length === 0) return;
  usePlayer.getState().playQueue(tracks, Math.max(0, Math.min(index, tracks.length - 1)), label, options);
}

export async function playAlbum(albumId: string, label: string, shuffle = false): Promise<boolean> {
  const tracks = await fetchAlbumTracks(albumId);
  if (tracks.length === 0) return false;
  usePlayer.getState().playQueue(tracks, 0, label, shuffle ? { shuffleStart: true } : undefined);
  return true;
}

export async function shuffleAlbum(albumId: string, label: string): Promise<boolean> {
  return playAlbum(albumId, label, true);
}

export async function playPlaylist(playlistId: string, label: string, shuffle = false): Promise<boolean> {
  const tracks = await fetchPlaylistTracks(playlistId);
  if (tracks.length === 0) return false;
  usePlayer.getState().playQueue(tracks, 0, label, shuffle ? { shuffleStart: true } : undefined);
  return true;
}

export async function playGenre(genreId: string, label: string, shuffle = false): Promise<boolean> {
  const tracks = await fetchGenreTracks(genreId);
  if (tracks.length === 0) return false;
  usePlayer.getState().playQueue(tracks, 0, label, shuffle ? { shuffleStart: true } : undefined);
  return true;
}

export async function playArtist(artistId: string, label: string, shuffle = false): Promise<boolean> {
  const tracks = await fetchArtistTracks(artistId);
  if (tracks.length === 0) return false;
  usePlayer.getState().playQueue(tracks, 0, label, shuffle ? { shuffleStart: true } : undefined);
  return true;
}

export async function playLibraryShuffled(): Promise<boolean> {
  const tracks = await fetchLibraryTracks();
  if (tracks.length === 0) return false;
  usePlayer.getState().playQueue(tracks, 0, 'Shuffled library', { shuffleStart: true });
  return true;
}
