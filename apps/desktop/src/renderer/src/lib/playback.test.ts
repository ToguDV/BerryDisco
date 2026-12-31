import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchResults, Track } from '@berrydisco/contracts';

const api = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('./api', () => ({
  get: api.get,
  queryString: (params: Record<string, string | number | boolean | null | undefined>) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null || value === '') continue;
      search.set(key, String(value));
    }
    const encoded = search.toString();
    return encoded ? `?${encoded}` : '';
  },
}));

import {
  MAX_COLLECTION_PAGES,
  fetchAlbumTracks,
  fetchArtistTracks,
  fetchGenreTracks,
  fetchSearchTracks,
  playAlbum,
  playLibraryShuffled,
} from './playback';
import { usePlayer } from '../store/player';

function track(id: string, extra: Partial<Track> = {}): Track {
  return {
    id,
    title: id,
    albumId: 'album-1',
    albumTitle: 'Album',
    albumArtistId: 'artist-1',
    albumArtistName: 'Artist',
    artists: [{ id: 'artist-1', name: 'Artist' }],
    genreId: null,
    genreSlug: null,
    genreName: null,
    trackNo: 1,
    discNo: 1,
    year: 2026,
    durationMs: 180_000,
    codec: 'flac',
    container: 'flac',
    bitrateKbps: 1000,
    bitrateMode: 'lossless',
    sampleRateHz: 44_100,
    channels: 2,
    fileSizeBytes: 1_000,
    sha256: `sha-${id}`,
    metadataConfidence: 'high',
    playCount: 0,
    lastPlayedAt: null,
    addedAt: '2026-12-10T00:00:00Z',
    updatedAt: '2026-12-10T00:00:00Z',
    hasCover: false,
    hasExternalCover: false,
    tagWriteStatus: 'none',
    tagWriteError: null,
    ...extra,
  };
}

function searchResults(
  ids: string[],
  cursor: string | null,
): SearchResults {
  return {
    query: 'needle',
    tracks: ids.map((id) => track(id)),
    albums: [],
    artists: [],
    nextCursors: { tracks: cursor, albums: null, artists: null },
  };
}

beforeEach(() => {
  api.get.mockReset();
  usePlayer.getState().clearQueue();
  usePlayer.getState().setShuffle(false);
});

describe('collection pagination', () => {
  it('fetches every album track page and orders by disc/track', async () => {
    api.get
      .mockResolvedValueOnce({
        items: [track('disc2', { discNo: 2, trackNo: 1 }), track('disc1-b', { discNo: 1, trackNo: 2 })],
        nextCursor: 'c1',
        total: 3,
      })
      .mockResolvedValueOnce({
        items: [track('disc1-a', { discNo: 1, trackNo: 1 })],
        nextCursor: null,
        total: 3,
      });

    const result = await fetchAlbumTracks('album-1');

    expect(result.map((entry) => entry.id)).toEqual(['disc1-a', 'disc1-b', 'disc2']);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(api.get.mock.calls[0]?.[0]).toContain('/tracks?albumId=album-1');
    expect(api.get.mock.calls[0]?.[0]).toContain('limit=200');
    expect(api.get.mock.calls[1]?.[0]).toContain('cursor=c1');
  });

  it('fetches every artist track page in popular order instead of capping at 200', async () => {
    api.get
      .mockResolvedValueOnce({
        items: [track('a1'), track('a2')],
        nextCursor: 'artist-page-2',
      })
      .mockResolvedValueOnce({
        items: [track('a3')],
        nextCursor: null,
      });

    const result = await fetchArtistTracks('artist-1');

    expect(result.map((entry) => entry.id)).toEqual(['a1', 'a2', 'a3']);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(api.get.mock.calls[0]?.[0]).toContain('artistId=artist-1');
    expect(api.get.mock.calls[0]?.[0]).toContain('sort=-playCount');
    expect(api.get.mock.calls[1]?.[0]).toContain('cursor=artist-page-2');
  });

  it('follows the search tracks cursor to build the complete matching set', async () => {
    api.get
      .mockResolvedValueOnce(searchResults(['s1', 's2'], 'search-c1'))
      .mockResolvedValueOnce(searchResults(['s3'], null));

    const result = await fetchSearchTracks('  needle ');

    expect(result.map((entry) => entry.id)).toEqual(['s1', 's2', 's3']);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(api.get.mock.calls[0]?.[0]).toBe(
      '/search?q=needle&types=tracks&limit=50',
    );
    expect(api.get.mock.calls[1]?.[0]).toBe(
      '/search?q=needle&types=tracks&limit=50&cursor=search-c1',
    );
  });

  it('does not stop at the old 100-page cap and fails loudly on a cursor loop', async () => {
    api.get.mockImplementation(async (path: string) => {
      const match = /cursor=page-(\d+)/.exec(path);
      const page = match ? Number(match[1]) : 0;
      const next = page + 1;
      return {
        items: [track(`p-${page}`)],
        nextCursor: next < 101 ? `page-${next}` : null,
      };
    });

    const result = await fetchGenreTracks('genre-1');
    expect(result).toHaveLength(101);
    expect(result[100]?.id).toBe('p-100');
    expect(api.get).toHaveBeenCalledTimes(101);

    api.get.mockReset();
    api.get.mockResolvedValue({
      items: [track('loop')],
      nextCursor: 'same-cursor',
    });
    await expect(fetchGenreTracks('genre-1')).rejects.toThrow('queue_incomplete');
    expect(MAX_COLLECTION_PAGES).toBeGreaterThan(100);
  });

  it('rejects a search cursor cycle instead of returning a silently truncated list', async () => {
    api.get.mockResolvedValue(searchResults(['one'], 'same-search-cursor'));
    await expect(fetchSearchTracks('needle')).rejects.toThrow('queue_incomplete');
  });
});

describe('shuffle-start playback', () => {
  it('starts library shuffle from the first slot of the permutation, not source slot 0', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    api.get.mockResolvedValueOnce({
      items: [track('t1'), track('t2'), track('t3')],
      nextCursor: null,
    });

    await expect(playLibraryShuffled()).resolves.toBe(true);

    const state = usePlayer.getState();
    expect(state.shuffle).toBe(true);
    expect(state.shuffleOrder).toEqual([1, 2, 0]);
    expect(state.index).toBe(1);
    expect(state.queue[state.index]?.id).toBe('t2');
    random.mockRestore();
  });

  it('starts album shuffle from the first slot of the permutation', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    api.get.mockResolvedValueOnce({
      items: [track('p1', { trackNo: 1 }), track('p2', { trackNo: 2 })],
      nextCursor: null,
    });

    await expect(playAlbum('album-1', 'Album', true)).resolves.toBe(true);

    const state = usePlayer.getState();
    expect(state.shuffle).toBe(true);
    expect(state.shuffleOrder).toEqual([1, 0]);
    expect(state.index).toBe(1);
    expect(state.queue[state.index]?.id).toBe('p2');
    random.mockRestore();
  });
});
