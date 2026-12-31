// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@berrydisco/contracts';
import { useShellShortcuts } from './App';
import { NowPlaying } from './components/NowPlaying';
import { PlayerBar } from './components/PlayerBar';
import { ShortcutsHelp } from './components/ShortcutsHelp';
import { resetOverlayFocusForTests } from './lib/overlay-focus';
import { currentTrack, usePlayer } from './store/player';
import { useUi } from './store/ui';

// The shell hook does not need the session; PlayerBar does. Mocking keeps the Electron bridge
// out of this keyboard/transport test.
vi.mock('./lib/session', () => ({
  useAutoUpdateSync: () => undefined,
  useSessionState: () => null,
  useMediaBaseUrl: () => null,
}));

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
    hasExternalCover: false,
    tagWriteStatus: 'none',
    tagWriteError: null,
  };
}

const queue = [track('a', 'Alpha'), track('b', 'Beta'), track('c', 'Gamma')];

function Harness({ modal = false }: { modal?: boolean }): ReactNode {
  useShellShortcuts();
  return (
    <>
      <PlayerBar />
      <ShortcutsHelp />
      {modal ? <div className="modal-scrim" /> : null}
    </>
  );
}

function keydown(
  init: KeyboardEventInit,
  target: EventTarget = window,
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function installMediaSession(): void {
  Object.defineProperty(navigator, 'mediaSession', {
    configurable: true,
    value: { metadata: null, playbackState: 'none', setActionHandler: vi.fn() },
  });
}

beforeEach(() => {
  usePlayer.getState().clearQueue();
  useUi.setState({ panel: null, paletteOpen: false, helpOpen: false, sidebarOpen: false, detailTrackId: null });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  Object.defineProperty(window, 'berry', {
    configurable: true,
    value: { telemetry: { enqueue: vi.fn(), flush: vi.fn(() => Promise.resolve()) } },
  });
});

afterEach(() => {
  cleanup();
  resetOverlayFocusForTests();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'mediaSession');
});

describe('shell media keys', () => {
  it('ignores DOM media-key keydown when MediaSession is available', () => {
    installMediaSession();
    usePlayer.getState().playQueue(queue, 0, 'ctx');
    usePlayer.getState().setProgress(5_000, 180_000);
    render(<Harness />);

    for (const key of [
      'MediaPlayPause',
      'MediaTrackNext',
      'MediaTrackPrevious',
      'MediaStop',
    ]) {
      keydown({ key });
    }

    const state = usePlayer.getState();
    expect(state.isPlaying).toBe(true);
    expect(state.index).toBe(0);
    expect(state.currentMs).toBe(5_000);
    expect(currentTrack(state)?.id).toBe('a');
  });

  it('falls back to DOM media keys without MediaSession, even while a modal is open', () => {
    usePlayer.getState().playQueue(queue, 0, 'ctx');
    render(<Harness modal />);

    // The modal guard still blocks Space while a dialog is open...
    const space = keydown({ code: 'Space', key: ' ' });
    expect(space.defaultPrevented).toBe(false);
    expect(usePlayer.getState().isPlaying).toBe(true);

    // ...but hardware media keys keep working through the fallback.
    keydown({ key: 'MediaTrackNext' });
    expect(usePlayer.getState().index).toBe(1);

    keydown({ key: 'MediaPlayPause' });
    expect(usePlayer.getState().isPlaying).toBe(false);
    keydown({ key: 'MediaPlayPause' });
    expect(usePlayer.getState().isPlaying).toBe(true);

    keydown({ key: 'MediaStop' });
    expect(usePlayer.getState().isPlaying).toBe(false);
  });

  it('MediaTrackPrevious fallback resets audio.currentTime to 0 past three seconds', () => {
    usePlayer.getState().playQueue(queue, 1, 'ctx');
    render(<Harness />);
    const audio = document.querySelector('audio');
    if (!audio) throw new Error('audio element missing');

    act(() => {
      audio.currentTime = 10;
      usePlayer.getState().setProgress(10_000, 180_000);
    });
    keydown({ key: 'MediaTrackPrevious' });

    expect(audio.currentTime).toBe(0);
    expect(currentTrack(usePlayer.getState())?.id).toBe('b');
    expect(usePlayer.getState().currentMs).toBe(0);
  });
});

describe('shell keyboard modifiers and composition', () => {
  it('refuses modified/composing Space and q/u while preserving plain Space and text inputs', () => {
    usePlayer.getState().playQueue(queue, 0, 'ctx');
    render(<Harness />);
    const button = document.createElement('button');
    const input = document.createElement('input');
    document.body.append(button, input);
    try {
      for (const init of [
        { code: 'Space', key: ' ', ctrlKey: true },
        { code: 'Space', key: ' ', shiftKey: true },
        { code: 'Space', key: ' ', altKey: true },
        { code: 'Space', key: ' ', metaKey: true },
        { code: 'Space', key: ' ', isComposing: true },
      ]) {
        const event = keydown(init, button);
        expect(event.defaultPrevented).toBe(false);
        expect(usePlayer.getState().isPlaying).toBe(true);
      }

      const plain = keydown({ code: 'Space', key: ' ' }, button);
      expect(plain.defaultPrevented).toBe(true);
      expect(usePlayer.getState().isPlaying).toBe(false);

      const inInput = keydown({ code: 'Space', key: ' ' }, input);
      expect(inInput.defaultPrevented).toBe(false);
      expect(usePlayer.getState().isPlaying).toBe(false);

      // Media keys still drive the transport from a text field.
      keydown({ key: 'MediaPlayPause' }, input);
      expect(usePlayer.getState().isPlaying).toBe(true);

      keydown({ key: 'q', ctrlKey: true });
      expect(useUi.getState().panel).toBeNull();
      keydown({ key: 'u', shiftKey: true });
      expect(useUi.getState().panel).toBeNull();
      keydown({ key: 'q' });
      expect(useUi.getState().panel).toBe('queue');
      keydown({ key: 'q' });
      expect(useUi.getState().panel).toBeNull();
    } finally {
      button.remove();
      input.remove();
    }
  });

describe('shell keyboard shortcuts', () => {
  it('closes an open overlay on Escape even while focus is in a text or range input', () => {
    render(<Harness />);
    const input = document.createElement('input');
    const range = document.createElement('input');
    range.type = 'range';
    document.body.append(input, range);
    try {
      useUi.setState({ panel: 'queue' });
      const textEscape = keydown({ key: 'Escape' }, input);
      expect(textEscape.defaultPrevented).toBe(true);
      expect(useUi.getState().panel).toBeNull();

      useUi.setState({ panel: 'track' });
      const rangeEscape = keydown({ key: 'Escape' }, range);
      expect(rangeEscape.defaultPrevented).toBe(true);
      expect(useUi.getState().panel).toBeNull();
    } finally {
      input.remove();
      range.remove();
    }
  });

  it('drives transport from Space on a range slider but never from a text input', () => {
    usePlayer.getState().playQueue(queue, 0, 'ctx');
    render(<Harness />);
    const input = document.createElement('input');
    const range = document.createElement('input');
    range.type = 'range';
    document.body.append(input, range);
    try {
      const inText = keydown({ code: 'Space', key: ' ' }, input);
      expect(inText.defaultPrevented).toBe(false);
      expect(usePlayer.getState().isPlaying).toBe(true);

      const inRange = keydown({ code: 'Space', key: ' ' }, range);
      expect(inRange.defaultPrevented).toBe(true);
      expect(usePlayer.getState().isPlaying).toBe(false);
    } finally {
      input.remove();
      range.remove();
    }
  });

  it('seeks with arrows, steps tracks with Ctrl/Cmd+arrows and guards native form controls', () => {
    usePlayer.getState().playQueue(queue, 0, 'ctx');
    usePlayer.getState().setProgress(60_000, 180_000);
    render(<Harness />);

    const right = keydown({ key: 'ArrowRight' });
    expect(right.defaultPrevented).toBe(true);
    expect(usePlayer.getState().currentMs).toBe(65_000);
    keydown({ key: 'ArrowLeft' });
    expect(usePlayer.getState().currentMs).toBe(60_000);
    keydown({ key: 'ArrowRight', shiftKey: true });
    expect(usePlayer.getState().currentMs).toBe(90_000);

    const range = document.createElement('input');
    range.type = 'range';
    document.body.append(range);
    try {
      const native = keydown({ key: 'ArrowRight' }, range);
      expect(native.defaultPrevented).toBe(false);
      expect(usePlayer.getState().currentMs).toBe(90_000);
    } finally {
      range.remove();
    }

    usePlayer.getState().setProgress(0, 180_000);
    keydown({ key: 'ArrowRight', ctrlKey: true });
    expect(currentTrack(usePlayer.getState())?.id).toBe('b');
    const audio = document.querySelector('audio');
    if (audio) audio.currentTime = 0;
    keydown({ key: 'ArrowLeft', metaKey: true });
    expect(currentTrack(usePlayer.getState())?.id).toBe('a');
  });

  it('adjusts volume with Alt+arrows, toggles mute with M and restores the previous level', () => {
    usePlayer.getState().setVolume(0.5);
    render(<Harness />);

    keydown({ key: 'ArrowUp', altKey: true });
    expect(usePlayer.getState().volume).toBeCloseTo(0.55);
    keydown({ key: 'ArrowDown', altKey: true, shiftKey: true });
    expect(usePlayer.getState().volume).toBeCloseTo(0.54);

    keydown({ key: 'm' });
    expect(usePlayer.getState().volume).toBe(0);
    keydown({ key: 'M' });
    expect(usePlayer.getState().volume).toBeCloseTo(0.54);
  });

  it('focuses and selects the route search field with / and toggles the real help sheet with ?', () => {
    render(<Harness />);
    const search = document.createElement('input');
    search.type = 'search';
    search.value = 'existing query';
    search.setAttribute('data-search-input', '');
    document.body.append(search);
    try {
      keydown({ key: '/' });
      expect(document.activeElement).toBe(search);
      expect(search.selectionStart).toBe(0);
      expect(search.selectionEnd).toBe('existing query'.length);

      keydown({ key: '?' });
      expect(useUi.getState().helpOpen).toBe(true);
      expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeTruthy();
      const close = screen.getByRole('button', { name: 'Close' });
      expect(document.activeElement).toBe(close);

      // The real help dialog is a modal (`modal-scrim`); `?` still closes it when it is top layer.
      keydown({ key: '?' }, close);
      expect(useUi.getState().helpOpen).toBe(false);
      expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull();
    } finally {
      search.remove();
    }
  });

  it('does not open the help sheet with ? over another modal', () => {
    render(<Harness modal />);
    keydown({ key: '?' });
    expect(useUi.getState().helpOpen).toBe(false);
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull();
  });

  it('never fires Q/U single-letter shortcuts from a range, checkbox or text input', () => {
    render(<Harness />);
    const input = document.createElement('input');
    const range = document.createElement('input');
    range.type = 'range';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    document.body.append(input, range, checkbox);
    try {
      for (const target of [input, range, checkbox]) {
        keydown({ key: 'q' }, target);
        keydown({ key: 'u' }, target);
        expect(useUi.getState().panel).toBeNull();
      }
    } finally {
      input.remove();
      range.remove();
      checkbox.remove();
    }
  });
});
});

describe('waveform slider keyboard isolation', () => {
  function WaveHarness(): ReactNode {
    useShellShortcuts();
    return <NowPlaying />;
  }

  it('seeks once per arrow, 30 s with Shift and steps tracks with Ctrl/Cmd without compounding', () => {
    usePlayer.getState().playQueue(queue, 0, 'Album');
    usePlayer.getState().setProgress(0, 180_000);
    useUi.setState({ panel: 'queue' });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const { container } = render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <WaveHarness />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const wave = container.querySelector<HTMLElement>('.np-wave');
    if (!wave) throw new Error('waveform slider missing');
    wave.focus();

    const right = keydown({ key: 'ArrowRight' }, wave);
    expect(right.defaultPrevented).toBe(true);
    expect(usePlayer.getState().currentMs).toBe(9_000);
    expect(currentTrack(usePlayer.getState())?.id).toBe('a');

    const shiftRight = keydown({ key: 'ArrowRight', shiftKey: true }, wave);
    expect(shiftRight.defaultPrevented).toBe(true);
    expect(usePlayer.getState().currentMs).toBe(39_000);
    expect(currentTrack(usePlayer.getState())?.id).toBe('a');

    keydown({ key: 'ArrowRight', ctrlKey: true }, wave);
    expect(currentTrack(usePlayer.getState())?.id).toBe('b');
    expect(usePlayer.getState().currentMs).toBe(0);
  });
});
