// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerInfo, SessionState, Track } from '@berrydisco/contracts';

const api = vi.hoisted(() => ({ get: vi.fn() }));
const sessionHolder = vi.hoisted(() => ({ current: undefined as SessionState | undefined }));

vi.mock('../lib/api', () => ({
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

vi.mock('../lib/session', () => ({
  useSessionState: () => sessionHolder.current,
  useMediaBaseUrl: () => null,
}));

vi.mock('../components/TrackTable', () => ({
  TrackTable: ({
    tracks,
    onPlayTrack,
  }: {
    tracks: Track[];
    onPlayTrack?: (track: Track) => void;
  }) => (
    <div data-testid="track-table">
      {tracks.map((track) => (
        <button key={track.id} type="button" onClick={() => onPlayTrack?.(track)}>
          {track.title}
        </button>
      ))}
    </div>
  ),
}));

import { TracksPage } from './TracksPage';
import { usePlayer } from '../store/player';
import { useUi } from '../store/ui';

function track(id: string, title: string, extra: Partial<Track> = {}): Track {
  return {
    id,
    title,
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

function session(search: boolean): SessionState {
  const info = {
    name: 'BerryDisco',
    version: '1.0.0',
    apiVersion: 'v1',
    capabilities: search ? ['search'] : [],
    limits: { maxUploadBytes: 1, allowedCodecs: [], maxTrackDurationSec: 1 },
    features: { search },
  } as unknown as ServerInfo;
  return {
    signedIn: true,
    serverUrl: 'http://localhost:4310',
    user: null,
    serverInfo: info,
    deviceId: 'device-1',
    encryptionAvailable: true,
    mediaBaseUrl: null,
  };
}

const libraryTracks = [
  track('lib-1', 'Library One', { genreId: 'genre-rock', codec: 'flac' }),
  track('lib-2', 'Other Song', { genreId: 'genre-jazz', codec: 'mp3' }),
];
const searchPage1 = [
  track('s-1', 'Match One', { genreId: 'genre-rock', codec: 'flac' }),
  track('s-2', 'Match Two', { genreId: 'genre-rock', codec: 'flac' }),
];
const searchPage2 = [track('s-3', 'Match Three', { genreId: 'genre-rock', codec: 'flac' })];

function renderPage(): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TracksPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function searchCall(cursor: string | null): string {
  const params = new URLSearchParams({ q: 'match', types: 'tracks', limit: '50' });
  if (cursor) params.set('cursor', cursor);
  return `/search?${params.toString()}`;
}

beforeEach(() => {
  api.get.mockReset();
  sessionHolder.current = session(true);
  usePlayer.getState().clearQueue();
  usePlayer.getState().setShuffle(false);
  useUi.setState({ toast: null });
  globalThis.IntersectionObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof IntersectionObserver;
  api.get.mockImplementation(async (path: string) => {
    if (path === '/server/stats') {
      return { trackCount: 5, albumCount: 1, artistCount: 1, totalFileSizeBytes: 1_000 };
    }
    if (path.startsWith('/genres')) return { items: [], nextCursor: null };
    if (path.startsWith('/tracks')) {
      return { items: libraryTracks, nextCursor: 'library-next-page', total: 4 };
    }
    if (path === searchCall(null)) {
      return {
        query: 'match',
        tracks: searchPage1,
        albums: [],
        artists: [],
        nextCursors: { tracks: 'search-next-page', albums: null, artists: null },
      };
    }
    if (path === searchCall('search-next-page')) {
      return {
        query: 'match',
        tracks: searchPage2,
        albums: [],
        artists: [],
        nextCursors: { tracks: null, albums: null, artists: null },
      };
    }
    throw new Error(`unexpected path ${path}`);
  });
});

afterEach(() => {
  cleanup();
});

describe('TracksPage text filter', () => {
  it('uses server search, queues every matching page with Play all, and never scans loaded pages', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByTestId('track-table').textContent).toContain('Library One'));

    fireEvent.change(screen.getByLabelText('Filter tracks'), { target: { value: 'match' } });
    await waitFor(() => expect(screen.getByTestId('track-table').textContent).toContain('Match Two'));
    expect(api.get).toHaveBeenCalledWith(searchCall(null));
    expect(screen.queryByText('No matches')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Play all' }));

    await waitFor(() =>
      expect(usePlayer.getState().queue.map((item) => item.id)).toEqual(['s-1', 's-2', 's-3']),
    );
    expect(usePlayer.getState().contextLabel).toBe('All tracks');
    expect(api.get).toHaveBeenCalledWith(searchCall('search-next-page'));
    // The old `/tracks` infinite feed never fetched a next page behind the filter.
    expect(
      api.get.mock.calls.some(
        ([path]) => typeof path === 'string' && path.includes('/tracks') && path.includes('cursor=library-next-page'),
      ),
    ).toBe(false);
  });

  it('scans every search page before applying genre/codec facets, Play all and No matches', async () => {
    const page1 = [track('s-x', 'Other Match', { genreId: 'genre-jazz', codec: 'mp3' })];
    const page2 = [track('s-3', 'Genre Match', { genreId: 'genre-rock', codec: 'flac' })];
    api.get.mockImplementation(async (path: string) => {
      if (path === '/server/stats') {
        return { trackCount: 3, albumCount: 1, artistCount: 1, totalFileSizeBytes: 1_000 };
      }
      if (path.startsWith('/genres')) {
        return { items: [{ id: 'genre-rock', name: 'Rock', slug: 'rock' }], nextCursor: null };
      }
      if (path.startsWith('/tracks')) {
        return { items: libraryTracks, nextCursor: 'library-next-page', total: 4 };
      }
      if (path === searchCall(null)) {
        return {
          query: 'match',
          tracks: page1,
          albums: [],
          artists: [],
          nextCursors: { tracks: 'search-next-page', albums: null, artists: null },
        };
      }
      if (path === searchCall('search-next-page')) {
        return {
          query: 'match',
          tracks: page2,
          albums: [],
          artists: [],
          nextCursors: { tracks: null, albums: null, artists: null },
        };
      }
      throw new Error(`unexpected path ${path}`);
    });

    renderPage();
    await waitFor(() => expect(screen.getByTestId('track-table').textContent).toContain('Library One'));
    fireEvent.change(screen.getByLabelText('Filter tracks'), { target: { value: 'match' } });
    await screen.findByRole('button', { name: 'Rock' });
    fireEvent.click(screen.getByRole('button', { name: 'Rock' }));
    fireEvent.change(screen.getByLabelText('Format'), { target: { value: 'flac' } });

    // The first search page has no matching facet row; the complete scan still surfaces page 2.
    expect(await screen.findByRole('button', { name: 'Genre Match' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Other Match' })).toBeNull();
    expect(api.get).toHaveBeenCalledWith(searchCall('search-next-page'));
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Play all' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: 'Shuffle' }) as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Play all' }));
    await waitFor(() =>
      expect(usePlayer.getState().queue.map((item) => item.id)).toEqual(['s-3']),
    );

    // Facets that match no row anywhere in the scanned set report No matches honestly.
    fireEvent.change(screen.getByLabelText('Format'), { target: { value: 'mp3' } });
    expect(await screen.findByText('No matches')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Play all' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('queues the complete matching set when a filtered row is activated', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByTestId('track-table').textContent).toContain('Library One'));
    fireEvent.change(screen.getByLabelText('Filter tracks'), { target: { value: 'match' } });
    const second = await screen.findByRole('button', { name: 'Match Two' });

    fireEvent.click(second);

    await waitFor(() =>
      expect(usePlayer.getState().queue.map((item) => item.id)).toEqual(['s-1', 's-2', 's-3']),
    );
    expect(usePlayer.getState().index).toBe(1);
  });

  it('only reports no matches after the search completes with no next page', async () => {
    api.get.mockImplementation(async (path: string) => {
      if (path === '/server/stats') {
        return { trackCount: 0, albumCount: 0, artistCount: 0, totalFileSizeBytes: 0 };
      }
      if (path.startsWith('/genres')) return { items: [], nextCursor: null };
      if (path.startsWith('/tracks')) return { items: [], nextCursor: null, total: 0 };
      if (path === searchCall(null)) {
        return {
          query: 'match',
          tracks: [],
          albums: [],
          artists: [],
          nextCursors: { tracks: null, albums: null, artists: null },
        };
      }
      throw new Error(`unexpected path ${path}`);
    });
    renderPage();
    await waitFor(() => expect(screen.getByText('Library empty')).toBeTruthy());

    fireEvent.change(screen.getByLabelText('Filter tracks'), { target: { value: 'match' } });

    expect(await screen.findByText('No matches')).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith(searchCall(null));
  });

  it('disables the text filter when the server does not advertise search', async () => {
    sessionHolder.current = session(false);
    renderPage();
    await waitFor(() => expect(screen.getByTestId('track-table').textContent).toContain('Library One'));

    expect((screen.getByLabelText('Filter tracks') as HTMLInputElement).disabled).toBe(true);
    expect(
      api.get.mock.calls.some(([path]) => typeof path === 'string' && path.startsWith('/search')),
    ).toBe(false);
  });
});
