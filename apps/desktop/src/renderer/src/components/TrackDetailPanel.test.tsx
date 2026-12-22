// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerInfo, SessionState, Track } from '@berrydisco/contracts';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  request: vi.fn(),
  newIdempotencyKey: vi.fn(() => '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99'),
}));
const sessionHolder = vi.hoisted(() => ({ current: undefined as SessionState | undefined }));

vi.mock('../lib/api', () => ({
  get: api.get,
  request: api.request,
  newIdempotencyKey: api.newIdempotencyKey,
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

vi.mock('./Artwork', () => ({
  Artwork: () => null,
  AlbumArtwork: () => null,
  ArtistArtwork: () => null,
}));

import { TrackDetailPanel } from './TrackDetailPanel';
import { useUi } from '../store/ui';

function track(): Track {
  return {
    id: 'track-1',
    title: 'Xtal',
    albumId: 'album-1',
    albumTitle: 'Selected Album',
    albumArtistId: 'artist-1',
    albumArtistName: 'Aphex Twin',
    artists: [{ id: 'artist-1', name: 'Aphex Twin' }],
    genreId: null,
    genreSlug: null,
    genreName: null,
    trackNo: 1,
    discNo: 1,
    year: 1992,
    durationMs: 180_000,
    codec: 'flac',
    container: 'flac',
    bitrateKbps: 900,
    bitrateMode: 'lossless',
    sampleRateHz: 44_100,
    channels: 2,
    fileSizeBytes: 1_000,
    sha256: 'a'.repeat(64),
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

function serverInfo(enrichment: boolean): ServerInfo {
  return {
    name: 'BerryDisco',
    version: '0.1.1',
    apiVersion: 'v1',
    capabilities: enrichment ? ['enrichment.musicbrainz'] : [],
    limits: { maxUploadBytes: 1, allowedCodecs: [], maxTrackDurationSec: 1 },
    features: {
      uploadResume: true,
      dedupeBySha256: true,
      rangeStreaming: true,
      transcodeCache: false,
      smartCollections: true,
      playbackEvents: true,
      search: false,
      statsDetail: false,
      multiDeviceResume: false,
      externalEnrichment: enrichment,
      recommendations: false,
      totp: false,
    },
  } as ServerInfo;
}

function renderPanel(enrichment: boolean) {
  sessionHolder.current = {
    signedIn: true,
    serverUrl: 'http://localhost:4310',
    user: null,
    serverInfo: serverInfo(enrichment),
    deviceId: 'device-1',
    encryptionAvailable: true,
    mediaBaseUrl: null,
  };
  useUi.getState().openTrack('track-1');
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <TrackDetailPanel />
    </QueryClientProvider>,
  );
}

let trackImpl: () => Promise<unknown>;

beforeEach(() => {
  api.get.mockReset();
  api.request.mockReset();
  trackImpl = async () => track();
  api.get.mockImplementation(async (path: string) => {
    if (path === '/tracks/track-1') return trackImpl();
    if (path.startsWith('/genres')) return { items: [], nextCursor: null, total: 0 };
    if (path.startsWith('/playlists')) return { items: [], nextCursor: null, total: 0 };
    throw new Error(`unexpected path ${path}`);
  });
});

afterEach(() => {
  cleanup();
  useUi.getState().closePanel();
});

describe('TrackDetailPanel enrichment polling', () => {
  it('polls while enrichment is missing and stops once facts arrive', async () => {
    vi.useFakeTimers();
    try {
      let trackCalls = 0;
      trackImpl = async () => {
        trackCalls += 1;
        if (trackCalls === 1) return track();
        return {
          ...track(),
          enrichment: {
            source: 'musicbrainz',
            musicbrainzId: '5c4b3a2d-1e0f-4a6b-9c8d-7e6f5a4b3c2d',
            title: 'Xtal',
            artistCredit: 'Aphex Twin',
            lengthMs: 293_000,
            firstReleaseDate: '1992-02-12',
            isrcs: ['GBBPJ9200001'],
            tags: ['ambient'],
            genres: ['ambient'],
            fetchedAt: '2026-12-22T10:00:00.000Z',
          },
        };
      };
      renderPanel(true);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByRole('heading', { name: 'Metadata' })).toBeTruthy();
      expect(trackCalls).toBe(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(trackCalls).toBe(2);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(trackCalls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not poll and hides Metadata when enrichment is disabled', async () => {
    vi.useFakeTimers();
    try {
      renderPanel(false);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.queryByRole('heading', { name: 'Metadata' })).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      const trackCalls = api.get.mock.calls.filter(([path]) => path === '/tracks/track-1').length;
      expect(trackCalls).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
