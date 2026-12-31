// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Artist, Genre, Playlist } from '@berrydisco/contracts';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  request: vi.fn(),
  newIdempotencyKey: vi.fn(() => '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99'),
}));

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

import { PlaylistsPage } from './PlaylistsPage';

const artistFixture: Artist = {
  id: 'artist-1',
  name: 'Aphex Twin',
  sortName: 'Aphex Twin',
  albumCount: 2,
  trackCount: 5,
  hasImage: false,
};

const genreFixture: Genre = {
  id: 'genre-1',
  slug: 'ambient',
  name: 'Ambient',
  trackCount: 3,
};

const savedPlaylist: Playlist = {
  id: 'p1',
  name: 'By artist: Aphex Twin',
  description: null,
  isSmart: true,
  rules: { all: [{ field: 'artist', op: 'in', value: ['Aphex Twin'] }] },
  itemCount: 5,
  durationMs: 900_000,
  coverTrackIds: [],
  createdAt: '2026-12-14T10:00:00Z',
  updatedAt: '2026-12-14T10:00:00Z',
};

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/playlists']}>
        <Routes>
          <Route path="/playlists" element={<PlaylistsPage />} />
          <Route path="/playlists/:playlistId" element={<div data-testid="playlist-route">Playlist</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.get.mockReset();
  api.request.mockReset();
  api.get.mockImplementation(async (path: string) => {
    if (path.startsWith('/playlists')) return { items: [], nextCursor: null, total: 0 };
    if (path === '/artists?limit=200&sort=title') {
      return { items: [artistFixture], nextCursor: null, total: 1 };
    }
    if (path === '/genres?limit=200&sort=title') {
      return { items: [genreFixture], nextCursor: null, total: 1 };
    }
    throw new Error(`unexpected path ${path}`);
  });
});

afterEach(() => {
  cleanup();
});

describe('PlaylistsPage patterns', () => {
  it('opens the pattern dialog, creates a smart playlist and opens its route', async () => {
    api.request.mockResolvedValue(savedPlaylist);
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'From pattern' }));
    expect(await screen.findByRole('heading', { name: 'New playlist from pattern' })).toBeTruthy();

    const create = screen.getByRole('button', { name: 'Create playlist' }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);

    const checkbox = await screen.findByRole('checkbox', { name: 'Aphex Twin' });
    expect(api.get).toHaveBeenCalledWith('/artists?limit=200&sort=title');
    fireEvent.click(checkbox);

    const name = screen.getByLabelText('Name') as HTMLInputElement;
    expect(name.value).toBe('By artist: Aphex Twin');
    expect(create.disabled).toBe(false);

    fireEvent.click(create);

    await waitFor(() =>
      expect(api.request).toHaveBeenCalledWith(
        'POST',
        '/playlists',
        {
          name: 'By artist: Aphex Twin',
          isSmart: true,
          rules: { all: [{ field: 'artist', op: 'in', value: ['Aphex Twin'] }] },
        },
        { idempotencyKey: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99' },
      ),
    );
    expect(await screen.findByTestId('playlist-route')).toBeTruthy();
  });

  it('loads genres and builds slug rules from the genre pattern', async () => {
    api.request.mockResolvedValue({
      ...savedPlaylist,
      name: 'By genre: Ambient',
      rules: { all: [{ field: 'genre', op: 'in', value: ['ambient'] }] },
    });
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'From pattern' }));
    const pattern = (await screen.findByLabelText('Pattern')) as HTMLSelectElement;
    fireEvent.change(pattern, { target: { value: 'genre' } });

    const checkbox = await screen.findByRole('checkbox', { name: 'Ambient' });
    expect(api.get).toHaveBeenCalledWith('/genres?limit=200&sort=title');
    fireEvent.click(checkbox);

    const name = screen.getByLabelText('Name') as HTMLInputElement;
    expect(name.value).toBe('By genre: Ambient');
    fireEvent.click(screen.getByRole('button', { name: 'Create playlist' }));

    await waitFor(() =>
      expect(api.request).toHaveBeenCalledWith(
        'POST',
        '/playlists',
        {
          name: 'By genre: Ambient',
          isSmart: true,
          rules: { all: [{ field: 'genre', op: 'in', value: ['ambient'] }] },
        },
        { idempotencyKey: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99' },
      ),
    );
  });

  it('shows an inline error banner when creating the playlist fails', async () => {
    api.request.mockRejectedValue(new Error('validation_failed'));
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'From pattern' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Aphex Twin' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create playlist' }));

    expect(await screen.findByText('That input is not valid.')).toBeTruthy();
    expect(screen.queryByTestId('playlist-route')).toBeNull();
  });
});
