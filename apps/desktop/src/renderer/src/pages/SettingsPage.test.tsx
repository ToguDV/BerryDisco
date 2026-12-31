// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerInfo, ServerStats, SessionState } from '@berrydisco/contracts';
import { SettingsPage } from './SettingsPage';
import { useUi } from '../store/ui';

const api = vi.hoisted(() => ({ get: vi.fn() }));
const sessionHolder = vi.hoisted(() => ({ current: undefined as SessionState | undefined }));

vi.mock('../lib/api', () => ({
  get: api.get,
}));

vi.mock('../lib/session', () => ({
  useSessionState: () => sessionHolder.current,
  useMediaBaseUrl: () => null,
}));

function serverInfo(): ServerInfo {
  return {
    name: 'Studio Server',
    version: '1.2.3',
    apiVersion: 'v1',
    capabilities: ['search', 'stats.detail', 'library.organise'],
    limits: { maxUploadBytes: 2_147_483_648, allowedCodecs: ['flac', 'mp3'], maxTrackDurationSec: 14_400 },
    features: {
      uploadResume: true,
      dedupeBySha256: true,
      rangeStreaming: true,
      transcodeCache: false,
      smartCollections: true,
      playbackEvents: true,
      search: true,
      statsDetail: true,
      multiDeviceResume: false,
      externalEnrichment: false,
      recommendations: false,
      totp: false,
      soulseek: false,
      lyrics: false,
    },
  } as ServerInfo;
}

const stats: ServerStats = {
  trackCount: 42,
  albumCount: 7,
  artistCount: 5,
  genreCount: 3,
  playlistCount: 1,
  collectionCount: 0,
  playEventCount: 10,
  addedLast7Days: 2,
  totalDurationMs: 1_000_000,
  totalFileSizeBytes: 1_073_741_824,
  featuresAnalyzedCount: 0,
  featuresPendingCount: 0,
  featuresFailedCount: 0,
  lastPlaybackAt: null,
  generatedAt: '2026-12-23T00:00:00Z',
} as ServerStats;

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/settings']}>
        <Routes>
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/organise" element={<div>Organise route</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.get.mockReset();
  useUi.getState().setDensity('comfortable');
  useUi.getState().setMotionEnabled(true);
  useUi.getState().dismissToast();
  useUi.setState({ helpOpen: false });
  sessionHolder.current = {
    signedIn: true,
    serverUrl: 'http://localhost:4310',
    user: { id: 'u1', email: 'owner@example.com', displayName: 'Owner', createdAt: '', lastLoginAt: null },
    serverInfo: serverInfo(),
    deviceId: 'device-1',
    encryptionAvailable: true,
    mediaBaseUrl: null,
  };
  api.get.mockImplementation(async (path: string) => {
    if (path === '/server/info') return serverInfo();
    if (path === '/server/stats') return stats;
    throw new Error(`unexpected path ${path}`);
  });
  Object.defineProperty(window, 'berry', {
    configurable: true,
    value: {
      session: {
        logout: vi.fn(async () => ({ ok: true as const, value: { remoteError: null } })),
      },
      settings: {
        clearCache: vi.fn(async () => undefined),
      },
    },
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'berry');
});

describe('SettingsPage', () => {
  it('renders real server, account, appearance and cache facts with working controls', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeTruthy();
    expect(screen.getByText('SYSTEM')).toBeTruthy();
    expect(screen.getByText('Studio Server')).toBeTruthy();
    expect(screen.getByText('localhost:4310')).toBeTruthy();
    expect(screen.getByText('search')).toBeTruthy();
    expect(screen.getByText('FLAC')).toBeTruthy();
    expect(screen.getByText('Token storage')).toBeTruthy();
    expect(screen.getByText('Encrypted')).toBeTruthy();
    expect(screen.getByText('owner@example.com')).toBeTruthy();
    expect(screen.getByText('Afterglow')).toBeTruthy();

    const motion = screen.getByRole('checkbox', { name: 'Motion' }) as HTMLInputElement;
    expect(motion.checked).toBe(true);
    fireEvent.click(motion);
    expect(useUi.getState().motionEnabled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Compact' }));
    expect(useUi.getState().density).toBe('compact');
    expect(document.documentElement.dataset.density).toBe('compact');
    fireEvent.click(screen.getByRole('button', { name: 'Comfortable' }));
    expect(useUi.getState().density).toBe('comfortable');

    fireEvent.click(screen.getByRole('button', { name: 'Clear cache' }));
    await waitFor(() => expect(useUi.getState().toast?.message).toBe('Cache cleared'));

    fireEvent.click(screen.getByRole('button', { name: 'Organise library' }));
    expect(await screen.findByText('Organise route')).toBeTruthy();
  });

  it('keeps the sign out confirmation flow', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'Settings' });

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Sign out');
    expect(screen.getAllByText('Sign out').length).toBeGreaterThan(0);
  });

  it('provides the one keyboard-help entry in Settings', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'Settings' });
    fireEvent.click(screen.getByRole('button', { name: 'Keyboard shortcuts' }));
    expect(useUi.getState().helpOpen).toBe(true);
    useUi.setState({ helpOpen: false });
  });
});
