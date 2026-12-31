// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerInfo, SessionState, Track, TrackLyrics } from '@berrydisco/contracts';
import { QueryError } from '../lib/errors';
import { NowPlaying } from './NowPlaying';
import { currentTrack, usePlayer } from '../store/player';
import { useUi } from '../store/ui';

const api = vi.hoisted(() => ({ get: vi.fn(), request: vi.fn() }));
const sessionHolder = vi.hoisted(() => ({ current: undefined as SessionState | undefined }));

vi.mock('../lib/api', () => ({
  get: api.get,
  request: api.request,
}));

vi.mock('../lib/session', () => ({
  useSessionState: () => sessionHolder.current,
  useMediaBaseUrl: () => null,
}));

function track(id: string, title = id, albumId = 'album-1'): Track {
  return {
    id,
    title,
    albumId,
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
  };
}

function radioSession(): SessionState {
  const info = {
    name: 'BerryDisco',
    version: '1.0.0',
    apiVersion: 'v1',
    capabilities: ['recommendations'],
    limits: { maxUploadBytes: 1, allowedCodecs: [], maxTrackDurationSec: 1 },
    features: { recommendations: true },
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

function lyricsSession(): SessionState {
  const info = {
    name: 'BerryDisco',
    version: '1.0.0',
    apiVersion: 'v1',
    capabilities: ['lyrics'],
    limits: { maxUploadBytes: 1, allowedCodecs: [], maxTrackDurationSec: 1 },
    features: { lyrics: true },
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

const SYNCED_LYRICS: TrackLyrics = {
  trackId: 'a',
  source: 'lrclib',
  instrumental: false,
  synced: true,
  plain: 'Is this the real life?\nIs this just fantasy?',
  lines: [
    { timeMs: 50, text: 'Is this the real life?' },
    { timeMs: 6_510, text: 'Is this just fantasy?' },
  ],
  fetchedAt: '2026-12-31T10:00:00.000Z',
};

function renderNowPlaying(): ReturnType<typeof render> {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <div className="player-dock">
          <button type="button" className="dock-info">
            Dock trigger
          </button>
        </div>
        <NowPlaying />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.get.mockReset();
  api.request.mockReset();
  sessionHolder.current = undefined;
  usePlayer.getState().clearQueue();
  usePlayer.getState().setShuffle(false);
  while (usePlayer.getState().repeatMode !== 'off') usePlayer.getState().cycleRepeat();
  usePlayer.getState().setError(null);
  useUi.setState({ panel: null, detailTrackId: null, toast: null });
  Object.defineProperty(window, 'berry', {
    configurable: true,
    value: { telemetry: { enqueue: vi.fn(), flush: vi.fn(() => Promise.resolve()) } },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('NowPlaying', () => {
  it('renders a persistent toast inside the dialog flow, away from transport controls', () => {
    usePlayer.getState().playQueue([track('a', 'Alpha')], 0, 'Album');
    useUi.setState({
      panel: 'queue',
      toast: {
        id: 9001,
        message: 'Resume playback',
        actionLabel: 'Resume track',
        action: vi.fn(),
        persistent: true,
      },
    });
    const { container } = renderNowPlaying();
    const dialog = screen.getByRole('dialog', { name: 'Now Playing' });
    const toast = within(dialog).getByRole('status');
    expect(toast.textContent).toContain('Resume playback');
    expect(container.querySelector('.np-inner')?.contains(toast)).toBe(true);
    expect(container.querySelector('.np-panel')?.contains(toast)).toBe(false);
    expect(container.querySelector('.np-controls')?.contains(toast)).toBe(false);
  });

  it('shows the real queue, seeks with the waveform keyboard, and collapses', () => {
    const queue = [track('a', 'Alpha'), track('b', 'Beta')];
    usePlayer.getState().playQueue(queue, 0, 'Album', {
      reasons: new Map([['b', 'similar_to']]),
    });
    useUi.setState({ panel: 'queue' });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <NowPlaying />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByRole('dialog', { name: 'Now Playing' })).toBeTruthy();
    const queueRegion = screen.getByRole('region', { name: 'Queue' });
    expect(queueRegion.textContent).toContain('Alpha');
    expect(queueRegion.textContent).toContain('Beta');
    expect(queueRegion.textContent).toContain('Similar tracks');

    const wave = screen.getByRole('slider', { name: 'Seek in Now Playing' });
    fireEvent.keyDown(wave, { key: 'End' });
    expect(usePlayer.getState().currentMs).toBe(180_000);

    fireEvent.click(within(queueRegion).getByRole('button', { name: /BetaArtist/ }));
    expect(currentTrack(usePlayer.getState())?.id).toBe('b');

    fireEvent.click(screen.getByRole('button', { name: /Collapse/ }));
    expect(useUi.getState().panel).toBeNull();
  });
});

describe('NowPlaying queue thumbnail play button', () => {
  it('toggles the current queue row and plays another row without leaving the queue', () => {
    const queue = [track('a', 'Alpha'), track('b', 'Beta')];
    usePlayer.getState().playQueue(queue, 0, 'Album');
    useUi.setState({ panel: 'queue' });
    renderNowPlaying();
    const queueRegion = screen.getByRole('region', { name: 'Queue' });

    const pauseAlpha = within(queueRegion).getByRole('button', { name: 'Pause Alpha' });
    fireEvent.click(pauseAlpha);
    let state = usePlayer.getState();
    expect(currentTrack(state)?.id).toBe('a');
    expect(state.isPlaying).toBe(false);
    expect(state.queue.map((item) => item.id)).toEqual(['a', 'b']);

    fireEvent.click(within(queueRegion).getByRole('button', { name: 'Play Alpha' }));
    state = usePlayer.getState();
    expect(currentTrack(state)?.id).toBe('a');
    expect(state.isPlaying).toBe(true);

    fireEvent.click(within(queueRegion).getByRole('button', { name: 'Play Beta' }));
    state = usePlayer.getState();
    expect(currentTrack(state)?.id).toBe('b');
    expect(state.index).toBe(1);
    expect(state.isPlaying).toBe(true);
    expect(state.queue.map((item) => item.id)).toEqual(['a', 'b']);
    expect(within(queueRegion).getByRole('button', { name: 'Play Alpha' })).toBeTruthy();
    expect(within(queueRegion).getByRole('button', { name: 'Pause Beta' })).toBeTruthy();
  });

  it('plays a queue row on thumbnail double-click instead of leaving it paused', () => {
    const queue = [track('a', 'Alpha'), track('b', 'Beta')];
    usePlayer.getState().playQueue(queue, 0, 'Album');
    useUi.setState({ panel: 'queue' });
    renderNowPlaying();
    const queueRegion = screen.getByRole('region', { name: 'Queue' });

    fireEvent.dblClick(within(queueRegion).getByRole('button', { name: 'Play Beta' }));
    let state = usePlayer.getState();
    expect(currentTrack(state)?.id).toBe('b');
    expect(state.isPlaying).toBe(true);

    fireEvent.click(within(queueRegion).getByRole('button', { name: 'Pause Beta' }), { detail: 1 });
    expect(usePlayer.getState().isPlaying).toBe(false);
    fireEvent.click(within(queueRegion).getByRole('button', { name: 'Play Beta' }), { detail: 1 });
    fireEvent.click(within(queueRegion).getByRole('button', { name: 'Pause Beta' }), { detail: 2 });
    fireEvent.dblClick(within(queueRegion).getByRole('button', { name: 'Pause Beta' }));
    state = usePlayer.getState();
    expect(currentTrack(state)?.id).toBe('b');
    expect(state.isPlaying).toBe(true);
  });
});

describe('NowPlaying shuffle order and queue controls', () => {
  it('shows Up next in the shuffle play order and Next follows the second row', () => {
    const queue = [track('a', 'Alpha'), track('b', 'Beta'), track('c', 'Gamma'), track('d', 'Delta')];
    usePlayer.getState().playQueue(queue, 0, 'Album');
    usePlayer.getState().setShuffle(true, () => 0);
    useUi.setState({ panel: 'queue' });
    const { container } = renderNowPlaying();

    const rowTitles = (): string[] =>
      Array.from(container.querySelectorAll('.np-q-row .qt b')).map(
        (node) => node.textContent ?? '',
      );
    expect(rowTitles()).toEqual(['Alpha', 'Gamma', 'Delta', 'Beta']);

    fireEvent.click(screen.getByRole('button', { name: 'Next track' }));
    expect(currentTrack(usePlayer.getState())?.id).toBe('c');
    expect(rowTitles()).toEqual(['Gamma', 'Delta', 'Beta', 'Alpha']);
  });

  it('removes, reorders and clears the queue from Now Playing', () => {
    const queue = [track('a', 'Alpha'), track('b', 'Beta'), track('c', 'Gamma')];
    usePlayer.getState().playQueue(queue, 0, 'Album');
    useUi.setState({ panel: 'queue' });
    const { container } = renderNowPlaying();
    const row = (id: string): HTMLElement => {
      const found = container.querySelector<HTMLElement>(`.np-q-row[data-track-id="${id}"]`);
      if (!found) throw new Error(`missing row ${id}`);
      return found;
    };

    fireEvent.click(within(row('a')).getByRole('button', { name: 'Move down' }));
    expect(usePlayer.getState().queue.map((item) => item.id)).toEqual(['b', 'a', 'c']);

    fireEvent.click(within(row('c')).getByRole('button', { name: 'Remove from queue' }));
    expect(usePlayer.getState().queue.map((item) => item.id)).toEqual(['b', 'a']);

    fireEvent.click(screen.getByRole('button', { name: 'Clear queue' }));
    expect(usePlayer.getState().queue).toEqual([]);
    expect(usePlayer.getState().isPlaying).toBe(false);
    expect(screen.getByText('Nothing queued')).toBeTruthy();
  });

  it('reorders the displayed shuffle order, not hidden linear slots, with correct disabled states', () => {
    const queue = [track('a', 'Alpha'), track('b', 'Beta'), track('c', 'Gamma'), track('d', 'Delta')];
    usePlayer.getState().playQueue(queue, 0, 'Album');
    usePlayer.getState().setShuffle(true, () => 0);
    useUi.setState({ panel: 'queue' });
    const { container } = renderNowPlaying();
    const titles = (): string[] =>
      Array.from(container.querySelectorAll('.np-q-row .qt b')).map((node) => node.textContent ?? '');
    const row = (id: string): HTMLElement => {
      const found = container.querySelector<HTMLElement>(`.np-q-row[data-track-id="${id}"]`);
      if (!found) throw new Error(`missing row ${id}`);
      return found;
    };
    const disabled = (id: string, label: string): boolean =>
      (within(row(id)).getByRole('button', { name: label }) as HTMLButtonElement).disabled;

    expect(titles()).toEqual(['Alpha', 'Gamma', 'Delta', 'Beta']);
    expect(disabled('a', 'Move up')).toBe(true);
    expect(disabled('a', 'Move down')).toBe(false);
    expect(disabled('b', 'Move up')).toBe(false);
    expect(disabled('b', 'Move down')).toBe(true);
    expect(disabled('d', 'Move down')).toBe(false);

    // Move Delta up over Gamma in the displayed order [Alpha, Gamma, Delta, Beta].
    fireEvent.click(within(row('d')).getByRole('button', { name: 'Move up' }));
    expect(titles()).toEqual(['Alpha', 'Delta', 'Gamma', 'Beta']);
    expect(usePlayer.getState().shuffleOrder).toEqual([0, 3, 2, 1]);

    // Alt+ArrowDown on the focused Gamma row moves it down in the displayed order too.
    fireEvent.keyDown(row('c'), { key: 'ArrowDown', altKey: true });
    expect(titles()).toEqual(['Alpha', 'Delta', 'Beta', 'Gamma']);
    expect(disabled('c', 'Move down')).toBe(true);
    expect(disabled('b', 'Move up')).toBe(false);
    expect(disabled('b', 'Move down')).toBe(false);
  });

  it('removing the current row under shuffle continues with the displayed next track', () => {
    const queue = [track('a', 'Alpha'), track('b', 'Beta'), track('c', 'Gamma'), track('d', 'Delta')];
    usePlayer.getState().playQueue(queue, 0, 'Album');
    usePlayer.getState().setShuffle(true, () => 0);
    useUi.setState({ panel: 'queue' });
    const { container } = renderNowPlaying();
    const currentRow = container.querySelector<HTMLElement>('.np-q-row.is-current');
    expect(currentRow?.dataset.trackId).toBe('a');

    fireEvent.click(within(currentRow!).getByRole('button', { name: 'Remove from queue' }));
    expect(currentTrack(usePlayer.getState())?.id).toBe('c');
    expect(container.querySelector('.np-q-row.is-current')?.getAttribute('data-track-id')).toBe('c');
    expect(usePlayer.getState().isPlaying).toBe(true);
  });

  it('offers a working Undo toast when removing the playing queue row under shuffle', () => {
    const queue = [track('a', 'Alpha'), track('b', 'Beta'), track('c', 'Gamma')];
    usePlayer.getState().playQueue(queue, 1, 'Album', {
      reasons: new Map([['b', 'similar_to']]),
    });
    usePlayer.getState().setShuffle(true, () => 0);
    usePlayer.getState().setProgress(42_000, 180_000);
    useUi.setState({ panel: 'queue' });
    const { container } = renderNowPlaying();
    const currentRow = container.querySelector<HTMLElement>('.np-q-row.is-current');
    expect(currentRow?.dataset.trackId).toBe('b');

    fireEvent.click(within(currentRow!).getByRole('button', { name: 'Remove from queue' }));
    expect(currentTrack(usePlayer.getState())?.id).toBe('c');
    expect(useUi.getState().toast?.message).toBe('Removed from queue');
    expect(useUi.getState().toast?.actionLabel).toBe('Undo');

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    const restored = usePlayer.getState();
    expect(restored.queue.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(restored.index).toBe(1);
    expect(currentTrack(restored)?.id).toBe('b');
    expect(restored.currentMs).toBe(42_000);
    expect(restored.pendingSeekMs).toBe(42_000);
    expect(restored.isPlaying).toBe(true);
    expect(restored.shuffle).toBe(true);
    expect(restored.shuffleOrder).toEqual([1, 2, 0]);
    expect(restored.reasons).toEqual({ b: 'similar_to' });
    expect(useUi.getState().toast).toBeNull();
  });

  it('offers a 5 second Undo toast for Clear queue and restores the previous state', () => {
    const queue = [track('a', 'Alpha'), track('b', 'Beta')];
    usePlayer.getState().playQueue(queue, 0, 'Album');
    usePlayer.getState().setShuffle(true, () => 0);
    usePlayer.getState().setProgress(10_000, 180_000);
    useUi.setState({ panel: 'queue' });
    renderNowPlaying();

    fireEvent.click(screen.getByRole('button', { name: 'Clear queue' }));
    expect(usePlayer.getState().queue).toEqual([]);
    expect(useUi.getState().toast).toMatchObject({
      message: 'Queue cleared',
      actionLabel: 'Undo',
      durationMs: 5_000,
    });
    expect(screen.getByText('Nothing queued')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    const restored = usePlayer.getState();
    expect(restored.queue.map((item) => item.id)).toEqual(['a', 'b']);
    expect(restored.index).toBe(0);
    expect(currentTrack(restored)?.id).toBe('a');
    expect(restored.currentMs).toBe(10_000);
    expect(restored.isPlaying).toBe(true);
    expect(restored.shuffleOrder).toEqual([0, 1]);
    expect(screen.queryByText('Nothing queued')).toBeNull();
  });

  it('shows playback errors with a Retry control above the overlay', () => {
    usePlayer.getState().playQueue([track('a', 'Alpha')], 0, 'Album');
    usePlayer.setState({ error: 'playback_failed', isPlaying: false });
    useUi.setState({ panel: 'queue' });
    renderNowPlaying();

    expect(screen.getByText('Could not play this file')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(usePlayer.getState().error).toBeNull();
    expect(usePlayer.getState().isPlaying).toBe(true);
  });
});

describe('NowPlaying radio feedback', () => {
  it('shows a clear status when the recommendation list is empty', async () => {
    sessionHolder.current = radioSession();
    api.get.mockResolvedValue({ items: [] });
    usePlayer.getState().playQueue([track('a', 'Alpha')], 0, 'Album');
    useUi.setState({ panel: 'queue' });
    renderNowPlaying();

    fireEvent.click(screen.getByRole('button', { name: 'Start radio' }));

    expect(await screen.findByText('No similar tracks to start radio.')).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith(
      '/recommendations/radio?seedType=track&seedId=a&limit=50',
    );
    expect(usePlayer.getState().queue.map((item) => item.id)).toEqual(['a']);
  });

  it('surfaces a radio request failure with Retry', async () => {
    sessionHolder.current = radioSession();
    api.get.mockRejectedValue(new Error('service_unavailable'));
    usePlayer.getState().playQueue([track('a', 'Alpha')], 0, 'Album');
    useUi.setState({ panel: 'queue' });
    renderNowPlaying();

    fireEvent.click(screen.getByRole('button', { name: 'Start radio' }));

    expect(await screen.findByText('The server is not ready.')).toBeTruthy();
    api.get.mockResolvedValue({ items: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('No similar tracks to start radio.')).toBeTruthy();
  });
});

describe('NowPlaying vinyl scratch', () => {
  it('bends the playback rate while dragging the record and restores it on release', () => {
    const audio = document.createElement('audio');
    document.body.append(audio);
    usePlayer.getState().playQueue([track('a', 'Alpha')], 0, 'Album');
    useUi.setState({ panel: 'queue' });
    const { container } = renderNowPlaying();
    const vinyl = container.querySelector<HTMLElement>('.vinyl');
    if (!vinyl) throw new Error('vinyl missing');
    expect(vinyl.getAttribute('role')).toBe('slider');
    expect(vinyl.getAttribute('aria-label')).toBe('Scratch record');

    fireEvent.pointerDown(vinyl, { pointerId: 1, pointerType: 'mouse', button: 0, clientY: 200 });
    fireEvent.pointerMove(vinyl, { pointerId: 1, pointerType: 'mouse', clientY: 90 });
    expect(audio.playbackRate).toBeGreaterThan(1);
    expect(audio.preservesPitch).toBe(false);
    expect(vinyl.dataset.scratching).toBe('true');

    fireEvent.pointerMove(vinyl, { pointerId: 1, pointerType: 'mouse', clientY: 320 });
    expect(audio.playbackRate).toBeLessThan(1);

    fireEvent.pointerUp(vinyl, { pointerId: 1, pointerType: 'mouse', clientY: 320 });
    expect(audio.playbackRate).toBe(1);
    expect(audio.preservesPitch).toBe(true);
    expect(vinyl.dataset.scratching).toBe('false');
    audio.remove();
  });

  it('bends the rate with the keyboard arrows and resets on keyup', () => {
    const audio = document.createElement('audio');
    document.body.append(audio);
    usePlayer.getState().playQueue([track('a', 'Alpha')], 0, 'Album');
    useUi.setState({ panel: 'queue' });
    const { container } = renderNowPlaying();
    const vinyl = container.querySelector<HTMLElement>('.vinyl');
    if (!vinyl) throw new Error('vinyl missing');

    fireEvent.keyDown(vinyl, { key: 'ArrowUp' });
    expect(audio.playbackRate).toBeCloseTo(1.05, 2);
    fireEvent.keyDown(vinyl, { key: 'ArrowUp', shiftKey: true });
    expect(audio.playbackRate).toBeCloseTo(1.25, 2);
    fireEvent.keyUp(vinyl, { key: 'ArrowUp' });
    expect(audio.playbackRate).toBe(1);
    expect(audio.preservesPitch).toBe(true);
    audio.remove();
  });

  it('restores the transport when the overlay unmounts mid-scratch', () => {
    const audio = document.createElement('audio');
    document.body.append(audio);
    usePlayer.getState().playQueue([track('a', 'Alpha')], 0, 'Album');
    useUi.setState({ panel: 'queue' });
    const { container, unmount } = renderNowPlaying();
    const vinyl = container.querySelector<HTMLElement>('.vinyl');
    if (!vinyl) throw new Error('vinyl missing');

    fireEvent.keyDown(vinyl, { key: 'ArrowUp' });
    expect(audio.playbackRate).toBeGreaterThan(1);
    unmount();
    expect(audio.playbackRate).toBe(1);
    expect(audio.preservesPitch).toBe(true);
    audio.remove();
  });
});

describe('NowPlaying modal focus', () => {

  it('is a focus-trapped modal: focuses inside, inerts the background, closes on Escape from the volume range and restores the dock trigger', () => {
    usePlayer.getState().playQueue([track('a', 'Alpha')], 0, 'Album');
    useUi.setState({ panel: 'queue' });
    renderNowPlaying();

    const dialog = screen.getByRole('dialog', { name: 'Now Playing' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    const trigger = document.querySelector<HTMLButtonElement>('.dock-info')!;
    expect(trigger.closest('[inert]')).toBeTruthy();
    expect(trigger.closest('[aria-hidden="true"]')).toBeTruthy();

    const volume = screen.getByRole('slider', { name: 'Volume in Now Playing' });
    volume.focus();
    fireEvent.keyDown(volume, { key: 'Escape' });

    expect(useUi.getState().panel).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.closest('[inert]')).toBeNull();
  });
});

describe('NowPlaying lyrics', () => {
  it('shows the live subtitle and toggles the full lyric view over the queue', async () => {
    sessionHolder.current = lyricsSession();
    api.get.mockImplementation((path: string) => {
      if (path === '/tracks/a/lyrics') return Promise.resolve(SYNCED_LYRICS);
      return Promise.reject(new Error(`unexpected GET ${path}`));
    });
    usePlayer.getState().playQueue([track('a', 'Alpha')], 0, 'Album');
    usePlayer.getState().setProgress(100, 180_000);
    useUi.setState({ panel: 'queue' });
    renderNowPlaying();

    const subtitle = await screen.findByRole('button', { name: 'Lyrics: Is this the real life?' });
    expect(screen.getByRole('region', { name: 'Queue' })).toBeTruthy();

    fireEvent.click(subtitle);
    const region = await screen.findByRole('region', { name: 'Lyrics' });
    expect(region.textContent).toContain('Is this the real life?');
    expect(region.textContent).toContain('Is this just fantasy?');
    expect(screen.queryByRole('region', { name: 'Queue' })).toBeNull();
    expect(screen.getByText('LRCLIB')).toBeTruthy();
    const toggle = screen.getByRole('button', { name: 'Lyrics' });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Refresh lyrics' })).toBeTruthy();

    fireEvent.click(toggle);
    expect(screen.queryByRole('region', { name: 'Lyrics' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Queue' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Lyrics: Is this the real life?' })).toBeTruthy();
  });

  it('hides every lyrics control and never fetches lyrics when the server does not advertise them', () => {
    sessionHolder.current = radioSession();
    usePlayer.getState().playQueue([track('a', 'Alpha')], 0, 'Album');
    usePlayer.getState().setProgress(100, 180_000);
    useUi.setState({ panel: 'queue' });
    renderNowPlaying();

    expect(screen.queryByRole('button', { name: 'Lyrics' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Refresh lyrics' })).toBeNull();
    expect(api.get.mock.calls.some(([path]) => String(path).includes('/lyrics'))).toBe(false);
  });

  it('shows the loading state while pending, refreshes on demand and then renders the lyrics', async () => {
    sessionHolder.current = lyricsSession();
    api.get.mockImplementation((path: string) => {
      if (path === '/tracks/a/lyrics') {
        return Promise.reject(new QueryError('lyrics_pending', 404, null));
      }
      return Promise.reject(new Error(`unexpected GET ${path}`));
    });
    api.request.mockResolvedValue(SYNCED_LYRICS);
    usePlayer.getState().playQueue([track('a', 'Alpha')], 0, 'Album');
    useUi.setState({ panel: 'queue' });
    renderNowPlaying();

    fireEvent.click(screen.getByRole('button', { name: 'Lyrics' }));
    expect((await screen.findByRole('status')).textContent).toBe('Loading lyrics');

    fireEvent.click(screen.getByRole('button', { name: 'Refresh lyrics' }));
    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Lyrics' }).textContent).toContain(
        'Is this the real life?',
      );
    });
    expect(api.request).toHaveBeenCalledWith('POST', '/tracks/a/lyrics/refresh');
  });

  it('polls a pending first load and shows the lyrics without pressing Retry', async () => {
    sessionHolder.current = lyricsSession();
    let calls = 0;
    api.get.mockImplementation((path: string) => {
      if (path === '/tracks/a/lyrics') {
        calls += 1;
        if (calls === 1) {
          return Promise.reject(
            new QueryError('not_found', 404, null, { reason: 'lyrics_pending' }),
          );
        }
        return Promise.resolve(SYNCED_LYRICS);
      }
      return Promise.reject(new Error(`unexpected GET ${path}`));
    });
    usePlayer.getState().playQueue([track('a', 'Alpha')], 0, 'Album');
    useUi.setState({ panel: 'queue' });
    renderNowPlaying();

    fireEvent.click(screen.getByRole('button', { name: 'Lyrics' }));
    expect((await screen.findByRole('status')).textContent).toBe('Loading lyrics');
    expect(screen.queryByRole('alert')).toBeNull();

    const region = await screen.findByRole('region', { name: 'Lyrics' }, { timeout: 4_000 });
    expect(region.textContent).toContain('Is this the real life?');
    expect(region.textContent).toContain('Is this just fantasy?');
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(api.request).not.toHaveBeenCalled();
  });

  it('shows the no-lyrics state when the provider has no match', async () => {
    sessionHolder.current = lyricsSession();
    api.get.mockImplementation((path: string) => {
      if (path === '/tracks/a/lyrics') {
        return Promise.reject(new QueryError('lyrics_not_found', 404, null));
      }
      return Promise.reject(new Error(`unexpected GET ${path}`));
    });
    usePlayer.getState().playQueue([track('a', 'Alpha')], 0, 'Album');
    useUi.setState({ panel: 'queue' });
    renderNowPlaying();

    fireEvent.click(screen.getByRole('button', { name: 'Lyrics' }));
    expect(await screen.findByText('No lyrics')).toBeTruthy();
  });

  it('reports an unavailable provider with a retry action', async () => {
    sessionHolder.current = lyricsSession();
    api.get.mockImplementation((path: string) => {
      if (path === '/tracks/a/lyrics') {
        return Promise.reject(new QueryError('lyrics_unavailable', 404, null));
      }
      return Promise.reject(new Error(`unexpected GET ${path}`));
    });
    usePlayer.getState().playQueue([track('a', 'Alpha')], 0, 'Album');
    useUi.setState({ panel: 'queue' });
    renderNowPlaying();

    fireEvent.click(screen.getByRole('button', { name: 'Lyrics' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Could not load lyrics');
  });
});
