// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Playlist } from '@berrydisco/contracts';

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

import { AddToPlaylistDialog } from './AddToPlaylistDialog';
import { useUi } from '../store/ui';

const manualPlaylist: Playlist = {
  id: 'playlist-1',
  name: 'Late night',
  description: null,
  isSmart: false,
  rules: null,
  itemCount: 2,
  durationMs: 360_000,
  coverTrackIds: [],
  createdAt: '2026-12-10T00:00:00Z',
  updatedAt: '2026-12-10T00:00:00Z',
};

const smartPlaylist: Playlist = {
  ...manualPlaylist,
  id: 'playlist-2',
  name: 'Smart mix',
  isSmart: true,
  rules: { all: [{ field: 'year', op: 'gte', value: 2020 }] },
};

function renderDialog(onClose = vi.fn(), trackIds: readonly string[] = ['a', 'b']) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return render(<AddToPlaylistDialog trackIds={trackIds} onClose={onClose} />, { wrapper });
}

beforeEach(() => {
  api.get.mockReset();
  api.request.mockReset();
  useUi.getState().dismissToast();
});

afterEach(() => {
  cleanup();
});

describe('AddToPlaylistDialog', () => {
  it('lists only manual playlists and posts the selected track ids with an idempotency key', async () => {
    api.get.mockResolvedValue({ items: [manualPlaylist, smartPlaylist], nextCursor: null, total: 2 });
    api.request.mockResolvedValue({ playlistId: 'playlist-1', itemCount: 4, items: [] });
    const onClose = vi.fn();
    renderDialog(onClose);

    expect(screen.getByRole('heading', { name: 'Add to playlist' })).toBeTruthy();
    const select = await screen.findByLabelText('Playlist');
    expect(api.get).toHaveBeenCalledWith('/playlists?limit=200&sort=title');

    const options = [...(select as HTMLSelectElement).options].map((option) => option.textContent);
    expect(options).toEqual(['Choose playlist', 'Late night']);
    expect(screen.queryByRole('option', { name: 'Smart mix' })).toBeNull();

    const add = screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);

    fireEvent.change(select, { target: { value: 'playlist-1' } });
    expect(add.disabled).toBe(false);
    fireEvent.click(add);

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(api.request).toHaveBeenCalledWith(
      'POST',
      '/playlists/playlist-1/items',
      { trackIds: ['a', 'b'] },
      { idempotencyKey: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99' },
    );
    expect(useUi.getState().toast?.message).toBe('Added to playlist');
  });

  it('shows an empty message when there are no manual playlists and keeps Add disabled', async () => {
    api.get.mockResolvedValue({ items: [smartPlaylist], nextCursor: null, total: 1 });
    renderDialog();

    expect(await screen.findByText('No manual playlists')).toBeTruthy();
    expect(screen.queryByLabelText('Playlist')).toBeNull();
    expect((screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the server error when adding fails', async () => {
    api.get.mockResolvedValue({ items: [manualPlaylist], nextCursor: null, total: 1 });
    api.request.mockRejectedValue(new Error('unavailable'));
    renderDialog();

    fireEvent.change(await screen.findByLabelText('Playlist'), {
      target: { value: 'playlist-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
