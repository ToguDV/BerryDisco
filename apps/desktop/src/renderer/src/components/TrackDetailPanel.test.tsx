// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  TrackArtwork: () => null,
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
    hasExternalCover: false,
    tagWriteStatus: 'none',
    tagWriteError: null,
  };
}

function serverInfo(enrichment: boolean, tagWrite = false): ServerInfo {
  return {
    name: 'BerryDisco',
    version: '0.1.1',
    apiVersion: 'v1',
    capabilities: [
      ...(enrichment ? ['enrichment.musicbrainz'] : []),
      ...(tagWrite ? ['library.patch.tag-writeback'] : []),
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

function renderPanel(enrichment: boolean, tagWrite = false) {
  sessionHolder.current = {
    signedIn: true,
    serverUrl: 'http://localhost:4310',
    user: null,
    serverInfo: serverInfo(enrichment, tagWrite),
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
  useUi.getState().dismissToast();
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

describe('TrackDetailPanel tag write-back', () => {
  it('keeps the panel open while pending and closes with Track saved once written', async () => {
    let getCalls = 0;
    api.get.mockImplementation(async (path: string) => {
      if (path === '/tracks/track-1') {
        getCalls += 1;
        if (getCalls === 1) return track();
        if (getCalls === 2) return { ...track(), title: 'Xtal Edited', tagWriteStatus: 'pending' };
        return { ...track(), title: 'Xtal Edited', tagWriteStatus: 'written' };
      }
      if (path.startsWith('/genres')) return { items: [], nextCursor: null, total: 0 };
      if (path.startsWith('/playlists')) return { items: [], nextCursor: null, total: 0 };
      throw new Error(`unexpected path ${path}`);
    });
    api.request.mockResolvedValue({
      ...track(),
      title: 'Xtal Edited',
      tagWriteStatus: 'pending',
    });
    renderPanel(false, true);
    await screen.findByRole('button', { name: 'Save changes' });

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Xtal Edited' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(api.request).toHaveBeenCalledWith('PATCH', '/tracks/track-1', {
        title: 'Xtal Edited',
      }),
    );
    expect(await screen.findByText('Saving tags to the file…')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeTruthy();
    expect(useUi.getState().toast?.message).toBeUndefined();

    await waitFor(() => expect(useUi.getState().toast?.message).toBe('Track saved'), {
      timeout: 3_000,
    });
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(getCalls).toBeGreaterThanOrEqual(3);
  });

  it('shows a failed file write with Retry instead of claiming the file was written', async () => {
    let getCalls = 0;
    api.get.mockImplementation(async (path: string) => {
      if (path === '/tracks/track-1') {
        getCalls += 1;
        if (getCalls === 1) return track();
        return {
          ...track(),
          title: 'Xtal Edited',
          tagWriteStatus: 'failed',
          tagWriteError: 'read_only',
        };
      }
      if (path.startsWith('/genres')) return { items: [], nextCursor: null, total: 0 };
      if (path.startsWith('/playlists')) return { items: [], nextCursor: null, total: 0 };
      throw new Error(`unexpected path ${path}`);
    });
    api.request.mockResolvedValueOnce({
      ...track(),
      title: 'Xtal Edited',
      tagWriteStatus: 'pending',
    });
    renderPanel(false, true);
    await screen.findByRole('button', { name: 'Save changes' });

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Xtal Edited' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(
      await screen.findByText(
        'Saved to your library, but the file was not updated: the file is read-only.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeTruthy();
    expect(useUi.getState().toast?.message).toBeUndefined();

    api.request.mockResolvedValueOnce({
      ...track(),
      title: 'Xtal Edited',
      tagWriteStatus: 'pending',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(2));
    expect(api.request.mock.calls[1]).toEqual([
      'PATCH',
      '/tracks/track-1',
      { title: 'Xtal Edited' },
    ]);
  });

  it('explains an unsupported container instead of closing with Track saved', async () => {
    api.request.mockResolvedValue({
      ...track(),
      title: 'Xtal Edited',
      tagWriteStatus: 'unsupported',
      tagWriteError: 'unsupported_container',
    });
    renderPanel(false, true);
    await screen.findByRole('button', { name: 'Save changes' });

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Xtal Edited' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(
      await screen.findByText(
        'Saved to your library only: this container cannot be tagged in place. This edit will not survive a rescan.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(useUi.getState().toast?.message).toBeUndefined();
  });

  it('times out waiting for the file write with an honest message, stops polling and resumes on Retry', async () => {
    vi.useFakeTimers();
    try {
      let written = false;
      let trackGets = 0;
      api.get.mockImplementation(async (path: string) => {
        if (path === '/tracks/track-1') {
          trackGets += 1;
          if (trackGets === 1) return track();
          return {
            ...track(),
            title: 'Xtal Edited',
            tagWriteStatus: written ? 'written' : 'pending',
          };
        }
        if (path.startsWith('/genres')) return { items: [], nextCursor: null, total: 0 };
        if (path.startsWith('/playlists')) return { items: [], nextCursor: null, total: 0 };
        throw new Error(`unexpected path ${path}`);
      });
      api.request.mockResolvedValue({
        ...track(),
        title: 'Xtal Edited',
        tagWriteStatus: 'pending',
      });
      renderPanel(false, true);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByRole('button', { name: 'Save changes' })).toBeTruthy();

      fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Xtal Edited' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByText('Saving tags to the file…')).toBeTruthy();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_500);
      });
      expect(screen.queryByText('Saving tags to the file…')).toBeNull();
      expect(screen.getByText('Saving tags to the file timed out.')).toBeTruthy();
      const callsAtTimeout = trackGets;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(trackGets).toBe(callsAtTimeout);

      written = true;
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(trackGets).toBeGreaterThan(callsAtTimeout);
      expect(useUi.getState().toast?.message).toBe('Track saved');
    } finally {
      vi.useRealTimers();
    }
  });

  it('is a modal dialog and closes on Escape even when focus is inside a text field', async () => {
    renderPanel(false);
    const dialog = await screen.findByRole('dialog', { name: 'Track details' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const album = await screen.findByLabelText('Album');
    album.focus();
    expect(document.activeElement).toBe(album);
    fireEvent.keyDown(album, { key: 'Escape' });
    await waitFor(() => expect(useUi.getState().panel).toBeNull());
  });

  it('keeps the track panel backdrop clickable while the dock background is inert', async () => {
    sessionHolder.current = {
      signedIn: true,
      serverUrl: 'http://localhost:4310',
      user: null,
      serverInfo: serverInfo(false),
      deviceId: 'device-1',
      encryptionAvailable: true,
      mediaBaseUrl: null,
    };
    useUi.getState().openTrack('track-1');
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <div className="player-dock">
          <button type="button" className="dock-info">
            Dock
          </button>
        </div>
        <TrackDetailPanel />
      </QueryClientProvider>,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Track details' });
    const scrim = document.querySelector<HTMLElement>('.overlay-scrim')!;
    const dock = document.querySelector<HTMLElement>('.player-dock')!;
    const trigger = document.querySelector<HTMLButtonElement>('.player-dock .dock-info')!;
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(dock.hasAttribute('inert')).toBe(true);
    expect(dock.getAttribute('aria-hidden')).toBe('true');
    expect(scrim.hasAttribute('inert')).toBe(false);
    expect(scrim.getAttribute('aria-hidden')).toBeNull();

    fireEvent.click(scrim);
    await waitFor(() => expect(useUi.getState().panel).toBeNull());
    expect(document.activeElement).toBe(trigger);
    expect(dock.hasAttribute('inert')).toBe(false);
  });
});
