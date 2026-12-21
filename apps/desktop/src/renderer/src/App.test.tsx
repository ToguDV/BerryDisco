// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@berrydisco/contracts';
import { useShellShortcuts } from './App';
import { PlayerBar } from './components/PlayerBar';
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
  useUi.getState().closePanel();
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
});
