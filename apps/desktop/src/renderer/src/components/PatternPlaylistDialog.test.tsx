// @vitest-environment jsdom
import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Artist, Playlist } from '@berrydisco/contracts';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  request: vi.fn(),
  newIdempotencyKey: vi.fn(),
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

import { useUi } from '../store/ui';
import { PatternPlaylistDialog } from './PatternPlaylistDialog';

const artistFixture: Artist = {
  id: 'artist-1',
  name: 'Aphex Twin',
  sortName: 'Aphex Twin',
  albumCount: 2,
  trackCount: 5,
  hasImage: false,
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

let keyCounter = 0;

function createClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
}

function renderDialog() {
  const client = createClient();
  const onClose = vi.fn();
  const onSaved = vi.fn();
  const result = render(
    <QueryClientProvider client={client}>
      <PatternPlaylistDialog onClose={onClose} onSaved={onSaved} />
    </QueryClientProvider>,
  );
  return { ...result, client, onClose, onSaved };
}

beforeEach(() => {
  api.get.mockReset();
  api.request.mockReset();
  api.newIdempotencyKey.mockReset();
  keyCounter = 0;
  api.newIdempotencyKey.mockImplementation(() => `key-${++keyCounter}`);
  useUi.setState({ toast: null });
  api.get.mockImplementation(async (path: string) => {
    if (path.startsWith('/artists')) {
      return { items: [artistFixture], nextCursor: null, total: 1 };
    }
    if (path.startsWith('/genres')) {
      return { items: [], nextCursor: null, total: 0 };
    }
    throw new Error(`unexpected path ${path}`);
  });
});

afterEach(() => {
  cleanup();
});

describe('PatternPlaylistDialog', () => {
  it('bounds the name field to 200 characters and shows a field error instead of posting', async () => {
    renderDialog();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Aphex Twin' }));

    const name = screen.getByLabelText('Name') as HTMLInputElement;
    expect(name.maxLength).toBe(200);
    expect(name.value).toBe('By artist: Aphex Twin');

    const create = screen.getByRole('button', { name: 'Create playlist' }) as HTMLButtonElement;
    expect(create.disabled).toBe(false);

    fireEvent.change(name, { target: { value: 'x'.repeat(200) } });
    expect(screen.queryByText('Playlist names are at most 200 characters.')).toBeNull();
    expect(create.disabled).toBe(false);

    fireEvent.change(name, { target: { value: 'x'.repeat(201) } });
    expect(screen.getByText('Playlist names are at most 200 characters.')).toBeTruthy();
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(create.disabled).toBe(true);

    fireEvent.change(name, { target: { value: '   ' } });
    expect(screen.getByText('A playlist needs a name.')).toBeTruthy();
    expect(create.disabled).toBe(true);

    fireEvent.submit(name.closest('form') as HTMLFormElement);
    expect(api.request).not.toHaveBeenCalled();
  });

  it('submits once with one idempotency key when the form receives Enter twice', async () => {
    let resolveRequest: (value: Playlist) => void = () => undefined;
    api.request.mockImplementation(
      () =>
        new Promise<Playlist>((resolve) => {
          resolveRequest = resolve;
        }),
    );
    const { client, onSaved } = renderDialog();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Aphex Twin' }));

    const name = screen.getByLabelText('Name');
    const form = name.closest('form') as HTMLFormElement;
    fireEvent.submit(form);
    fireEvent.submit(form);

    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(1));
    fireEvent.submit(form);
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(api.newIdempotencyKey).toHaveBeenCalledTimes(1);
    expect(api.request).toHaveBeenCalledWith(
      'POST',
      '/playlists',
      {
        name: 'By artist: Aphex Twin',
        isSmart: true,
        rules: { all: [{ field: 'artist', op: 'in', value: ['Aphex Twin'] }] },
      },
      { idempotencyKey: 'key-1' },
    );
    expect(
      screen.getByRole('button', { name: 'Create playlist' }).getAttribute('aria-busy'),
    ).toBe('true');
    expect((screen.getByLabelText('Name') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText('Pattern') as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByRole('checkbox', { name: 'Aphex Twin' }) as HTMLInputElement).disabled).toBe(
      true,
    );

    await act(async () => {
      resolveRequest(savedPlaylist);
    });

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(savedPlaylist));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['playlists'] });
    expect(useUi.getState().toast?.message).toBe('Playlist created');
  });

  it('drops the pending response, toast, invalidation and save after closing while busy', async () => {
    let resolveRequest: (value: Playlist) => void = () => undefined;
    api.request.mockImplementation(
      () =>
        new Promise<Playlist>((resolve) => {
          resolveRequest = resolve;
        }),
    );
    const onClose = vi.fn();
    const onSaved = vi.fn();
    const client = createClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');

    function Harness(): ReactNode {
      const [open, setOpen] = useState(true);
      return open ? (
        <PatternPlaylistDialog
          onClose={() => {
            onClose();
            setOpen(false);
          }}
          onSaved={onSaved}
        />
      ) : null;
    }

    render(
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Aphex Twin' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create playlist' }));
    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(1));
    expect(
      screen.getByRole('button', { name: 'Create playlist' }).getAttribute('aria-busy'),
    ).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('heading', { name: 'New playlist from pattern' })).toBeNull();

    await act(async () => {
      resolveRequest(savedPlaylist);
    });

    expect(onSaved).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(useUi.getState().toast).toBeNull();
  });

  it('reuses the idempotency key for a retry of the same payload and changes it when the payload changes', async () => {
    api.request.mockRejectedValue(new Error('validation_failed'));
    renderDialog();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Aphex Twin' }));
    const create = screen.getByRole('button', { name: 'Create playlist' });

    fireEvent.click(create);
    expect(await screen.findByText('That input is not valid.')).toBeTruthy();
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(api.request.mock.calls[0]?.[3]).toEqual({ idempotencyKey: 'key-1' });
    await waitFor(() => expect(create.getAttribute('aria-busy')).toBeNull());

    fireEvent.click(create);
    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(2));
    expect(api.request.mock.calls[1]?.[3]).toEqual({ idempotencyKey: 'key-1' });
    await waitFor(() => expect(create.getAttribute('aria-busy')).toBeNull());

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Different name' } });
    fireEvent.click(create);
    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(3));
    expect(api.request.mock.calls[2]?.[3]).toEqual({ idempotencyKey: 'key-2' });
  });
});
