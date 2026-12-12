// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaybackResume, Track } from '@berrydisco/contracts';

const api = vi.hoisted(() => ({ get: vi.fn() }));
const session = vi.hoisted(() => ({
  state: {
    signedIn: true,
    serverUrl: 'http://127.0.0.1:3000',
    user: null,
    deviceId: 'device-me',
    encryptionAvailable: true,
    mediaBaseUrl: null,
    serverInfo: {
      name: 'BerryDisco',
      version: '0.1.1',
      apiVersion: 'v1',
      capabilities: ['playback.resume'],
      limits: { maxUploadBytes: 1, allowedCodecs: ['flac'], maxTrackDurationSec: 1 },
      features: {},
    },
  },
}));

vi.mock('../lib/api', () => ({
  get: api.get,
  queryString: (params: Record<string, unknown>) =>
    '?' + new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString(),
}));
vi.mock('../lib/session', () => ({ useSessionState: () => session.state }));

import { ResumePrompt } from './ResumePrompt';
import { usePlayer } from '../store/player';
import { useUi } from '../store/ui';

function track(): Track {
  return {
    id: 'track-1',
    title: 'Track One',
    albumTitle: 'Album',
    albumArtistName: 'Artist',
    artists: [{ id: 'artist-1', name: 'Artist' }],
    durationMs: 180_000,
  } as Track;
}

function resume(overrides: Partial<PlaybackResume> = {}): PlaybackResume {
  return {
    deviceId: 'device-other',
    trackId: 'track-1',
    positionMs: 60_000,
    msPlayed: 60_000,
    completed: false,
    startedAt: '2026-12-10T09:00:00Z',
    receivedAt: '2026-12-10T09:01:00Z',
    source: 'android',
    ...overrides,
  };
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
  useUi.getState().dismissToast();
});

afterEach(() => cleanup());

describe('ResumePrompt', () => {
  it('offers another device position once; accepting queues the track at that position', async () => {
    api.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/server/playback')) return { items: [resume()] };
      if (path.startsWith('/tracks/')) return track();
      throw new Error(`unexpected ${path}`);
    });

    render(<ResumePrompt />, { wrapper });

    await waitFor(() => expect(useUi.getState().toast?.message).toBe('Resume playback'));
    const toast = useUi.getState().toast!;
    expect(toast.actionLabel).toBe('Resume track');

    toast.action?.();

    const player = usePlayer.getState();
    expect(player.queue.map((t) => t.id)).toEqual(['track-1']);
    expect(player.pendingSeekMs).toBe(60_000);
    expect(player.currentMs).toBe(60_000);
  });

  it('makes no offer for a completed listen or under three seconds in', async () => {
    api.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/server/playback')) {
        return { items: [resume({ completed: true }), resume({ trackId: 'track-2', positionMs: 1_000 })] };
      }
      return track();
    });

    render(<ResumePrompt />, { wrapper });
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    // Give the effect a tick to (not) fire, then assert silence.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(useUi.getState().toast).toBeNull();
    expect(usePlayer.getState().queue).toEqual([]);
  });
});
