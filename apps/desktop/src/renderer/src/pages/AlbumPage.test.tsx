// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Album, ServerInfo, SessionState, Track } from '@berrydisco/contracts';

const api = vi.hoisted(() => ({ get: vi.fn(), request: vi.fn() }));
const sessionHolder = vi.hoisted(() => ({ current: undefined as SessionState | undefined }));

vi.mock('../lib/api', () => ({
  get: api.get,
  request: api.request,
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
  useMediaBaseUrl: () => sessionHolder.current?.mediaBaseUrl ?? null,
}));

vi.mock('../components/Artwork', () => ({
  Artwork: () => null,
  AlbumArtwork: () => null,
  ArtistArtwork: () => null,
  TrackArtwork: () => null,
}));

vi.mock('../components/TrackTable', () => ({
  TrackTable: () => <div data-testid="track-table" />,
}));

import { AlbumPage } from './AlbumPage';
import { usePlayer } from '../store/player';

const albumFixture: Album = {
  id: 'album-1',
  title: 'Selected Album',
  albumArtistId: 'artist-1',
  albumArtistName: 'Aphex Twin',
  year: 1992,
  trackCount: 1,
  durationMs: 180_000,
  addedAt: '2026-12-10T00:00:00Z',
  hasCover: false,
  hasExternalCover: false,
};

function track(id = 'track-1', extra: Partial<Track> = {}): Track {
  return {
    id,
    title: id === 'track-1' ? 'Xtal' : `Track ${id}`,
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
    hasExternalCover: false,
    tagWriteStatus: 'none',
    tagWriteError: null,
    ...extra,
  };
}

function serverInfo(enrichment: boolean): ServerInfo {
  return {
    name: 'BerryDisco',
    version: '0.1.1',
    apiVersion: 'v1',
    capabilities: [
      ...(enrichment ? ['enrichment.musicbrainz'] : []),
      ...(enrichment ? ['recommendations'] : []),
    ],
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
      soulseek: false,
      lyrics: false,
    },
  } as ServerInfo;
}

function renderAlbum(enrichment: boolean, mediaBaseUrl: string | null = null) {
  sessionHolder.current = {
    signedIn: true,
    serverUrl: 'http://localhost:4310',
    user: null,
    serverInfo: serverInfo(enrichment),
    deviceId: 'device-1',
    encryptionAvailable: true,
    mediaBaseUrl,
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/albums/album-1']}>
        <Routes>
          <Route path="/albums/:albumId" element={<AlbumPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

let albumImpl: () => Promise<unknown>;

beforeEach(() => {
  api.get.mockReset();
  api.request.mockReset();
  usePlayer.getState().clearQueue();
  albumImpl = async () => albumFixture;
  api.get.mockImplementation(async (path: string) => {
    if (path === '/albums/album-1') return albumImpl();
    if (path.startsWith('/tracks')) return { items: [track()], nextCursor: null, total: 1 };
    throw new Error(`unexpected path ${path}`);
  });
});

afterEach(() => {
  cleanup();
});

describe('AlbumPage enrichment polling', () => {
  it('polls while enrichment is missing and stops once facts arrive', async () => {
    vi.useFakeTimers();
    try {
      let albumCalls = 0;
      albumImpl = async () => {
        albumCalls += 1;
        if (albumCalls === 1) return albumFixture;
        return {
          ...albumFixture,
          enrichment: {
            source: 'musicbrainz',
            musicbrainzId: '3a6f2e1c-9b7d-4a5e-8c6f-0d1e2f3a4b5c',
            title: 'Selected Album',
            artistCredit: 'Aphex Twin',
            firstReleaseDate: '1992-02-12',
            primaryType: 'Album',
            secondaryTypes: [],
            tags: ['ambient'],
            genres: ['ambient'],
            links: [{ type: 'discogs', url: 'https://www.discogs.com/master/1' }],
            fetchedAt: '2026-12-22T10:00:00.000Z',
          },
        };
      };
      renderAlbum(true);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByRole('heading', { name: 'Selected Album' })).toBeTruthy();
      expect(screen.getByRole('heading', { name: 'Metadata' })).toBeTruthy();
      expect(albumCalls).toBe(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(albumCalls).toBe(2);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(albumCalls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not poll and hides Metadata when enrichment is disabled', async () => {
    vi.useFakeTimers();
    try {
      renderAlbum(false);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.queryByRole('heading', { name: 'Metadata' })).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      const albumCalls = api.get.mock.calls.filter(([path]) => path === '/albums/album-1').length;
      expect(albumCalls).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('AlbumPage complete tracks and embedded cover', () => {
  it('queues every album track page for Play and Add to queue', async () => {
    const pageOne = [track('track-2', { discNo: 1, trackNo: 2 })];
    const pageTwo = [track('track-1', { discNo: 1, trackNo: 1 })];
    api.get.mockImplementation(async (path: string) => {
      if (path === '/albums/album-1') return { ...albumFixture, trackCount: 2 };
      if (path.startsWith('/albums?')) return { items: [], nextCursor: null, total: 0 };
      if (path.startsWith('/genres')) return { items: [], nextCursor: null, total: 0 };
      if (path.startsWith('/playlists')) return { items: [], nextCursor: null, total: 0 };
      if (path.startsWith('/tracks')) {
        if (path.includes('cursor=album-next')) return { items: pageTwo, nextCursor: null, total: 2 };
        return { items: pageOne, nextCursor: 'album-next', total: 2 };
      }
      throw new Error(`unexpected path ${path}`);
    });
    renderAlbum(false);
    expect(await screen.findByRole('heading', { name: 'Selected Album' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(usePlayer.getState().queue.map((item) => item.id)).toEqual(['track-1', 'track-2']);

    fireEvent.click(screen.getByRole('button', { name: 'Add to queue' }));
    expect(usePlayer.getState().queue.map((item) => item.id)).toEqual([
      'track-1',
      'track-2',
      'track-1',
      'track-2',
    ]);
  });

  it('uses the embedded track cover for the album hero instead of the enrichment route', async () => {
    api.get.mockImplementation(async (path: string) => {
      if (path === '/albums/album-1') return { ...albumFixture, hasCover: true };
      if (path.startsWith('/albums?')) return { items: [], nextCursor: null, total: 0 };
      if (path.startsWith('/tracks')) {
        return {
          items: [track('track-1', { hasCover: true })],
          nextCursor: null,
          total: 1,
        };
      }
      throw new Error(`unexpected path ${path}`);
    });
    const { container } = renderAlbum(false, 'http://127.0.0.1:4321/secret');
    expect(await screen.findByRole('heading', { name: 'Selected Album' })).toBeTruthy();
    const bg = container.querySelector('.dh-bg');
    expect(bg?.getAttribute('style') ?? '').toContain('/cover/track-1');
    expect(bg?.getAttribute('style') ?? '').not.toContain('/album-cover/album-1');
  });

  it('falls back to the album external cover when the track has no embedded art', async () => {
    // A Soulseek download without an embedded picture: the album's only art is the cached
    // external cover, which the hero must still render (ADR-0029).
    api.get.mockImplementation(async (path: string) => {
      if (path === '/albums/album-1') return { ...albumFixture, hasExternalCover: true };
      if (path.startsWith('/albums?')) return { items: [], nextCursor: null, total: 0 };
      if (path.startsWith('/tracks')) {
        return {
          items: [track('track-1', { hasCover: false, hasExternalCover: true })],
          nextCursor: null,
          total: 1,
        };
      }
      throw new Error(`unexpected path ${path}`);
    });
    const { container } = renderAlbum(false, 'http://127.0.0.1:4321/secret');
    expect(await screen.findByRole('heading', { name: 'Selected Album' })).toBeTruthy();
    const bg = container.querySelector('.dh-bg');
    expect(bg?.getAttribute('style') ?? '').toContain('/album-cover/album-1');
    expect(bg?.getAttribute('style') ?? '').not.toContain('/cover/track-1');
  });
});
