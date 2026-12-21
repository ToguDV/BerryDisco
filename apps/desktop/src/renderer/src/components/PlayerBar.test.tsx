// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@berrydisco/contracts';
import { PlayerBar } from './PlayerBar';
import { currentTrack, usePlayer } from '../store/player';
import { useUi } from '../store/ui';

// PlayerBar only needs the media base URL and session flag; stubbing the session hook keeps
// the Electron bridge (`window.berry`) out of a component test.
vi.mock('../lib/session', () => ({
  useMediaBaseUrl: () => null,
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
  useUi.getState().closePanel();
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
