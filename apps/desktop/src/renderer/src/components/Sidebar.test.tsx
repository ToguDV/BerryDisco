// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerInfo, SessionState } from '@berrydisco/contracts';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { useUi } from '../store/ui';
import { resetOverlayFocusForTests } from '../lib/overlay-focus';

const api = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('../lib/api', () => ({
  get: api.get,
  queryString: () => '',
}));

vi.mock('../hooks/useUploads', () => ({
  useUploadActiveCount: () => 0,
}));

vi.mock('../lib/session', () => ({
  useSessionState: () => ({
    signedIn: true,
    serverUrl: 'http://localhost:8080',
    user: { id: 'u1', email: 'owner@example.com', displayName: 'Owner', createdAt: '', lastLoginAt: null },
    serverInfo: {
      name: 'BerryDisco',
      version: '1.0.0',
      apiVersion: 'v1',
      capabilities: [],
      features: { search: false, statsDetail: false, recommendations: false },
      limits: { maxUploadBytes: 1, allowedCodecs: [], maxTrackDurationSec: 1 },
    } as unknown as ServerInfo,
    deviceId: 'device-1',
    encryptionAvailable: true,
    mediaBaseUrl: null,
  } satisfies SessionState),
  useMediaBaseUrl: () => null,
}));

function renderShell() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/tracks']}>
        <div className="app">
          <div className="app-shell">
            <Sidebar />
            <div className="app-main">
              <Topbar />
              <main>
                <Routes>
                  <Route path="/tracks" element={<h1 tabIndex={-1}>All tracks</h1>} />
                  <Route path="/albums" element={<h1 tabIndex={-1}>Albums</h1>} />
                  <Route path="/artists" element={<h1 tabIndex={-1}>Artists</h1>} />
                  <Route path="/genres" element={<h1 tabIndex={-1}>Genres</h1>} />
                  <Route path="/playlists" element={<h1 tabIndex={-1}>Playlists</h1>} />
                  <Route path="/needs-review" element={<h1 tabIndex={-1}>Needs review</h1>} />
                  <Route path="/settings" element={<h1 tabIndex={-1}>Settings</h1>} />
                </Routes>
              </main>
            </div>
          </div>
        </div>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

let mobile = true;
const listeners = new Set<(event: MediaQueryListEvent) => void>();

function installMatchMedia(initial: boolean): void {
  mobile = initial;
  listeners.clear();
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn((query: string) => ({
      media: query,
      get matches() {
        return mobile;
      },
      onchange: null,
      addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
        listeners.add(listener);
      },
      removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
        listeners.delete(listener);
      },
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => true,
    })),
  });
}

function setMobile(value: boolean): void {
  mobile = value;
  for (const listener of listeners) listener({ matches: value } as MediaQueryListEvent);
}

beforeEach(() => {
  api.get.mockReset();
  api.get.mockImplementation(async (path: string) => {
    if (path === '/server/stats') {
      return { trackCount: 3, albumCount: 1, artistCount: 1, genreCount: 1, totalFileSizeBytes: 1 };
    }
    if (path.startsWith('/collections')) return { items: [], nextCursor: null, total: 0 };
    throw new Error(`unexpected ${path}`);
  });
  useUi.setState({ sidebarOpen: false, panel: null, paletteOpen: false });
  installMatchMedia(true);
});

afterEach(() => {
  cleanup();
  resetOverlayFocusForTests();
  Reflect.deleteProperty(window, 'matchMedia');
});

describe('mobile off-canvas sidebar', () => {
  it('is inert and hidden from assistive tech while closed, with an expanded/controls menu toggle', async () => {
    renderShell();
    await screen.findByRole('heading', { name: 'All tracks' });

    const sidebar = document.getElementById('app-sidebar');
    expect(sidebar).toBeTruthy();
    expect(sidebar?.hasAttribute('inert')).toBe(true);
    expect(sidebar?.getAttribute('aria-hidden')).toBe('true');
    expect(sidebar?.classList.contains('open')).toBe(false);

    const toggle = screen.getByRole('button', { name: 'Toggle navigation' });
    expect(toggle.id).toBe('sidebar-toggle');
    expect(toggle.getAttribute('aria-controls')).toBe('app-sidebar');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('does not render a fake server online card', async () => {
    renderShell();
    await screen.findByRole('heading', { name: 'All tracks' });
    expect(document.querySelector('.server-card')).toBeNull();
    expect(screen.queryByText(/online/i)).toBeNull();
  });

  it('moves focus into the open drawer, traps it, closes on Escape and restores the toggle', async () => {
    renderShell();
    await screen.findByRole('heading', { name: 'All tracks' });
    const toggle = screen.getByRole('button', { name: 'Toggle navigation' });
    toggle.focus();
    fireEvent.click(toggle);

    const sidebar = document.getElementById('app-sidebar') as HTMLElement;
    expect(sidebar.classList.contains('open')).toBe(true);
    expect(sidebar.hasAttribute('inert')).toBe(false);
    expect(sidebar.getAttribute('aria-hidden')).toBeNull();
    await waitFor(() => expect(sidebar.contains(document.activeElement)).toBe(true));
    expect(sidebar.getAttribute('role')).toBe('dialog');
    expect(sidebar.getAttribute('aria-modal')).toBe('true');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const content = document.querySelector('.app-main');
    expect(content?.hasAttribute('inert')).toBe(true);

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(useUi.getState().sidebarOpen).toBe(false));
    expect(document.activeElement).toBe(toggle);
    expect(sidebar.hasAttribute('inert')).toBe(true);
    expect(content?.hasAttribute('inert')).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes when its backdrop scrim is clicked', async () => {
    renderShell();
    await screen.findByRole('heading', { name: 'All tracks' });
    fireEvent.click(screen.getByRole('button', { name: 'Toggle navigation' }));
    await waitFor(() => expect(useUi.getState().sidebarOpen).toBe(true));
    const scrim = document.querySelector('.sidebar-scrim');
    expect(scrim).not.toBeNull();
    expect(scrim?.hasAttribute('inert')).toBe(false);
    fireEvent.click(scrim as HTMLElement);
    await waitFor(() => expect(useUi.getState().sidebarOpen).toBe(false));
  });

  it('closes when a route link is activated and when the viewport expands to desktop', async () => {
    renderShell();
    await screen.findByRole('heading', { name: 'All tracks' });
    const toggle = screen.getByRole('button', { name: 'Toggle navigation' });
    fireEvent.click(toggle);
    await waitFor(() => expect(useUi.getState().sidebarOpen).toBe(true));

    fireEvent.click(screen.getByRole('link', { name: /Albums/ }));
    expect(await screen.findByRole('heading', { name: 'Albums' })).toBeTruthy();
    expect(useUi.getState().sidebarOpen).toBe(false);

    fireEvent.click(toggle);
    await waitFor(() => expect(useUi.getState().sidebarOpen).toBe(true));
    act(() => setMobile(false));
    await waitFor(() => expect(useUi.getState().sidebarOpen).toBe(false));
    const sidebar = document.getElementById('app-sidebar') as HTMLElement;
    expect(sidebar.hasAttribute('inert')).toBe(false);
    expect(sidebar.getAttribute('role')).toBeNull();
  });

  it('marks the active navigation link with aria-current="page"', async () => {
    renderShell();
    await screen.findByRole('heading', { name: 'All tracks' });
    const tracks = document.querySelector<HTMLAnchorElement>('#app-sidebar a[href="/tracks"]');
    expect(tracks?.getAttribute('aria-current')).toBe('page');
    expect(
      document.querySelector<HTMLAnchorElement>('#app-sidebar a[href="/albums"]')?.getAttribute('aria-current'),
    ).toBeNull();
  });
});
