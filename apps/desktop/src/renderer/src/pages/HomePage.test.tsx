// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '@berrydisco/contracts';
import { HomePage } from './HomePage';
import { usePlayer } from '../store/player';

vi.mock('../lib/session', () => ({
  useSessionState: () => ({
    signedIn: true,
    serverUrl: 'http://localhost:8080',
    deviceId: 'dev',
    encryptionAvailable: true,
    mediaBaseUrl: null,
    user: { id: 'u', email: 'togu@example.com', displayName: 'Togu', createdAt: '', lastLoginAt: '' },
    serverInfo: {
      name: 'BerryDisco',
      version: '1.0.0',
      apiVersion: 'v1',
      capabilities: ['search', 'stats.detail', 'recommendations'],
      features: { search: true, statsDetail: true, recommendations: true, multiDeviceResume: false },
      limits: { allowedCodecs: ['flac'], maxUploadBytes: 1, maxTrackDurationSec: 1 },
    },
  }),
  useMediaBaseUrl: () => null,
}));

const track: Track = {
  id: 'track-1',
  title: 'Glass Horizon',
  albumId: 'album-1',
  albumTitle: 'Midnight Bloom',
  albumArtistId: 'artist-1',
  albumArtistName: 'Nova Sol',
  artists: [{ id: 'artist-1', name: 'Nova Sol' }],
  genreId: null,
  genreSlug: null,
  genreName: 'Synthwave',
  trackNo: 4,
  discNo: 1,
  year: 2025,
  durationMs: 228_000,
  codec: 'flac',
  container: 'flac',
  bitrateKbps: 1014,
  bitrateMode: 'lossless',
  sampleRateHz: 96_000,
  channels: 2,
  fileSizeBytes: 50_000_000,
  sha256: 'sha',
  metadataConfidence: 'high',
  playCount: 12,
  lastPlayedAt: '2026-09-01T00:00:00Z',
  addedAt: '2026-12-20T00:00:00Z',
  updatedAt: '2026-12-20T00:00:00Z',
  hasCover: false,
  hasExternalCover: false,
  tagWriteStatus: 'none',
  tagWriteError: null,
};

const responses: Array<[RegExp, unknown]> = [
  [/^\/server\/stats$/, { trackCount: 3, albumCount: 1, artistCount: 1, totalFileSizeBytes: 100_000_000 }],
  [/^\/albums\?/, { items: [{ id: 'album-1', title: 'Midnight Bloom', albumArtistId: 'artist-1', albumArtistName: 'Nova Sol', year: 2025, trackCount: 4, durationMs: 800_000, addedAt: '2026-12-20T00:00:00Z', hasCover: false, hasExternalCover: false }], nextCursor: null }],
  [/^\/artists\?/, { items: [{ id: 'artist-1', name: 'Nova Sol', albumCount: 1, trackCount: 3, hasImage: false }], nextCursor: null }],
  [/^\/tracks\?/, { items: [track], nextCursor: null }],
  [/^\/genres\?/, { items: [{ id: 'genre-1', slug: 'synthwave', name: 'Synthwave', trackCount: 3 }], nextCursor: null }],
  [/^\/playlists\?/, { items: [], nextCursor: null }],
  [/^\/recommendations\/discovery/, { items: [{ track, reason: 'similar_to' }] }],
  [/^\/recommendations\/forgotten/, { items: [{ track, reason: 'rediscover' }] }],
  [/^\/server\/stats\/year-in-review/, { year: 2026, from: '', to: '', playCount: 10, totalMsPlayed: 3_600_000, completedCount: 8, uniqueTrackCount: 3, uniqueAlbumCount: 1, uniqueArtistCount: 1, firstPlayedAt: null, lastPlayedAt: null, byMonth: [], topTracks: [], generatedAt: '' }],
  [/^\/server\/stats\/artists/, { items: [{ artistId: 'artist-1', name: 'Nova Sol', playCount: 10, totalMsPlayed: 3_600_000, lastPlayedAt: null }], from: '', to: '', generatedAt: '' }],
];

vi.mock('../lib/api', () => ({
  get: vi.fn((path: string) => {
    const match = responses.find(([pattern]) => pattern.test(path));
    if (!match) return Promise.reject(new Error(`unexpected ${path}`));
    return Promise.resolve(match[1]);
  }),
  queryString: (params: Record<string, string | number | boolean | null | undefined>) => {
    const parts = Object.entries(params)
      .filter(([, value]) => value !== undefined && value !== null && value !== '')
      .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`);
    return parts.length ? `?${parts.join('&')}` : '';
  },
  Page: undefined,
}));

beforeEach(() => {
  usePlayer.getState().clearQueue();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('HomePage', () => {
  it('renders real sections and starts playback from the hero', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByRole('heading', { name: /Welcome back/ })).toBeTruthy());
    await waitFor(() => expect(screen.getByRole('heading', { name: /Made for you/ })).toBeTruthy());
    expect(screen.getAllByText(/Fresh in your library/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Glass Horizon').length).toBeGreaterThan(0);
    expect(screen.getByText(/not played in 30\+ days/)).toBeTruthy();
    const hero = container.querySelector('.hero-continue');
    expect(hero?.classList.contains('is-paused')).toBe(true);

    const play = screen.getByRole('button', { name: 'Play' });
    fireEvent.click(play);
    await waitFor(() => expect(usePlayer.getState().queue[0]?.id).toBe('track-1'));
    await waitFor(() => expect(hero?.classList.contains('is-paused')).toBe(false));
  });

  it('labels the alphabetical artist fallback as library artists, not monthly top artists', async () => {
    const entry = responses.find(([pattern]) => pattern.source.includes('stats\\/artists'));
    expect(entry).toBeTruthy();
    const original = entry![1];
    entry![1] = { items: [], from: '', to: '', generatedAt: '' };
    try {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <HomePage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
      expect(
        await screen.findByRole('heading', { name: /Artists in your library/ }),
      ).toBeTruthy();
      expect(screen.queryByRole('heading', { name: /Top artists this month/ })).toBeNull();
    } finally {
      entry![1] = original;
    }
  });
});
