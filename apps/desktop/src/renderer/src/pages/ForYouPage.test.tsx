// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerInfo, SessionState, Track } from '@berrydisco/contracts';
import { ForYouPage } from './ForYouPage';
import { usePlayer } from '../store/player';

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
  TrackTable: ({
    tracks,
    label,
    reasons,
  }: {
    tracks: Track[];
    label: string;
    reasons?: ReadonlyMap<string, string>;
  }) => (
    <div data-testid="track-table" data-label={label}>
      {tracks.map((track) => (
        <span key={track.id}>
          {track.title}:{reasons?.get(track.id) ?? ''}
        </span>
      ))}
    </div>
  ),
}));

function track(id: string, title: string): Track {
  return {
    id,
    title,
    albumId: `album-${id}`,
    albumTitle: 'Album',
    albumArtistId: 'artist-1',
    albumArtistName: 'Artist',
    artists: [{ id: 'artist-1', name: 'Artist' }],
    genreId: null,
    genreSlug: null,
    genreName: null,
    trackNo: 1,
    discNo: 1,
    year: 2025,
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

function serverInfo(capable: boolean): ServerInfo {
  return {
    name: 'BerryDisco',
    version: '1.0.0',
    apiVersion: 'v1',
    capabilities: capable ? ['recommendations'] : [],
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
      externalEnrichment: false,
      recommendations: false,
      totp: false,
      soulseek: false,
      lyrics: false,
    },
  } as ServerInfo;
}

const tracks = [track('track-a', 'Track A'), track('track-b', 'Track B'), track('track-c', 'Track C')];

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/for-you']}>
        <Routes>
          <Route path="/for-you" element={<ForYouPage />} />
          <Route path="/tracks" element={<div>All tracks route</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.get.mockReset();
  usePlayer.getState().clearQueue();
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
    if (path.startsWith('/tracks')) return { items: tracks, nextCursor: null };
    if (path.startsWith('/recommendations/discovery')) {
      return {
        items: [
          { track: tracks[1], reason: 'because_you_play' },
          { track: tracks[2], reason: 'similar_to' },
        ],
      };
    }
    if (path.startsWith('/recommendations/forgotten')) {
      return { items: [{ track: tracks[0], reason: 'rediscover' }] };
    }
    if (path.startsWith('/recommendations/radio')) {
      return { items: [{ track: tracks[1], reason: 'similar_to' }] };
    }
    throw new Error(`unexpected path ${path}`);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ForYouPage', () => {
  it('keeps the library fallback when the server has no recommendations capability', async () => {
    sessionHolder.current = { ...sessionHolder.current!, serverInfo: serverInfo(false) };
    renderPage();

    expect(screen.getByRole('heading', { name: 'Recommendations' })).toBeTruthy();
    expect(screen.getByText('Nothing here')).toBeTruthy();
    expect(api.get).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Browse tracks' }));
    expect(await screen.findByText('All tracks route')).toBeTruthy();
  });

  it('shows real seed tracks, discovery cards and forgotten favourites with reasons', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'For you' })).toBeTruthy();
    expect(screen.getByText('MADE FOR YOU')).toBeTruthy();
    expect(await screen.findByText('Discovery mix')).toBeTruthy();
    expect(await screen.findByText('Forgotten favourites')).toBeTruthy();
    expect(screen.getByTestId('track-table').getAttribute('data-label')).toBe(
      'Forgotten favourites tracks',
    );
    expect(screen.getByTestId('track-table').textContent).toContain('Track A:rediscover');

    const card = await screen.findByRole('button', { name: /^Play Track C/ });
    expect(screen.getByText('Because you play')).toBeTruthy();
    fireEvent.click(card);

    const player = usePlayer.getState();
    expect(player.queue.map((entry) => entry.id)).toEqual(['track-b', 'track-c']);
    expect(player.index).toBe(1);
    expect(player.contextLabel).toBe('Discovery mix');
    expect(player.reasons).toEqual({
      'track-b': 'because_you_play',
      'track-c': 'similar_to',
    });
  });

  it('starts radio from a selected seed and Surprise me picks a real fetched track', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    renderPage();

    expect(await screen.findByRole('heading', { name: 'For you' })).toBeTruthy();
    const surprise = await screen.findByRole('button', { name: 'Surprise me' });
    fireEvent.click(surprise);
    expect(api.get).toHaveBeenCalledWith('/tracks?limit=6&sort=-addedAt');

    fireEvent.click(screen.getByRole('button', { name: 'Start radio' }));

    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith(
        '/recommendations/radio?seedType=track&seedId=track-b&limit=50',
      ),
    );
    await waitFor(() =>
      expect(usePlayer.getState().queue.map((entry) => entry.id)).toEqual(['track-b']),
    );
    expect(usePlayer.getState().contextLabel).toBe('Track B');
    expect(usePlayer.getState().reasons).toEqual({ 'track-b': 'similar_to' });
  });
});
