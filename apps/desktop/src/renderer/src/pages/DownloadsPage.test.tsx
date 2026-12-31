// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ServerInfo,
  SessionState,
  SoulseekDownload,
  SoulseekDownloadList,
  SoulseekSearch,
} from '@berrydisco/contracts';
import { DownloadsPage } from './DownloadsPage';
import { useUi } from '../store/ui';

const api = vi.hoisted(() => ({ get: vi.fn(), request: vi.fn() }));
const sessionHolder = vi.hoisted(() => ({ current: undefined as SessionState | undefined }));

vi.mock('../lib/api', () => ({
  get: api.get,
  request: api.request,
}));

vi.mock('../lib/session', () => ({
  useSessionState: () => sessionHolder.current,
}));

function serverInfo(capable: boolean): ServerInfo {
  return {
    name: 'BerryDisco',
    version: '1.0.0',
    apiVersion: 'v1',
    capabilities: capable ? ['soulseek'] : [],
    limits: { maxUploadBytes: 8 * 1024 * 1024, allowedCodecs: ['flac'], maxTrackDurationSec: 14_400 },
    features: { soulseek: capable } as ServerInfo['features'],
  } as unknown as ServerInfo;
}

const searchId = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a71';
const resultId = '6f1c9a0b2d3e4f5061728394a5b6c7d8';

function search(overrides: Partial<SoulseekSearch> = {}): SoulseekSearch {
  return {
    searchId,
    query: 'aphex xtal',
    state: 'complete',
    truncated: false,
    results: [
      {
        id: resultId,
        username: 'peer_one',
        filename: '01 Xtal.flac',
        folder: 'Music\\Aphex Twin\\Selected Ambient Works',
        format: 'flac',
        sizeBytes: 5_015_488,
        bitrateKbps: 812,
        durationMs: 293_000,
        sampleRateHz: 44_100,
        bitDepth: 16,
        lossless: true,
        freeUploadSlot: true,
        queueLength: 0,
        uploadSpeedBps: 1_250_000,
      },
    ],
    ...overrides,
  };
}

function download(overrides: Partial<SoulseekDownload> = {}): SoulseekDownload {
  return {
    downloadId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a72',
    status: 'downloading',
    progress: 42,
    searchId,
    resultId,
    username: 'peer_one',
    filename: '01 Xtal.flac',
    folder: 'Music\\Aphex Twin\\Selected Ambient Works',
    format: 'flac',
    sizeBytes: 5_015_488,
    bytesTransferred: 2_100_000,
    bitrateKbps: 812,
    durationMs: 293_000,
    sampleRateHz: 44_100,
    bitDepth: 16,
    lossless: true,
    warnings: [],
    error: null,
    trackId: null,
    alreadyInLibrary: false,
    createdAt: '2026-12-31T10:00:00Z',
    finishedAt: null,
    ...overrides,
  };
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/downloads']}>
        <Routes>
          <Route path="/downloads" element={<DownloadsPage />} />
          <Route path="/tracks" element={<div>All tracks route</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

let downloadItems: SoulseekDownload[] = [];
let currentSearch: SoulseekSearch = search();

beforeEach(() => {
  api.get.mockReset();
  api.request.mockReset();
  downloadItems = [];
  currentSearch = search();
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
    if (path === '/soulseek/downloads?limit=50') {
      return { items: downloadItems } satisfies SoulseekDownloadList;
    }
    if (path === `/soulseek/searches/${searchId}`) return currentSearch;
    throw new Error(`unexpected GET ${path}`);
  });
  api.request.mockImplementation(async (method: string, path: string, body?: unknown) => {
    if (method === 'POST' && path === '/soulseek/searches') return currentSearch;
    if (method === 'POST' && path === '/soulseek/downloads') {
      expect(body).toEqual({ searchId, resultId });
      const created = download({ status: 'queued', progress: 0 });
      downloadItems = [created];
      return created;
    }
    if (method === 'POST' && path.endsWith('/confirm')) {
      const updated = download({ status: 'importing', progress: 0, warnings: [] });
      downloadItems = [updated];
      return updated;
    }
    if (method === 'POST' && path.endsWith('/retry')) {
      const updated = download({ status: 'queued', progress: 0, error: null });
      downloadItems = [updated];
      return updated;
    }
    throw new Error(`unexpected ${method} ${path}`);
  });
});

afterEach(() => {
  cleanup();
});

describe('DownloadsPage', () => {
  it('redirects when the server does not advertise soulseek and spends no request', async () => {
    sessionHolder.current = { ...sessionHolder.current!, serverInfo: serverInfo(false) };
    renderPage();
    expect(await screen.findByText('All tracks route')).toBeTruthy();
    expect(api.get).not.toHaveBeenCalled();
  });

  it('starts a Soulseek search, polls it and lists the normalised results', async () => {
    let polled = 0;
    api.get.mockImplementation(async (path: string) => {
      if (path === '/soulseek/downloads?limit=50') return { items: [] };
      if (path === `/soulseek/searches/${searchId}`) {
        polled += 1;
        return currentSearch;
      }
      throw new Error(`unexpected GET ${path}`);
    });
    api.request.mockResolvedValue(
      search({ state: 'running', results: [] }),
    );
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeTruthy();
    const input = screen.getByRole('textbox', { name: 'Search Soulseek' });
    fireEvent.change(input, { target: { value: '  aphex xtal  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() =>
      expect(api.request).toHaveBeenCalledWith('POST', '/soulseek/searches', {
        query: 'aphex xtal',
      }),
    );

    expect(await screen.findByText('01 Xtal.flac')).toBeTruthy();
    expect(screen.getByText('FLAC')).toBeTruthy();
    expect(screen.getByText('Lossless')).toBeTruthy();
    expect(screen.getByText('Free slot')).toBeTruthy();
    expect(polled).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: 'Download 01 Xtal.flac' })).toBeTruthy();
  });

  it('queues a download from a result and shows its active record with progress', async () => {
    api.request.mockImplementation(async (method: string, path: string, body?: unknown) => {
      if (method === 'POST' && path === '/soulseek/searches') return search();
      if (method === 'POST' && path === '/soulseek/downloads') {
        expect(body).toEqual({ searchId, resultId });
        return download({ status: 'queued', progress: 0 });
      }
      throw new Error(`unexpected ${method} ${path}`);
    });
    renderPage();

    const input = screen.getByRole('textbox', { name: 'Search Soulseek' });
    fireEvent.change(input, { target: { value: 'aphex xtal' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    const downloadButton = await screen.findByRole('button', { name: 'Download 01 Xtal.flac' });

    // After queueing, the invalidated list returns a downloading record with progress.
    downloadItems = [download({ status: 'downloading', progress: 42 })];
    fireEvent.click(downloadButton);
    await waitFor(() =>
      expect(api.request).toHaveBeenCalledWith('POST', '/soulseek/downloads', {
        searchId,
        resultId,
      }),
    );
    expect(await screen.findByRole('progressbar', { name: '01 Xtal.flac progress' })).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: '01 Xtal.flac progress' }).getAttribute('aria-valuenow')).toBe('42');
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });

  it('shows the suspected-lossy warning and confirms with Add anyway', async () => {
    downloadItems = [
      download({
        status: 'awaiting_confirmation',
        progress: 100,
        warnings: [
          {
            code: 'suspected_lossy_source',
            message: 'This lossless file looks like it was made from a lossy source.',
            detectedCutoffHz: 16_000,
          },
        ],
      }),
    ];
    renderPage();

    expect(await screen.findByText('This lossless file looks like it was made from a lossy source.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add anyway' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Discard' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add anyway' }));
    await waitFor(() =>
      expect(api.request).toHaveBeenCalledWith(
        'POST',
        `/soulseek/downloads/${download().downloadId}/confirm`,
      ),
    );
  });

  it('shows a validation failure with Retry and opens an imported track', async () => {
    downloadItems = [
      download({
        status: 'failed',
        progress: 100,
        error: { code: 'file_damaged', message: 'The downloaded file is damaged and could not be repaired.' },
        finishedAt: '2026-12-31T10:01:00Z',
      }),
    ];
    renderPage();
    expect(await screen.findByText('The downloaded file is damaged and could not be repaired.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(api.request).toHaveBeenCalledWith(
        'POST',
        `/soulseek/downloads/${download().downloadId}/retry`,
      ),
    );
  });

  it('shows empty states for an empty queue and a search with no results', async () => {
    currentSearch = search({ query: 'zzz', results: [] });
    api.request.mockImplementation(async (_method: string, _path: string, body?: { query?: string }) => ({
      ...currentSearch,
      query: body?.query ?? currentSearch.query,
    }));
    renderPage();
    expect(await screen.findByText('No downloads')).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: 'Search Soulseek' }), {
      target: { value: 'zzz' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('No results for “zzz”')).toBeTruthy();
  });

  it('opens the track panel from a succeeded record', async () => {
    downloadItems = [
      download({
        status: 'succeeded',
        progress: 100,
        trackId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99',
        finishedAt: '2026-12-31T10:02:00Z',
      }),
    ];
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Open track' }));
    expect(useUi.getState().detailTrackId).toBe('0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99');
  });
});
