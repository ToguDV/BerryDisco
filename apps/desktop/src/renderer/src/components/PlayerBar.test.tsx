// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@berrydisco/contracts';
import { PlayerBar } from './PlayerBar';
import { currentTrack, usePlayer } from '../store/player';
import { useUi } from '../store/ui';

// PlayerBar only needs the media base URL and session flag; stubbing the session hook keeps
// the Electron bridge (`window.berry`) out of a component test.
const media = vi.hoisted(() => ({ baseUrl: null as string | null }));

vi.mock('../lib/session', () => ({
  useMediaBaseUrl: () => media.baseUrl,
  useSessionState: () => null,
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

function installMediaSession(): Map<MediaSessionAction, MediaSessionActionHandler> {
  const handlers = new Map<MediaSessionAction, MediaSessionActionHandler>();
  const setActionHandler = vi.fn(
    (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      if (handler === null) handlers.delete(action);
      else handlers.set(action, handler);
    },
  );
  Object.defineProperty(navigator, 'mediaSession', {
    configurable: true,
    value: { metadata: null, playbackState: 'none', setActionHandler },
  });
  return handlers;
}

beforeEach(() => {
  usePlayer.getState().clearQueue();
  usePlayer.getState().setShuffle(false);
  while (usePlayer.getState().repeatMode !== 'off') usePlayer.getState().cycleRepeat();
  useUi.getState().closePanel();
  media.baseUrl = null;
  // jsdom has no media pipeline: the audio element is only a clock for these tests.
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

describe('PlayerBar MediaSession transport', () => {
  it('registers every MediaSession action and each invokes its transport once', () => {
    const handlers = installMediaSession();
    usePlayer.getState().playQueue(queue, 1, 'ctx');
    const { container } = render(<PlayerBar />);
    const audio = container.querySelector('audio');
    if (!audio) throw new Error('audio element missing');

    expect([...handlers.keys()].sort()).toEqual([
      'nexttrack',
      'pause',
      'play',
      'previoustrack',
      'seekto',
      'stop',
    ]);

    const original = {
      setPlaying: usePlayer.getState().setPlaying,
      next: usePlayer.getState().next,
      previous: usePlayer.getState().previous,
      seek: usePlayer.getState().seek,
    };
    const spies = {
      setPlaying: vi.fn(original.setPlaying),
      next: vi.fn(original.next),
      previous: vi.fn(original.previous),
      seek: vi.fn(original.seek),
    };
    act(() => {
      usePlayer.setState(spies);
    });
    try {
      act(() => usePlayer.setState({ isPlaying: false }));
      act(() => handlers.get('play')?.({ action: 'play' }));
      expect(spies.setPlaying).toHaveBeenCalledTimes(1);
      expect(spies.setPlaying).toHaveBeenLastCalledWith(true);
      spies.setPlaying.mockClear();

      act(() => handlers.get('pause')?.({ action: 'pause' }));
      expect(spies.setPlaying).toHaveBeenCalledTimes(1);
      expect(spies.setPlaying).toHaveBeenLastCalledWith(false);
      spies.setPlaying.mockClear();

      act(() => handlers.get('stop')?.({ action: 'stop' }));
      expect(spies.setPlaying).toHaveBeenCalledTimes(1);
      expect(spies.setPlaying).toHaveBeenLastCalledWith(false);
      spies.setPlaying.mockClear();

      act(() => usePlayer.setState({ index: 1 }));
      act(() => handlers.get('nexttrack')?.({ action: 'nexttrack' }));
      expect(spies.next).toHaveBeenCalledTimes(1);
      expect(usePlayer.getState().index).toBe(2);
      spies.next.mockClear();

      act(() => handlers.get('previoustrack')?.({ action: 'previoustrack' }));
      expect(spies.previous).toHaveBeenCalledTimes(1);
      expect(usePlayer.getState().index).toBe(1);
      spies.previous.mockClear();

      act(() => handlers.get('seekto')?.({ action: 'seekto', seekTime: 12.5 }));
      expect(spies.seek).toHaveBeenCalledTimes(1);
      expect(spies.seek).toHaveBeenLastCalledWith(12_500);
      expect(audio.currentTime).toBe(12.5);
    } finally {
      act(() => usePlayer.setState(original));
    }
  });

  it('previoustrack resets the audio element to 0 past three seconds and keeps the track', () => {
    const handlers = installMediaSession();
    usePlayer.getState().playQueue(queue, 1, 'ctx');
    const { container } = render(<PlayerBar />);
    const audio = container.querySelector('audio');
    if (!audio) throw new Error('audio element missing');

    act(() => {
      audio.currentTime = 10;
      usePlayer.getState().setProgress(10_000, 180_000);
    });
    act(() => handlers.get('previoustrack')?.({ action: 'previoustrack' }));

    expect(audio.currentTime).toBe(0);
    expect(currentTrack(usePlayer.getState())?.id).toBe('b');
    expect(usePlayer.getState().currentMs).toBe(0);
  });
});

describe('PlayerBar end-of-queue and interrupted play', () => {
  it('stops at the natural end with repeat off without replaying or setting an error', () => {
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    media.baseUrl = 'http://127.0.0.1:4321/secret';
    usePlayer.getState().playQueue(queue, 2, 'ctx');
    const { container } = render(<PlayerBar />);
    const audio = container.querySelector('audio');
    if (!audio) throw new Error('audio element missing');
    play.mockClear();

    act(() => {
      audio.currentTime = 180;
      fireEvent(audio, new Event('ended'));
    });

    const state = usePlayer.getState();
    expect(state.isPlaying).toBe(false);
    expect(state.error).toBeNull();
    expect(currentTrack(state)?.id).toBe('c');
    expect(play).not.toHaveBeenCalled();

    // A stale play event cannot resurrect a stopped transport.
    act(() => {
      fireEvent(audio, new Event('play'));
    });
    expect(usePlayer.getState().isPlaying).toBe(false);
  });

  it('restarts the same element in place when repeat-one ends the track', () => {
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    media.baseUrl = 'http://127.0.0.1:4321/secret';
    usePlayer.getState().playQueue(queue, 1, 'ctx');
    usePlayer.getState().cycleRepeat();
    usePlayer.getState().cycleRepeat();
    expect(usePlayer.getState().repeatMode).toBe('one');
    const { container } = render(<PlayerBar />);
    const audio = container.querySelector('audio');
    if (!audio) throw new Error('audio element missing');
    play.mockClear();

    act(() => {
      audio.currentTime = 170;
      fireEvent(audio, new Event('ended'));
    });

    expect(play).toHaveBeenCalledTimes(1);
    expect(audio.currentTime).toBe(0);
    expect(usePlayer.getState().isPlaying).toBe(true);
    expect(currentTrack(usePlayer.getState())?.id).toBe('b');
    expect(usePlayer.getState().error).toBeNull();
  });

  it('ignores an AbortError from an intentionally interrupted play()', async () => {
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    media.baseUrl = 'http://127.0.0.1:4321/secret';
    const abort = Object.assign(new Error('The play() request was interrupted'), {
      name: 'AbortError',
    });
    play.mockRejectedValueOnce(abort);
    usePlayer.getState().playQueue(queue, 0, 'ctx');
    render(<PlayerBar />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(usePlayer.getState().error).toBeNull();
    expect(usePlayer.getState().isPlaying).toBe(true);
  });

  it('reloads the same track source after queue clear and Undo restore', () => {
    media.baseUrl = 'http://127.0.0.1:4321/secret';
    usePlayer.getState().playQueue(queue, 0, 'ctx');
    const { container } = render(<PlayerBar />);
    const audio = container.querySelector('audio');
    if (!audio) throw new Error('audio element missing');
    expect(audio.getAttribute('src')).toBeTruthy();
    const snapshot = usePlayer.getState().snapshotQueue();

    act(() => usePlayer.getState().clearQueue());
    expect(audio.getAttribute('src')).toBeNull();

    act(() => usePlayer.getState().restoreQueue(snapshot));
    expect(audio.getAttribute('src')).toBeTruthy();
    expect(audio.dataset.trackId).toBe('a');
  });

  it('draws the dock seek as a waveform and mutes the stream while scrubbing until release', () => {
    media.baseUrl = 'http://127.0.0.1:4321/secret';
    usePlayer.getState().playQueue(queue, 0, 'ctx');
    const { container } = render(<PlayerBar />);
    const audio = container.querySelector('audio');
    if (!audio) throw new Error('audio element missing');
    expect(container.querySelectorAll('.dock-wave i').length).toBeGreaterThan(0);

    const seek = screen.getByRole('slider', { name: 'Seek' });
    fireEvent.pointerDown(seek, { pointerId: 1, pointerType: 'mouse', button: 0, clientY: 10 });
    fireEvent.change(seek, { target: { value: '60000' } });
    expect(audio.muted).toBe(true);
    expect(audio.currentTime).toBe(0);
    expect(usePlayer.getState().currentMs).toBe(60_000);

    fireEvent.pointerUp(seek, { pointerId: 1, pointerType: 'mouse', clientY: 10 });
    expect(audio.muted).toBe(false);
    expect(audio.currentTime).toBe(60);
  });

  it('applies keyboard seeks immediately without muting', () => {
    media.baseUrl = 'http://127.0.0.1:4321/secret';
    usePlayer.getState().playQueue(queue, 0, 'ctx');
    const { container } = render(<PlayerBar />);
    const audio = container.querySelector('audio');
    if (!audio) throw new Error('audio element missing');
    const seek = screen.getByRole('slider', { name: 'Seek' });
    fireEvent.change(seek, { target: { value: '30000' } });
    expect(audio.muted).toBe(false);
    expect(audio.currentTime).toBe(30);
  });

  it('still surfaces a real play failure as playback_failed', async () => {
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    media.baseUrl = 'http://127.0.0.1:4321/secret';
    play.mockRejectedValueOnce(new Error('decode failed'));
    usePlayer.getState().playQueue(queue, 0, 'ctx');
    render(<PlayerBar />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(usePlayer.getState().error).toBe('playback_failed');
    expect(usePlayer.getState().isPlaying).toBe(false);
  });
});
