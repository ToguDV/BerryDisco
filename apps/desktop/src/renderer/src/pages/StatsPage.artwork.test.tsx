// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerInfo, SessionState } from '@berrydisco/contracts';
import { StatsPage } from './StatsPage';

const api = vi.hoisted(() => ({ get: vi.fn() }));
const sessionHolder = vi.hoisted(() => ({ current: undefined as SessionState | undefined }));
const media = vi.hoisted(() => ({ baseUrl: 'http://127.0.0.1:4321/secret' as string | null }));

vi.mock('../lib/api', () => ({
  get: api.get,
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
  useMediaBaseUrl: () => media.baseUrl,
}));

function serverInfo(): ServerInfo {
  return {
    name: 'BerryDisco',
    version: '1.0.0',
    apiVersion: 'v1',
    capabilities: ['stats.detail'],
    limits: { maxUploadBytes: 1, allowedCodecs: [], maxTrackDurationSec: 1 },
    features: {
      uploadResume: true,
      dedupeBySha256: true,
      rangeStreaming: true,
      transcodeCache: false,
      smartCollections: true,
      playbackEvents: true,
      search: false,
      statsDetail: true,
      multiDeviceResume: false,
      externalEnrichment: false,
      recommendations: false,
      totp: false,
      soulseek: false,
      lyrics: false,
    },
  } as ServerInfo;
}

const emptyMonths = Array.from({ length: 12 }, (_, index) => ({
  month: index + 1,
  playCount: 0,
  totalMsPlayed: 0,
}));

function renderPage(): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/stats']}>
        <StatsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.get.mockReset();
  media.baseUrl = 'http://127.0.0.1:4321/secret';
  sessionHolder.current = {
    signedIn: true,
    serverUrl: 'http://localhost:4310',
    user: null,
    serverInfo: serverInfo(),
    deviceId: 'device-1',
    encryptionAvailable: true,
    mediaBaseUrl: media.baseUrl,
  };
  api.get.mockImplementation(async (path: string) => {
    if (path === '/server/stats/year-in-review') {
      return {
        year: 2026,
        from: '2026-01-01T00:00:00Z',
        to: '2027-01-01T00:00:00Z',
        playCount: 6,
        totalMsPlayed: 3_900_000,
        completedCount: 4,
        uniqueTrackCount: 2,
        uniqueAlbumCount: 1,
        uniqueArtistCount: 2,
        firstPlayedAt: null,
        lastPlayedAt: null,
        byMonth: emptyMonths,
        topTracks: [],
        generatedAt: '2026-12-23T00:00:00Z',
      };
    }
    if (path.startsWith('/server/stats/tracks?')) {
      return {
        items: [
          {
            trackId: 'track-with-cover',
            title: 'With Cover',
            albumId: 'album-1',
            albumTitle: 'Album One',
            albumArtistId: 'artist-1',
            albumArtistName: 'Nova Sol',
            playCount: 4,
            lastPlayedAt: '2026-12-20T10:00:00Z',
            totalMsPlayed: 600_000,
            completedCount: 3,
            hasCover: true,
          },
          {
            trackId: 'track-without-cover',
            title: 'Without Cover',
            albumId: 'album-2',
            albumTitle: 'Album Two',
            albumArtistId: 'artist-1',
            albumArtistName: 'Nova Sol',
            playCount: 1,
            lastPlayedAt: '2026-12-19T10:00:00Z',
            totalMsPlayed: 120_000,
            completedCount: 1,
            hasCover: false,
          },
        ],
        from: null,
        to: null,
        generatedAt: '',
      };
    }
    if (path.startsWith('/server/stats/albums?')) {
      return {
        items: [
          {
            albumId: 'album-1',
            title: 'Album One',
            albumArtistId: 'artist-1',
            albumArtistName: 'Nova Sol',
            playCount: 4,
            lastPlayedAt: '2026-12-20T10:00:00Z',
            totalMsPlayed: 600_000,
            completedCount: 3,
            playedTrackCount: 2,
            hasCover: true,
          },
        ],
        from: null,
        to: null,
        generatedAt: '',
      };
    }
    if (path.startsWith('/server/stats/artists?')) {
      return {
        items: [
          {
            artistId: 'artist-with-image',
            name: 'Nova Sol',
            playCount: 5,
            lastPlayedAt: '2026-12-20T10:00:00Z',
            totalMsPlayed: 3_900_000,
            completedCount: 4,
            playedTrackCount: 2,
            hasImage: true,
          },
          {
            artistId: 'artist-without-image',
            name: 'Zephyr Duo',
            playCount: 1,
            lastPlayedAt: '2026-12-18T10:00:00Z',
            totalMsPlayed: 180_000,
            completedCount: 1,
            playedTrackCount: 1,
            hasImage: false,
          },
        ],
        from: null,
        to: null,
        generatedAt: '',
      };
    }
    if (path.startsWith('/tracks?')) {
      return {
        items: [{ id: 'track-1', title: 'With Cover', hasCover: true }],
        nextCursor: null,
        total: 1,
      };
    }
    throw new Error(`unexpected path ${path}`);
  });
});

afterEach(() => {
  cleanup();
});

describe('StatsPage artwork', () => {
  it('shows real covers and artist photos in the rankings and monograms only where they are absent', async () => {
    renderPage();

    const base = 'http://127.0.0.1:4321/secret';

    // Top tracks: the embedded cover travels through `/tracks/{id}/cover`.
    await waitFor(() =>
      expect(
        document.querySelector(`img[src="${base}/cover/track-with-cover"]`),
      ).not.toBeNull(),
    );
    expect(document.querySelector(`img[src="${base}/cover/track-without-cover"]`)).toBeNull();

    // Top albums: the album card resolves its embedded cover through a representative track.
    await waitFor(() => expect(document.querySelector(`img[src="${base}/cover/track-1"]`)).not.toBeNull());

    // Top artists: the cached photo comes from `/artists/{id}/image`.
    expect(
      document.querySelector(`img[src="${base}/artist-image/artist-with-image"]`),
    ).not.toBeNull();
    expect(
      document.querySelector(`img[src="${base}/artist-image/artist-without-image"]`),
    ).toBeNull();
  });
});
