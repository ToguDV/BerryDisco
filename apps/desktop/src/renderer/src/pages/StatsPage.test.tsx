// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerInfo, SessionState } from '@berrydisco/contracts';
import { StatsPage } from './StatsPage';

const api = vi.hoisted(() => ({ get: vi.fn() }));
const sessionHolder = vi.hoisted(() => ({ current: undefined as SessionState | undefined }));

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
  useMediaBaseUrl: () => null,
}));

vi.mock('../components/Artwork', () => ({
  Artwork: () => null,
  AlbumArtwork: () => null,
  ArtistArtwork: () => null,
  TrackArtwork: () => null,
}));

function serverInfo(capable: boolean): ServerInfo {
  return {
    name: 'BerryDisco',
    version: '1.0.0',
    apiVersion: 'v1',
    capabilities: capable ? ['stats.detail'] : [],
    limits: { maxUploadBytes: 1, allowedCodecs: [], maxTrackDurationSec: 1 },
    features: {
      uploadResume: true,
      dedupeBySha256: true,
      rangeStreaming: true,
      transcodeCache: false,
      smartCollections: true,
      playbackEvents: true,
      search: false,
      statsDetail: capable,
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

function year(overrides: Record<string, unknown> = {}) {
  return {
    year: 2026,
    from: '2026-01-01T00:00:00Z',
    to: '2027-01-01T00:00:00Z',
    playCount: 5,
    totalMsPlayed: 3_900_000,
    completedCount: 4,
    uniqueTrackCount: 2,
    uniqueAlbumCount: 1,
    uniqueArtistCount: 1,
    firstPlayedAt: null,
    lastPlayedAt: null,
    byMonth: emptyMonths.map((month) =>
      month.month === 1
        ? { ...month, playCount: 2, totalMsPlayed: 120_000 }
        : month.month === 3
          ? { ...month, playCount: 3, totalMsPlayed: 180_000 }
          : month,
    ),
    topTracks: [
      {
        trackId: 'track-year',
        title: 'Year Song',
        albumId: 'album-1',
        albumTitle: 'Midnight Bloom',
        albumArtistId: 'artist-1',
        albumArtistName: 'Nova Sol',
        playCount: 9,
        lastPlayedAt: '2026-12-20T10:00:00Z',
        totalMsPlayed: 900_000,
        completedCount: 8,
        hasCover: true,
      },
    ],
    generatedAt: '2026-12-23T00:00:00Z',
    ...overrides,
  };
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/stats']}>
        <StatsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.get.mockReset();
  sessionHolder.current = {
    signedIn: true,
    serverUrl: 'http://localhost:4310',
    user: null,
    serverInfo: serverInfo(true),
    deviceId: 'device-1',
    encryptionAvailable: true,
    mediaBaseUrl: null,
  };
  api.get.mockImplementation(async (path: string) => {
    if (path.startsWith('/server/stats/tracks?')) {
      return {
        items: [
          {
            trackId: 'track-1',
            title: 'Midnight Bloom',
            albumId: 'album-1',
            albumTitle: 'Midnight Bloom',
            albumArtistId: 'artist-1',
            albumArtistName: 'Nova Sol',
            playCount: 4,
            lastPlayedAt: '2026-12-20T10:00:00Z',
            totalMsPlayed: 600_000,
            completedCount: 3,
            hasCover: true,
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
            title: 'Midnight Bloom',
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
            artistId: 'artist-1',
            name: 'Nova Sol',
            playCount: 5,
            lastPlayedAt: '2026-12-20T10:00:00Z',
            totalMsPlayed: 3_900_000,
            completedCount: 4,
            playedTrackCount: 2,
            hasImage: true,
          },
        ],
        from: null,
        to: null,
        generatedAt: '',
      };
    }
    if (path === '/server/stats/year-in-review') return year();
    throw new Error(`unexpected path ${path}`);
  });
});

afterEach(() => {
  cleanup();
});

describe('StatsPage', () => {
  it('renders real stat cards, the monthly chart and the exact e2e headings', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Your listening' })).toBeTruthy();
    expect(screen.getByText('STATS')).toBeTruthy();

    expect(await screen.findByRole('heading', { name: 'Top tracks' })).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText('2026').length).toBeGreaterThan(0));
    expect(screen.getByRole('heading', { name: 'Year in review' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'By month' })).toBeTruthy();
    const recap = screen.getByRole('heading', { name: 'Year in review' }).closest('section');
    expect(recap).not.toBeNull();
    expect(within(recap as HTMLElement).getByText('Year Song')).toBeTruthy();

    const listPaths = api.get.mock.calls.map(([path]) => decodeURIComponent(String(path)));
    for (const kind of ['tracks', 'albums', 'artists']) {
      const call = listPaths.find((path) => path.startsWith(`/server/stats/${kind}?`));
      expect(call).toContain('from=2026-01-01T00:00:00Z');
      expect(call).toContain('to=2027-01-01T00:00:00Z');
      expect(call).toContain('limit=10');
    }
    expect(screen.getByRole('heading', { name: 'Top albums' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Top artists' })).toBeTruthy();

    const topTracks = screen
      .getByRole('heading', { name: 'Top tracks' })
      .closest('section');
    expect(topTracks).not.toBeNull();
    expect(within(topTracks as HTMLElement).getByText('Midnight Bloom')).toBeTruthy();

    expect(screen.getByText('Time listened')).toBeTruthy();
    expect(screen.getAllByText('1h 5m').length).toBeGreaterThan(0);
    expect(screen.getByText('Unique tracks')).toBeTruthy();
    expect(screen.getByText('Unique artists')).toBeTruthy();

    expect(screen.getByText('Jan')).toBeTruthy();
    expect(screen.getByText('Mar')).toBeTruthy();
    const jan = screen.getByRole('img', { name: 'Jan: 2 plays, 2:00' });
    expect(jan.getAttribute('title')).toBe('Jan: 2 plays, 2:00');
    expect(screen.queryByText(/\+18%|streak|new artists|top genre/i)).toBeNull();
  });

  it('shows the no plays empty state and no year sections when nothing was played', async () => {
    api.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/server/stats/tracks')) return { items: [], from: null, to: null, generatedAt: '' };
      if (path.startsWith('/server/stats/albums')) return { items: [], from: null, to: null, generatedAt: '' };
      if (path.startsWith('/server/stats/artists')) return { items: [], from: null, to: null, generatedAt: '' };
      if (path === '/server/stats/year-in-review') return year({ playCount: 0, byMonth: emptyMonths, topTracks: [] });
      throw new Error(`unexpected path ${path}`);
    });
    renderPage();

    expect(await screen.findByText('No plays yet')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Top tracks' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Year in review' })).toBeNull();
  });

  it('renders an error banner with Retry for a failed stats query', async () => {
    api.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/server/stats/tracks?')) throw new Error('network_unreachable');
      if (path.startsWith('/server/stats/albums')) return { items: [], from: null, to: null, generatedAt: '' };
      if (path.startsWith('/server/stats/artists')) return { items: [], from: null, to: null, generatedAt: '' };
      if (path === '/server/stats/year-in-review') return year();
      throw new Error(`unexpected path ${path}`);
    });
    renderPage();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('No response from that address.');
    expect(within(alert).getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it('redirects away when the server does not advertise stats.detail', async () => {
    sessionHolder.current = { ...sessionHolder.current!, serverInfo: serverInfo(false) };
    renderPage();
    await Promise.resolve();
    expect(screen.queryByRole('heading', { name: 'Your listening' })).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
  });
});
