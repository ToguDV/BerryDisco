// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@berrydisco/contracts';
import { TrackTable } from './TrackTable';
import { currentTrack, usePlayer } from '../store/player';
import { useUi } from '../store/ui';

// Artwork only needs the media base URL; without a cover it renders a monogram. Stubbing the
// session hook keeps the Electron bridge (`window.berry`) out of a component test.
vi.mock('../lib/session', () => ({
  useMediaBaseUrl: () => null,
}));

// jsdom has no ResizeObserver; the virtualiser only observes a real scroll element, which this
// render never provides (no `.route-scroll` ancestor), so a no-op stand-in is enough.
if (!('ResizeObserver' in globalThis)) {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
}

function track(id: string, title = id): Track {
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
    tagWriteStatus: 'none',
    tagWriteError: null,
  };
}

const tracks = [track('a', 'Alpha'), track('b', 'Beta'), track('c', 'Gamma')];

function renderTable(): void {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  render(<TrackTable tracks={tracks} contextLabel="Library" label="Tracks" />, { wrapper });
}

function row(id: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`tr[data-track-id="${id}"]`);
  if (!found) throw new Error(`row ${id} was not rendered`);
  return found;
}

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  usePlayer.getState().clearQueue();
  useUi.getState().closePanel();
});

describe('TrackTable selection bar', () => {
  it('shows no bar until a row is ctrl-clicked, then counts the selection with agreeing copy', () => {
    renderTable();
    expect(screen.queryByRole('status')).toBeNull();

    fireEvent.click(row('a'), { ctrlKey: true });
    expect(screen.getByText('1 track selected')).toBeTruthy();
    expect(row('a').getAttribute('aria-selected')).toBe('true');

    fireEvent.click(row('b'), { ctrlKey: true });
    expect(screen.getByText('2 tracks selected')).toBeTruthy();

    // Ctrl-clicking a selected row removes just that row.
    fireEvent.click(row('b'), { ctrlKey: true });
    expect(screen.getByText('1 track selected')).toBeTruthy();
    expect(row('b').getAttribute('aria-selected')).toBe('false');
  });

  it('clears the selection from the bar', () => {
    renderTable();
    fireEvent.click(row('a'), { ctrlKey: true });
    fireEvent.click(row('c'), { ctrlKey: true });
    expect(screen.getByText('2 tracks selected')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));

    expect(screen.queryByText(/tracks? selected/)).toBeNull();
    expect(row('a').getAttribute('aria-selected')).toBe('false');
    expect(row('c').getAttribute('aria-selected')).toBe('false');
  });

  it('exposes Remove… which opens the delete dialog naming the selected count', () => {
    renderTable();
    fireEvent.click(row('a'), { ctrlKey: true });
    fireEvent.click(row('b'), { ctrlKey: true });

    fireEvent.click(screen.getByRole('button', { name: 'Remove…' }));

    expect(screen.getByRole('heading', { name: 'Remove 2 tracks?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('heading', { name: 'Remove 2 tracks?' })).toBeNull();
  });
});

describe('TrackTable thumbnail play button', () => {
  it('plays the row without selecting it or opening details, then toggles Pause/Play', () => {
    renderTable();

    fireEvent.click(screen.getByRole('button', { name: 'Play Alpha' }));

    let state = usePlayer.getState();
    expect(state.queue.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(currentTrack(state)?.id).toBe('a');
    expect(state.isPlaying).toBe(true);
    expect(row('a').getAttribute('aria-selected')).toBe('false');
    expect(useUi.getState().panel).toBeNull();

    // The current row's control becomes Pause and pauses without dropping the queue.
    const pauseAlpha = screen.getByRole('button', { name: 'Pause Alpha' });
    expect(screen.queryByRole('button', { name: 'Play Alpha' })).toBeNull();
    fireEvent.click(pauseAlpha);
    state = usePlayer.getState();
    expect(currentTrack(state)?.id).toBe('a');
    expect(state.isPlaying).toBe(false);
    expect(state.queue.map((item) => item.id)).toEqual(['a', 'b', 'c']);

    // The paused current row returns to Play and resumes instead of restarting the queue.
    fireEvent.click(screen.getByRole('button', { name: 'Play Alpha' }));
    state = usePlayer.getState();
    expect(currentTrack(state)?.id).toBe('a');
    expect(state.isPlaying).toBe(true);
    expect(state.queue.map((item) => item.id)).toEqual(['a', 'b', 'c']);

    // Another row's Play button switches the current track and becomes its own Pause button.
    fireEvent.click(screen.getByRole('button', { name: 'Play Beta' }));
    state = usePlayer.getState();
    expect(currentTrack(state)?.id).toBe('b');
    expect(state.isPlaying).toBe(true);
    expect(screen.getByRole('button', { name: 'Pause Beta' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Play Alpha' })).toBeTruthy();
  });

  it('does not toggle selection when the thumbnail button is ctrl-clicked', () => {
    renderTable();

    fireEvent.click(screen.getByRole('button', { name: 'Play Alpha' }), { ctrlKey: true });

    expect(currentTrack(usePlayer.getState())?.id).toBe('a');
    expect(row('a').getAttribute('aria-selected')).toBe('false');
    expect(screen.queryByText(/tracks? selected/)).toBeNull();
  });

  it('double-clicking the thumbnail plays the row instead of leaving it paused', () => {
    renderTable();

    // A dblclick on an idle row's thumbnail plays that row directly.
    fireEvent.dblClick(screen.getByRole('button', { name: 'Play Beta' }));
    let state = usePlayer.getState();
    expect(currentTrack(state)?.id).toBe('b');
    expect(state.isPlaying).toBe(true);

    // Full double-click sequence on another idle row: click 1 starts it; click 2 (detail 2)
    // must not toggle the now-current row off, and dblclick keeps it playing.
    fireEvent.click(screen.getByRole('button', { name: 'Play Alpha' }), { detail: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Pause Alpha' }), { detail: 2 });
    fireEvent.dblClick(screen.getByRole('button', { name: 'Pause Alpha' }));

    state = usePlayer.getState();
    expect(currentTrack(state)?.id).toBe('a');
    expect(state.isPlaying).toBe(true);
    expect(state.queue.map((item) => item.id)).toEqual(['a', 'b', 'c']);

    // Current playing row: double-click restarts/keeps it playing, never paused.
    fireEvent.click(screen.getByRole('button', { name: 'Pause Alpha' }), { detail: 1 });
    expect(usePlayer.getState().isPlaying).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Play Alpha' }), { detail: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Pause Alpha' }), { detail: 2 });
    fireEvent.dblClick(screen.getByRole('button', { name: 'Pause Alpha' }));

    state = usePlayer.getState();
    expect(currentTrack(state)?.id).toBe('a');
    expect(state.isPlaying).toBe(true);
  });
});
