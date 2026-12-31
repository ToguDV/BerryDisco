// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Album, Artist, ServerInfo, SessionState, Track } from '@berrydisco/contracts';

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
  useMediaBaseUrl: () => null,
}));

vi.mock('../components/TrackTable', () => ({
  TrackTable: ({ tracks }: { tracks: Track[] }) => <div data-testid="track-table">{tracks.length} tracks</div>,
}));

vi.mock('../components/Artwork', () => ({
  Artwork: () => null,
  AlbumArtwork: () => null,
  ArtistArtwork: () => null,
  TrackArtwork: () => null,
}));

import { ArtistPage } from './ArtistPage';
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
    hasExternalCover: false,
    tagWriteStatus: 'none',
    tagWriteError: null,
  };
}

const artistFixture: Artist = {
  id: 'artist-1',
  name: 'Aphex Twin',
  sortName: 'Aphex Twin',
  albumCount: 1,
  trackCount: 1,
  hasImage: false,
};

const albumFixture: Album = {
  id: 'album-1',
  title: 'Selected Album',
  albumArtistId: 'artist-1',
  albumArtistName: 'Aphex Twin',
  year: 2026,
  trackCount: 1,
  durationMs: 180_000,
  addedAt: '2026-12-10T00:00:00Z',
  hasCover: false,
  hasExternalCover: false,
};

type EnrichmentGate = 'off' | 'capability-only' | 'feature-only' | 'on';

function serverInfo(recommendations: boolean, enrichment: EnrichmentGate = 'off'): ServerInfo {
  const capabilities = [
    ...(recommendations ? ['recommendations'] : []),
    ...(enrichment === 'on' || enrichment === 'capability-only' ? ['enrichment.musicbrainz'] : []),
  ];
  return {
    name: 'BerryDisco',
    version: '0.1.1',
    apiVersion: 'v1',
    capabilities,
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
      externalEnrichment: enrichment === 'on' || enrichment === 'feature-only',
      recommendations: false,
      totp: false,
      soulseek: false,
      lyrics: false,
    },
  } as ServerInfo;
}

let radioImpl: () => Promise<unknown> = async () => ({
  items: [{ track: track('t-2'), reason: 'similar_to' }],
});
let artistImpl: () => Promise<unknown> = async () => artistFixture;
let relatedImpl: () => Promise<unknown> = async () => ({ items: [], total: 0 });

function renderArtist(recommendations: boolean, enrichment: EnrichmentGate = 'off') {
  sessionHolder.current = {
    signedIn: true,
    serverUrl: 'http://localhost:4310',
    user: null,
    serverInfo: serverInfo(recommendations, enrichment),
    deviceId: 'device-1',
    encryptionAvailable: true,
    mediaBaseUrl: null,
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/artists/artist-1']}>
        <Routes>
          <Route path="/artists/:artistId" element={<ArtistPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.get.mockReset();
  api.request.mockReset();
  usePlayer.getState().clearQueue();
  radioImpl = async () => ({ items: [{ track: track('t-2'), reason: 'similar_to' }] });
  artistImpl = async () => artistFixture;
  relatedImpl = async () => ({ items: [], total: 0 });
  api.get.mockImplementation(async (path: string) => {
    if (path.startsWith('/recommendations/radio')) return radioImpl();
    if (path === '/artists/artist-1/related?limit=4') return relatedImpl();
    if (path === '/artists/artist-1') return artistImpl();
    if (path.startsWith('/albums')) return { items: [albumFixture], nextCursor: null, total: 1 };
    if (path.startsWith('/tracks')) return { items: [track('t-1')], nextCursor: null, total: 1 };
    throw new Error(`unexpected path ${path}`);
  });
});

afterEach(() => {
  cleanup();
});

describe('ArtistPage radio', () => {
  it('starts radio from the artist seed and queues it under the artist name', async () => {
    renderArtist(true);
    expect(await screen.findByRole('heading', { name: 'Aphex Twin' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Play radio' }));

    await waitFor(() => expect(usePlayer.getState().queue.map((queued) => queued.id)).toEqual(['t-2']));
    expect(usePlayer.getState().contextLabel).toBe('Aphex Twin');
    expect(usePlayer.getState().reasons).toEqual({ 't-2': 'similar_to' });
    const radioPath = api.get.mock.calls.map(([path]) => String(path)).find((path) => path.includes('/recommendations/radio'));
    expect(radioPath).toBe('/recommendations/radio?seedType=artist&seedId=artist-1&limit=50');
  });

  it('hides Play radio when the server did not advertise recommendations', async () => {
    renderArtist(false);
    expect(await screen.findByRole('heading', { name: 'Aphex Twin' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Play radio' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Play artist' })).toBeTruthy();
  });

  it('shows the failure line and a retry when radio fails', async () => {
    radioImpl = async () => {
      throw new Error('not_found');
    };
    renderArtist(true);
    expect(await screen.findByRole('heading', { name: 'Aphex Twin' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Play radio' }));

    expect(await screen.findByText('That item is no longer in your library.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(usePlayer.getState().queue).toEqual([]);
  });

  it('shows the error banner and a way back when the artist cannot load', async () => {
    artistImpl = async () => {
      throw new Error('not_found');
    };
    renderArtist(true);

    expect(await screen.findByText('That item is no longer in your library.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
  });
});

describe('ArtistPage related artists', () => {
  it('fills More artists from the related route instead of the alphabetical catalogue', async () => {
    relatedImpl = async () => ({
      items: [
        { ...artistFixture, id: 'artist-2', name: 'Genre Twin' },
        { ...artistFixture, id: 'artist-3', name: 'Alpha Related' },
      ],
      total: 2,
    });
    renderArtist(false);
    expect(await screen.findByRole('heading', { name: 'Aphex Twin' })).toBeTruthy();
    expect(await screen.findByText('Genre Twin')).toBeTruthy();
    expect(screen.getByText('Alpha Related')).toBeTruthy();
    const paths = api.get.mock.calls.map(([path]) => String(path));
    expect(paths).toContain('/artists/artist-1/related?limit=4');
    expect(paths.some((path) => path.startsWith('/artists?'))).toBe(false);
  });

  it('hides More artists when no artist is related', async () => {
    renderArtist(false);
    expect(await screen.findByRole('heading', { name: 'Aphex Twin' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'More artists' })).toBeNull();
  });
});

describe('ArtistPage enrichment gating', () => {
  it('shows the automatic Metadata section when capability and externalEnrichment are on', async () => {
    renderArtist(false, 'on');
    expect(await screen.findByRole('heading', { name: 'Aphex Twin' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Metadata' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /MusicBrainz/ })).toBeNull();
  });

  it('hides the Metadata section when the feature flag is off', async () => {
    renderArtist(false, 'capability-only');
    expect(await screen.findByRole('heading', { name: 'Aphex Twin' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Metadata' })).toBeNull();
  });

  it('hides the Metadata section when the capability is absent', async () => {
    renderArtist(false, 'feature-only');
    expect(await screen.findByRole('heading', { name: 'Aphex Twin' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Metadata' })).toBeNull();
  });

  it('polls every 5 seconds while enrichment is missing and stops once facts arrive', async () => {
    vi.useFakeTimers();
    try {
      let artistCalls = 0;
      artistImpl = async () => {
        artistCalls += 1;
        if (artistCalls === 1) return artistFixture;
        return {
          ...artistFixture,
          enrichment: {
            source: 'musicbrainz',
            musicbrainzId: 'f22942d8-1f0c-4c3d-9e2d-1a2b3c4d5e6f',
            name: 'Aphex Twin',
            sortName: 'Aphex Twin',
            type: 'Person',
            area: 'Cornwall',
            beginDate: '1971-08-18',
            endDate: null,
            disambiguation: null,
            tags: ['ambient'],
            fetchedAt: '2026-12-22T10:00:00.000Z',
          },
        };
      };
      renderArtist(false, 'on');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByRole('heading', { name: 'Aphex Twin' })).toBeTruthy();
      expect(artistCalls).toBe(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(artistCalls).toBe(2);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
      expect(artistCalls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops polling after the bounded 60 s window when enrichment never arrives', async () => {
    vi.useFakeTimers();
    try {
      artistImpl = async () => artistFixture;
      renderArtist(false, 'on');
      const calls = (): number =>
        api.get.mock.calls.filter(([path]) => path === '/artists/artist-1').length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(calls()).toBe(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(calls()).toBe(2);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000);
      });
      const settled = calls();
      expect(settled).toBe(13);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_000);
      });
      expect(calls()).toBe(settled);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ArtistPage complete queues and pagination', () => {
  it('Play artist queues every cursor page instead of the first feed page', async () => {
    const pageOne = [track('artist-1'), track('artist-2')];
    const pageTwo = [track('artist-3')];
    artistImpl = async () => ({ ...artistFixture, trackCount: 3 });
    api.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/recommendations/radio')) return { items: [] };
      if (path === '/artists/artist-1/related?limit=4') return { items: [], total: 0 };
      if (path === '/artists/artist-1') return artistImpl();
      if (path.startsWith('/albums')) return { items: [albumFixture], nextCursor: null, total: 1 };
      if (path.startsWith('/tracks')) {
        if (path.includes('limit=100')) return { items: [track('feed-1')], nextCursor: null, total: 1 };
        if (path.includes('cursor=artist-next')) return { items: pageTwo, nextCursor: null, total: 3 };
        return { items: pageOne, nextCursor: 'artist-next', total: 3 };
      }
      throw new Error(`unexpected path ${path}`);
    });
    renderArtist(false);
    expect(await screen.findByRole('heading', { name: 'Aphex Twin' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Play artist' }));

    await waitFor(() =>
      expect(usePlayer.getState().queue.map((item) => item.id)).toEqual([
        'artist-1',
        'artist-2',
        'artist-3',
      ]),
    );
    const calls = api.get.mock.calls.map(([path]) => String(path));
    expect(calls.some((path) => path.includes('artistId=artist-1') && path.includes('limit=200') && path.includes('sort=-playCount'))).toBe(true);
    expect(calls.some((path) => path.includes('cursor=artist-next'))).toBe(true);
  });

  it('Add to queue appends all artist pages', async () => {
    const pageOne = [track('artist-1')];
    const pageTwo = [track('artist-2')];
    artistImpl = async () => ({ ...artistFixture, trackCount: 2 });
    api.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/recommendations/radio')) return { items: [] };
      if (path === '/artists/artist-1/related?limit=4') return { items: [], total: 0 };
      if (path === '/artists/artist-1') return artistImpl();
      if (path.startsWith('/albums')) return { items: [albumFixture], nextCursor: null, total: 1 };
      if (path.startsWith('/tracks')) {
        if (path.includes('limit=100')) return { items: [track('feed-1')], nextCursor: null, total: 1 };
        if (path.includes('cursor=artist-next')) return { items: pageTwo, nextCursor: null, total: 2 };
        return { items: pageOne, nextCursor: 'artist-next', total: 2 };
      }
      throw new Error(`unexpected path ${path}`);
    });
    renderArtist(false);
    expect(await screen.findByRole('heading', { name: 'Aphex Twin' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Add to queue' }));

    await waitFor(() =>
      expect(usePlayer.getState().queue.map((item) => item.id)).toEqual(['artist-1', 'artist-2']),
    );
  });

  it('Load more reaches albums past the first page', async () => {
    const firstAlbum = { ...albumFixture, id: 'album-1', title: 'First Album' };
    const secondAlbum = { ...albumFixture, id: 'album-2', title: 'Second Album' };
    api.get.mockImplementation(async (path: string) => {
      if (path === '/artists/artist-1') return artistFixture;
      if (path === '/artists/artist-1/related?limit=4') return { items: [], total: 0 };
      if (path.startsWith('/recommendations/radio')) return { items: [] };
      if (path.startsWith('/albums')) {
        if (path.includes('cursor=album-next')) {
          return { items: [secondAlbum], nextCursor: null, total: 2 };
        }
        return { items: [firstAlbum], nextCursor: 'album-next', total: 2 };
      }
      if (path.startsWith('/tracks')) return { items: [track('t-1')], nextCursor: null, total: 1 };
      throw new Error(`unexpected path ${path}`);
    });
    renderArtist(false);
    expect(await screen.findByText('First Album')).toBeTruthy();
    expect(screen.queryByText('Second Album')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));

    expect(await screen.findByText('Second Album')).toBeTruthy();
  });
});
