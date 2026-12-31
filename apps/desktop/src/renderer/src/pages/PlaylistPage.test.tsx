// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Playlist, PlaylistItem, SessionState, Track } from '@berrydisco/contracts';

const api = vi.hoisted(() => ({ get: vi.fn(), request: vi.fn() }));

vi.mock('../lib/api', () => ({
  get: api.get,
  request: api.request,
  queryString: () => '',
}));
vi.mock('../lib/session', () => ({
  useSessionState: () => ({
    signedIn: true,
    serverUrl: 'http://localhost:8080',
    user: null,
    serverInfo: null,
    deviceId: 'd',
    encryptionAvailable: true,
    mediaBaseUrl: null,
  } satisfies SessionState),
  useMediaBaseUrl: () => null,
}));

import { PlaylistPage } from './PlaylistPage';
import { currentTrack, usePlayer } from '../store/player';

function track(id: string, title: string): Track {
  return {
    id,
    title,
    albumId: 'album-1',
    albumTitle: 'Album Title That Is Long',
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
  };
}

const tracks = [track('a', 'Alpha'), track('b', 'Beta'), track('c', 'Gamma')];
const playlist: Playlist = {
  id: 'pl-1',
  name: 'Road trip',
  description: null,
  isSmart: false,
  rules: null,
  itemCount: 3,
  durationMs: 540_000,
  coverTrackIds: [],
  createdAt: '2026-12-10T00:00:00Z',
  updatedAt: '2026-12-10T00:00:00Z',
};
const items: PlaylistItem[] = tracks.map((entry, index) => ({
  id: `item-${entry.id}`,
  playlistId: 'pl-1',
  trackId: entry.id,
  position: index + 1,
  addedAt: '2026-12-10T00:00:00Z',
  track: entry,
}));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/playlists/pl-1']}>
        <Routes>
          <Route path="/playlists/:playlistId" element={<PlaylistPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.get.mockReset();
  api.request.mockReset();
  api.get.mockImplementation(async (path: string) => {
    if (path === '/playlists/pl-1') return playlist;
    if (path.startsWith('/playlists/pl-1/items')) {
      return { items, nextCursor: null, total: items.length };
    }
    throw new Error(`unexpected path ${path}`);
  });
  usePlayer.getState().clearQueue();
});

afterEach(() => cleanup());

describe('PlaylistPage roving track rows', () => {
  it('is one tab stop, moves with arrows/Home/End, plays with Enter and exposes truncation titles', async () => {
    const { container } = renderPage();
    const table = await screen.findByRole('table', { name: 'Road trip tracks' });
    const rows = Array.from(table.querySelectorAll<HTMLTableRowElement>('tbody tr[data-playlist-row-index]'));
    expect(rows).toHaveLength(3);
    expect(rows[0]?.tabIndex).toBe(0);
    expect(rows[1]?.tabIndex).toBe(-1);
    expect(within(rows[1]!).getByRole('button', { name: 'Remove track' }).tabIndex).toBe(-1);

    rows[0]?.focus();
    fireEvent.keyDown(rows[0]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows[1]);
    expect(rows[1]?.tabIndex).toBe(0);
    expect(rows[0]?.tabIndex).toBe(-1);
    expect(within(rows[1]!).getByRole('button', { name: 'Remove track' }).tabIndex).toBe(0);

    fireEvent.keyDown(rows[1]!, { key: 'End' });
    expect(document.activeElement).toBe(rows[2]);
    fireEvent.keyDown(rows[2]!, { key: 'Home' });
    expect(document.activeElement).toBe(rows[0]);

    const title = within(rows[0]!).getByRole('button', { name: 'Alpha' });
    expect(title.getAttribute('title')).toBe('Alpha');
    expect(rows[0]!.querySelector('.col-album .cell-truncate')?.getAttribute('title')).toBe(
      'Album Title That Is Long',
    );

    fireEvent.keyDown(rows[0]!, { key: 'Enter' });
    expect(usePlayer.getState().queue.map((entry) => entry.id)).toEqual(['a', 'b', 'c']);
    expect(usePlayer.getState().index).toBe(0);

    fireEvent.keyDown(rows[1]!, { key: 'Enter', shiftKey: true });
    expect(usePlayer.getState().queue.map((entry) => entry.id)).toEqual(['a', 'b', 'b', 'c']);
    fireEvent.keyDown(rows[2]!, { key: 'Enter', ctrlKey: true });
    expect(usePlayer.getState().queue.map((entry) => entry.id)).toEqual(['a', 'b', 'b', 'c', 'c']);
    expect(container.querySelector('table')?.getAttribute('aria-label')).toBe('Road trip tracks');
  });
});

describe('PlaylistPage thumbnail play button', () => {
  it('plays the row on click and toggles Pause/Play on the current row', async () => {
    renderPage();
    await screen.findByRole('table', { name: 'Road trip tracks' });

    fireEvent.click(screen.getByRole('button', { name: 'Play Alpha' }));
    let state = usePlayer.getState();
    expect(state.queue.map((entry) => entry.id)).toEqual(['a', 'b', 'c']);
    expect(currentTrack(state)?.id).toBe('a');
    expect(state.contextLabel).toBe('Road trip');
    expect(state.isPlaying).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Pause Alpha' }));
    state = usePlayer.getState();
    expect(currentTrack(state)?.id).toBe('a');
    expect(state.isPlaying).toBe(false);
    expect(state.queue.map((entry) => entry.id)).toEqual(['a', 'b', 'c']);

    fireEvent.click(screen.getByRole('button', { name: 'Play Alpha' }));
    expect(usePlayer.getState().isPlaying).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Play Beta' }));
    state = usePlayer.getState();
    expect(currentTrack(state)?.id).toBe('b');
    expect(state.index).toBe(1);
    expect(state.isPlaying).toBe(true);
    expect(screen.getByRole('button', { name: 'Play Alpha' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pause Beta' })).toBeTruthy();
  });

  it('plays the row on thumbnail double-click instead of leaving it paused', async () => {
    renderPage();
    await screen.findByRole('table', { name: 'Road trip tracks' });

    fireEvent.dblClick(screen.getByRole('button', { name: 'Play Beta' }));
    let state = usePlayer.getState();
    expect(currentTrack(state)?.id).toBe('b');
    expect(state.isPlaying).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Play Alpha' }), { detail: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Pause Alpha' }), { detail: 2 });
    fireEvent.dblClick(screen.getByRole('button', { name: 'Pause Alpha' }));
    state = usePlayer.getState();
    expect(currentTrack(state)?.id).toBe('a');
    expect(state.isPlaying).toBe(true);
  });
});
