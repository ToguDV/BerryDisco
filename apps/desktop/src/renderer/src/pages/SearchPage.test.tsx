// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchResults, ServerInfo, SessionState, Track } from '@berrydisco/contracts';
import { SearchPage } from './SearchPage';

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

vi.mock('../components/TrackTable', () => ({
  TrackTable: ({ tracks, label }: { tracks: Track[]; label: string }) => (
    <div data-testid="search-tracks" data-label={label}>
      {tracks.map((track) => (
        <span key={track.id}>{track.title}</span>
      ))}
    </div>
  ),
}));

function serverInfo(capable: boolean): ServerInfo {
  return {
    name: 'BerryDisco',
    version: '1.0.0',
    apiVersion: 'v1',
    capabilities: capable ? ['search'] : [],
    limits: { maxUploadBytes: 1, allowedCodecs: [], maxTrackDurationSec: 1 },
    features: {
      uploadResume: true,
      dedupeBySha256: true,
      rangeStreaming: true,
      transcodeCache: false,
      smartCollections: true,
      playbackEvents: true,
      search: capable,
      statsDetail: false,
      multiDeviceResume: false,
      externalEnrichment: false,
      recommendations: false,
      totp: false,
      soulseek: false,
      lyrics: false,
    },
  } as ServerInfo;
}

const seededTrack = {
  id: 'track-1',
  title: 'Midnight Bloom',
  albumId: 'album-1',
  albumTitle: 'Midnight Bloom',
  albumArtistId: 'artist-1',
  albumArtistName: 'Nova Sol',
  artists: [{ id: 'artist-1', name: 'Nova Sol' }],
  genreName: null,
  trackNo: 1,
  discNo: 1,
  durationMs: 200_000,
  container: 'flac',
  sampleRateHz: 44_100,
  bitrateKbps: 900,
  hasCover: false,
  metadataConfidence: 'high',
} as unknown as Track;

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/search']}>
        <Routes>
          <Route path="/search" element={<SearchPage />} />
          <Route path="/tracks" element={<div>All tracks route</div>} />
        </Routes>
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
  api.get.mockImplementation(async () => ({
    query: 'static',
    nextCursors: { tracks: null, albums: null, artists: null },
    tracks: [seededTrack],
    albums: [
      { id: 'album-1', title: 'Midnight Bloom', albumArtistName: 'Nova Sol', year: 2025, trackCount: 2 },
    ],
    artists: [{ id: 'artist-1', name: 'Nova Sol', trackCount: 2, albumCount: 1, hasImage: false }],
  }) as unknown as SearchResults);
});

afterEach(() => {
  cleanup();
});

describe('SearchPage', () => {
  it('redirects when the server has no search capability', async () => {
    sessionHolder.current = { ...sessionHolder.current!, serverInfo: serverInfo(false) };
    renderPage();
    expect(await screen.findByText('All tracks route')).toBeTruthy();
    expect(api.get).not.toHaveBeenCalled();
  });

  it('keeps the accessible Search textbox and Search tracks label and shows grouped results', async () => {
    renderPage();

    expect(screen.getByRole('heading', { name: 'Search' })).toBeTruthy();
    expect(screen.getByText('SEARCH')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Tracks' })).toBeTruthy();
    const input = screen.getByRole('textbox', { name: 'Search' });
    expect(input).toBeTruthy();

    fireEvent.change(input, { target: { value: 'static' } });

    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/search?q=static&limit=10'));
    expect(await screen.findByTestId('search-tracks')).toBeTruthy();
    expect(screen.getByTestId('search-tracks').getAttribute('data-label')).toBe('Search tracks');
    expect(screen.getByTestId('search-tracks').textContent).toContain('Midnight Bloom');
    expect(screen.getByText('Albums')).toBeTruthy();
    expect(screen.getByText('Artists')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Open command palette/ })).toBeTruthy();
  });

  it('echoes the query in the no-results empty state', async () => {
    api.get.mockResolvedValue({
      query: 'zzz',
      nextCursors: { tracks: null, albums: null, artists: null },
      tracks: [],
      albums: [],
      artists: [],
    });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: 'Search' }), {
      target: { value: 'zzz' },
    });

    expect(await screen.findByText('No results for “zzz”')).toBeTruthy();
  });
});
