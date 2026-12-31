// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerInfo, SessionState, Track } from '@berrydisco/contracts';
import { NeedsReviewPage } from './NeedsReviewPage';
import { usePlayer } from '../store/player';
import { useUi } from '../store/ui';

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

vi.mock('../components/Artwork', () => ({
  Artwork: () => null,
  AlbumArtwork: () => null,
  ArtistArtwork: () => null,
  TrackArtwork: () => null,
}));

function track(id: string, title: string): Track {
  return {
    id,
    title,
    albumId: 'album-1',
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
    metadataConfidence: 'low',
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

function serverInfo(tagWrite = false): ServerInfo {
  return {
    name: 'BerryDisco',
    version: '1.0.0',
    apiVersion: 'v1',
    capabilities: tagWrite ? ['library.patch.tag-writeback'] : [],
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

const trackA = track('track-a', 'Track A');
const trackB = track('track-b', 'Track B');

function renderPage(tagWrite = false) {
  if (sessionHolder.current) {
    sessionHolder.current = { ...sessionHolder.current, serverInfo: serverInfo(tagWrite) };
  }
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <NeedsReviewPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.get.mockReset();
  api.request.mockReset();
  usePlayer.getState().clearQueue();
  useUi.getState().dismissToast();
  sessionHolder.current = {
    signedIn: true,
    serverUrl: 'http://localhost:4310',
    user: null,
    serverInfo: serverInfo(),
    deviceId: 'device-1',
    encryptionAvailable: true,
    mediaBaseUrl: null,
  };
  api.get.mockImplementation(async (path: string) => {
    if (path.startsWith('/tracks')) return { items: [trackA, trackB], nextCursor: null, total: 2 };
    if (path.startsWith('/genres')) return { items: [], nextCursor: null, total: 0 };
    throw new Error(`unexpected path ${path}`);
  });
});

afterEach(() => {
  cleanup();
});

describe('NeedsReviewPage', () => {
  it('keeps the Needs review table contract and saves only changed fields, then advances', async () => {
    const updated = { ...trackB, title: 'Track B fixed', year: 2024 };
    api.request.mockResolvedValue(updated);
    usePlayer.getState().playQueue([trackB], 0, 'Queue');
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Needs review' })).toBeTruthy();
    const table = await screen.findByRole('table', { name: 'Needs review' });
    expect(table.querySelectorAll('tbody tr[data-track-id]')).toHaveLength(2);
    expect(table.querySelector('tbody tr[data-track-id="track-a"]')).toBeTruthy();
    expect(table.querySelector('tbody tr[data-track-id="track-b"]')).toBeTruthy();

    fireEvent.click(within(table).getByRole('button', { name: /^Review Track B/ }));
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Track B');

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Track B fixed' } });
    fireEvent.change(screen.getByLabelText('Year'), { target: { value: '2024' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save & next' }));

    await waitFor(() =>
      expect(api.request).toHaveBeenCalledWith('PATCH', '/tracks/track-b', {
        title: 'Track B fixed',
        year: 2024,
      }),
    );
    await waitFor(() => expect(useUi.getState().toast?.message).toBe('Track saved'));
    expect(usePlayer.getState().queue[0]?.title).toBe('Track B fixed');
    await waitFor(() =>
      expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Track A'),
    );
  });

  it('Skip advances to the next review item without saving', async () => {
    renderPage();
    await screen.findByRole('table', { name: 'Needs review' });
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Track A');

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Track B');

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Track A');
    expect(api.request).not.toHaveBeenCalled();
  });

  it('shows a validation error and sends nothing when a required field is empty', async () => {
    renderPage();
    await screen.findByRole('table', { name: 'Needs review' });

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save & next' }));

    expect(await screen.findByText('That input is not valid.')).toBeTruthy();
    expect(api.request).not.toHaveBeenCalled();
  });

  it('shows Nothing to review when the low-confidence feed is empty', async () => {
    api.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/tracks')) return { items: [], nextCursor: null, total: 0 };
      throw new Error(`unexpected path ${path}`);
    });
    renderPage();
    expect(await screen.findByText('Nothing to review')).toBeTruthy();
  });
});

describe('NeedsReviewPage tag write-back', () => {
  it('waits for the file write to settle before advancing and claiming Track saved', async () => {
    sessionHolder.current = { ...sessionHolder.current!, serverInfo: serverInfo(true) };
    let resolveDetail: (value: unknown) => void = () => undefined;
    const detailPromise = new Promise<unknown>((resolve) => {
      resolveDetail = resolve;
    });
    api.request.mockResolvedValue({
      ...trackB,
      title: 'Track B fixed',
      tagWriteStatus: 'pending',
    });
    api.get.mockImplementation(async (path: string) => {
      if (path === '/tracks/track-b') return detailPromise;
      if (path.startsWith('/tracks')) return { items: [trackA, trackB], nextCursor: null, total: 2 };
      if (path.startsWith('/genres')) return { items: [], nextCursor: null, total: 0 };
      throw new Error(`unexpected path ${path}`);
    });
    renderPage(true);

    const table = await screen.findByRole('table', { name: 'Needs review' });
    fireEvent.click(within(table).getByRole('button', { name: /^Review Track B/ }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Track B fixed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save & next' }));

    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(api.get.mock.calls.some(([path]) => path === '/tracks/track-b')).toBe(true),
    );
    expect(screen.getByText('Saving tags to the file…')).toBeTruthy();
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Track B fixed');
    expect(useUi.getState().toast?.message).toBeUndefined();

    resolveDetail({
      ...trackB,
      title: 'Track B fixed',
      tagWriteStatus: 'written',
    });

    await waitFor(() => expect(useUi.getState().toast?.message).toBe('Track saved'));
    await waitFor(() =>
      expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Track A'),
    );
  });

  it('keeps the failed edit open with a Retry and never advances or claims Track saved', async () => {
    api.request.mockResolvedValue({
      ...trackB,
      title: 'Track B fixed',
      tagWriteStatus: 'pending',
    });
    api.get.mockImplementation(async (path: string) => {
      if (path === '/tracks/track-b') {
        return {
          ...trackB,
          title: 'Track B fixed',
          tagWriteStatus: 'failed',
          tagWriteError: 'file_missing',
        };
      }
      if (path.startsWith('/tracks')) return { items: [trackA, trackB], nextCursor: null, total: 2 };
      if (path.startsWith('/genres')) return { items: [], nextCursor: null, total: 0 };
      throw new Error(`unexpected path ${path}`);
    });
    renderPage(true);

    const table = await screen.findByRole('table', { name: 'Needs review' });
    fireEvent.click(within(table).getByRole('button', { name: /^Review Track B/ }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Track B fixed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save & next' }));

    expect(
      await screen.findByText(
        'Saved to your library, but the file was not updated: the audio file is missing.',
      ),
    ).toBeTruthy();
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Track B fixed');
    expect(useUi.getState().toast?.message).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(2));
  });

  it('times out waiting for the file write with Retry, stops polling and re-checks the track', async () => {
    vi.useFakeTimers();
    try {
      sessionHolder.current = { ...sessionHolder.current!, serverInfo: serverInfo(true) };
      let written = false;
      let detailCalls = 0;
      api.request.mockResolvedValue({
        ...trackB,
        title: 'Track B fixed',
        tagWriteStatus: 'pending',
      });
      api.get.mockImplementation(async (path: string) => {
        if (path === '/tracks/track-b') {
          detailCalls += 1;
          return {
            ...trackB,
            title: 'Track B fixed',
            tagWriteStatus: written ? 'written' : 'pending',
          };
        }
        if (path.startsWith('/tracks')) return { items: [trackA, trackB], nextCursor: null, total: 2 };
        if (path.startsWith('/genres')) return { items: [], nextCursor: null, total: 0 };
        throw new Error(`unexpected path ${path}`);
      });
      renderPage(true);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      const table = screen.getByRole('table', { name: 'Needs review' });
      fireEvent.click(within(table).getByRole('button', { name: /^Review Track B/ }));
      fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Track B fixed' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save & next' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByText('Saving tags to the file…')).toBeTruthy();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_500);
      });
      expect(screen.queryByText('Saving tags to the file…')).toBeNull();
      expect(screen.getByText('Saving tags to the file timed out.')).toBeTruthy();
      const callsAtTimeout = detailCalls;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(detailCalls).toBe(callsAtTimeout);

      written = true;
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(detailCalls).toBeGreaterThan(callsAtTimeout);
      expect(useUi.getState().toast?.message).toBe('Track saved');
      expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Track A');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps an unsupported container edit on the card with an index-only notice', async () => {
    api.request.mockResolvedValue({
      ...trackB,
      title: 'Track B fixed',
      tagWriteStatus: 'unsupported',
      tagWriteError: 'unsupported_container',
    });
    renderPage(true);

    const table = await screen.findByRole('table', { name: 'Needs review' });
    fireEvent.click(within(table).getByRole('button', { name: /^Review Track B/ }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Track B fixed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save & next' }));

    expect(
      await screen.findByText(
        'Saved to your library only: this container cannot be tagged in place. This edit will not survive a rescan.',
      ),
    ).toBeTruthy();
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Track B fixed');
    expect(useUi.getState().toast?.message).toBeUndefined();
  });
});
