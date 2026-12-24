// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecommendationList, Track } from '@berrydisco/contracts';

const api = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('../lib/api', () => ({
  get: api.get,
  queryString: () => '',
}));

import { useRadio } from './useRadio';
import { usePlayer } from '../store/player';

function track(id: string): Track {
  return {
    id,
    title: `Track ${id}`,
    albumId: 'album-1',
    albumTitle: 'Album',
    albumArtistId: 'artist-1',
    albumArtistName: 'Aphex Twin',
    artists: [{ id: 'artist-1', name: 'Aphex Twin' }],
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
  } as Track;
}

function wrapper({ children }: { children: ReactNode }): ReactNode {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  api.get.mockReset();
  usePlayer.getState().clearQueue();
});

afterEach(() => {
  cleanup();
});

describe('useRadio', () => {
  it('starts artist radio: queues the list under the artist name with its reasons', async () => {
    const list: RecommendationList = {
      items: [
        { track: track('t-2'), reason: 'similar_to' },
        { track: track('t-3'), reason: 'because_you_play' },
      ],
    };
    api.get.mockResolvedValue(list);
    const onStarted = vi.fn();
    const { result } = renderHook(
      () => useRadio({ type: 'artist', id: 'artist-1' }, 'Aphex Twin', { onStarted }),
      { wrapper },
    );

    await act(async () => {
      await result.current.mutateAsync();
    });

    expect(api.get).toHaveBeenCalledWith(
      '/recommendations/radio?seedType=artist&seedId=artist-1&limit=50',
    );
    const state = usePlayer.getState();
    expect(state.queue.map((queued) => queued.id)).toEqual(['t-2', 't-3']);
    expect(state.contextLabel).toBe('Aphex Twin');
    expect(state.reasons).toEqual({ 't-2': 'similar_to', 't-3': 'because_you_play' });
    expect(onStarted).toHaveBeenCalledOnce();
  });

  it('addresses the album seed in the radio path', async () => {
    api.get.mockResolvedValue({ items: [{ track: track('t-9'), reason: 'rediscover' }] });
    const { result } = renderHook(() => useRadio({ type: 'album', id: 'album-9' }, 'Selected Album'), {
      wrapper,
    });

    await act(async () => {
      await result.current.mutateAsync();
    });

    expect(api.get).toHaveBeenCalledWith(
      '/recommendations/radio?seedType=album&seedId=album-9&limit=50',
    );
    expect(usePlayer.getState().contextLabel).toBe('Selected Album');
  });

  it('queues nothing, reports onEmpty and does not fire onStarted for an empty list', async () => {
    api.get.mockResolvedValue({ items: [] });
    const onStarted = vi.fn();
    const onEmpty = vi.fn();
    const { result } = renderHook(
      () => useRadio({ type: 'track', id: 't-1' }, 'Radio', { onStarted, onEmpty }),
      { wrapper },
    );

    await act(async () => {
      await result.current.mutateAsync();
    });

    expect(usePlayer.getState().queue).toEqual([]);
    expect(onStarted).not.toHaveBeenCalled();
    expect(onEmpty).toHaveBeenCalledOnce();
  });

  it('maps a failed request through onError and queues nothing', async () => {
    api.get.mockRejectedValue(new Error('not_found'));
    const onError = vi.fn();
    const { result } = renderHook(
      () => useRadio({ type: 'artist', id: 'artist-1' }, 'Aphex Twin', { onError }),
      { wrapper },
    );

    await act(async () => {
      await expect(result.current.mutateAsync()).rejects.toThrow('not_found');
    });

    expect(onError).toHaveBeenCalledWith('That item is no longer in your library.');
    expect(usePlayer.getState().queue).toEqual([]);
  });

  it('maps a non-Error rejection to the generic failure line', async () => {
    api.get.mockRejectedValue('boom');
    const onError = vi.fn();
    const { result } = renderHook(() => useRadio({ type: 'track', id: 't-1' }, 'Radio', { onError }), {
      wrapper,
    });

    await act(async () => {
      await result.current.mutateAsync().catch(() => undefined);
    });

    expect(onError).toHaveBeenCalledWith('The request did not complete.');
  });
});
