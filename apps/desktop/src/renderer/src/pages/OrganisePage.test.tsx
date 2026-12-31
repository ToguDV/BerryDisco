// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrganisePlan, ServerInfo, SessionState } from '@berrydisco/contracts';
import { OrganisePage } from './OrganisePage';
import { useUi } from '../store/ui';

const api = vi.hoisted(() => ({ get: vi.fn(), request: vi.fn() }));
const sessionHolder = vi.hoisted(() => ({ current: undefined as SessionState | undefined }));

vi.mock('../lib/api', () => ({
  get: api.get,
  request: api.request,
}));

vi.mock('../lib/session', () => ({
  useSessionState: () => sessionHolder.current,
  useMediaBaseUrl: () => null,
}));

function serverInfo(capable: boolean): ServerInfo {
  return {
    name: 'BerryDisco',
    version: '1.0.0',
    apiVersion: 'v1',
    capabilities: capable ? ['library.organise'] : [],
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

function plan(overrides: Partial<OrganisePlan> = {}): OrganisePlan {
  return {
    generatedAt: '2026-12-23T00:00:00Z',
    summary: { tracks: 1, moves: 1, unchanged: 0, collisions: 0, blocked: 0 },
    truncated: false,
    entries: [
      {
        trackId: 'track-1',
        from: 'e2e-wrong-name.flac',
        to: 'Artist/Album/01 - Track.flac',
        collision: null,
      },
    ],
    ...overrides,
  };
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/organise']}>
        <OrganisePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.get.mockReset();
  api.request.mockReset();
  useUi.getState().dismissToast();
  sessionHolder.current = {
    signedIn: true,
    serverUrl: 'http://localhost:4310',
    user: null,
    serverInfo: serverInfo(true),
    deviceId: 'device-1',
    encryptionAvailable: true,
    mediaBaseUrl: null,
  };
  api.get.mockResolvedValue(plan());
  api.request.mockResolvedValue({ status: 'queued', jobId: 'job-1', queuedAt: '2026-12-23T00:00:00Z' });
});

afterEach(() => {
  cleanup();
});

describe('OrganisePage', () => {
  it('shows the dry-run diff and keeps the typed dialog confirmation flow', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Organise library' })).toBeTruthy();
    expect(await screen.findByText('e2e-wrong-name.flac')).toBeTruthy();
    expect(screen.getByText('Artist/Album/01 - Track.flac')).toBeTruthy();
    expect(screen.getByText('Renames real files')).toBeTruthy();
    expect(api.request).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Organise 1 track' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Type ORGANISE to confirm');
    const confirm = screen.getByRole('button', { name: 'Organise library' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('Type ORGANISE to confirm'), {
      target: { value: 'ORGANISE' },
    });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);

    await waitFor(() =>
      expect(api.request).toHaveBeenCalledWith('POST', '/library/organise/apply', { confirm: true }),
    );
    await waitFor(() => expect(useUi.getState().toast?.message).toBe('Organise queued'));
  });

  it('shows Library organised for a zero-move plan', async () => {
    api.get.mockResolvedValue(
      plan({ summary: { tracks: 1, moves: 0, unchanged: 1, collisions: 0, blocked: 0 }, entries: [] }),
    );
    renderPage();

    expect(await screen.findByText('Library organised')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Organise/ })).toBeNull();
  });

  it('shows collision and blocked facts from the real plan summary', async () => {
    api.get.mockResolvedValue({
      ...plan({
        summary: { tracks: 3, moves: 2, unchanged: 1, collisions: 1, blocked: 1 },
        truncated: true,
      }),
      entries: [
        {
          trackId: 'track-1',
          from: 'a.flac',
          to: 'Artist/Album/01 - A (2).flac',
          collision: { kind: 'case_insensitive', path: 'Artist/Album/01 - A.flac', suffix: 2 },
        },
      ],
    });
    renderPage();

    expect(await screen.findByText('Collision')).toBeTruthy();
    expect(screen.getByText('Artist/Album/01 - A.flac')).toBeTruthy();
    expect(screen.getAllByText('2 moves').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/blocked/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/shown/).length).toBeGreaterThan(0);
  });
});
