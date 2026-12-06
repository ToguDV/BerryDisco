/**
 * AC-28: the drag is applied immediately, one request carries the whole permutation, and a
 * failure restores the previous order with one message.
 *
 * Ported from `playlist_reorder_test.dart`: the arithmetic is asserted as a pure function, and
 * the rollback is asserted through the real hook and query cache against a fake repository.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { failureMessage } from '@/core/errors/apiFailure';
import { useFailureSurface } from '@/core/errors/failureSurface';

import { FakePlaylistsRepository, makeEntry, makePlaylistSummary } from '../data/testFixtures';
import type { PlaylistEntry } from '../domain/entities';
import {
  draggedIndex,
  moveEntry,
  permutationOf,
  renumber,
  reorderEntries,
} from './reorder';
import { usePlaylistEntries } from './usePlaylistEntries';

const PLAYLIST_ID = 'p1';
const ROW = 64;

function entries(): PlaylistEntry[] {
  return [
    makeEntry('a', 0),
    makeEntry('b', 1),
    makeEntry('c', 2),
    makeEntry('d', 3),
  ];
}

describe('reorder arithmetic', () => {
  it('moves item 3 to position 1 and renumbers from zero', () => {
    const next = reorderEntries(entries(), 2, 1);
    expect(permutationOf(next)).toEqual(['item-a', 'item-c', 'item-b', 'item-d']);
    expect(next.map((entry) => entry.position)).toEqual([0, 1, 2, 3]);
  });

  it('derives the target index from the handle offset over fixed 64 dp rows', () => {
    expect(draggedIndex(2, -ROW, ROW, 4)).toBe(1);
    expect(draggedIndex(0, ROW * 2.4, ROW, 4)).toBe(2);
    // A drag past the end clamps; it never produces an index the list does not have.
    expect(draggedIndex(1, ROW * 99, ROW, 4)).toBe(3);
    expect(draggedIndex(3, -ROW * 99, ROW, 4)).toBe(0);
  });

  it('never mutates the array it is given', () => {
    const original = entries();
    const next = moveEntry(original, 0, 3);
    expect(original.map((entry) => entry.itemId)).toEqual([
      'item-a',
      'item-b',
      'item-c',
      'item-d',
    ]);
    expect(next.map((entry) => entry.itemId)).toEqual([
      'item-b',
      'item-c',
      'item-d',
      'item-a',
    ]);
    expect(renumber(original).map((entry) => entry.position)).toEqual([0, 1, 2, 3]);
  });
});

function setup() {
  const repository = new FakePlaylistsRepository(
    [makePlaylistSummary({ id: PLAYLIST_ID, itemCount: 4 })],
    entries(),
  );
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { repository, queryClient, wrapper };
}

async function load(
  wrapper: ({ children }: { children: ReactNode }) => ReactNode,
  repository: FakePlaylistsRepository,
) {
  const hook = await renderHook(() => usePlaylistEntries(PLAYLIST_ID, repository), { wrapper });
  await waitFor(() => expect(hook.result.current.entries).toHaveLength(4));
  return hook;
}

describe('the entries controller', () => {
  beforeEach(() => {
    useFailureSurface.setState({ failure: null });
  });

  it('sends one full 4-item permutation when item 3 drops on position 1', async () => {
    const { repository, wrapper } = setup();
    const hook = await load(wrapper, repository);

    await act(async () => {
      await hook.result.current.reorder(2, 1);
    });

    expect(repository.reorderCalls).toHaveLength(1);
    expect(repository.reorderCalls[0]).toHaveLength(4);
    expect(new Set(repository.reorderCalls[0]).size).toBe(4);
    expect(repository.reorderCalls[0]).toEqual([
      'item-a',
      'item-c',
      'item-b',
      'item-d',
    ]);
    await waitFor(() =>
      expect(hook.result.current.entries.map((entry) => entry.itemId)).toEqual([
        'item-a',
        'item-c',
        'item-b',
        'item-d',
      ]),
    );
    expect(hook.result.current.entries.map((entry) => entry.position)).toEqual([0, 1, 2, 3]);
    expect(useFailureSurface.getState().failure).toBeNull();
  });

  it('rolls a rejected reorder back and reports it once', async () => {
    const { repository, wrapper } = setup();
    const hook = await load(wrapper, repository);
    repository.reorderFailure = { kind: 'network' };

    await act(async () => {
      await hook.result.current.reorder(3, 0);
    });

    await waitFor(() =>
      expect(hook.result.current.entries.map((entry) => entry.itemId)).toEqual([
        'item-a',
        'item-b',
        'item-c',
        'item-d',
      ]),
    );
    expect(repository.reorderCalls).toHaveLength(1);
    expect(repository.reorderCalls[0]).toHaveLength(4);
    const failure = useFailureSurface.getState().failure;
    expect(failure).not.toBeNull();
    if (!failure) throw new Error('expected a failure');
    expect(failureMessage(failure)).toBe('Server unreachable. Retry.');
  });

  it('restores a row when its removal is rejected', async () => {
    const { repository, wrapper } = setup();
    const hook = await load(wrapper, repository);

    await act(async () => {
      await hook.result.current.remove('item-b');
    });
    await waitFor(() =>
      expect(hook.result.current.entries.map((entry) => entry.itemId)).toEqual([
        'item-a',
        'item-c',
        'item-d',
      ]),
    );

    repository.removeFailure = { kind: 'server', status: 404, code: null, details: {} };
    await act(async () => {
      await hook.result.current.remove('item-c');
    });

    await waitFor(() =>
      expect(hook.result.current.entries.map((entry) => entry.itemId)).toEqual([
        'item-a',
        'item-c',
        'item-d',
      ]),
    );
    expect(hook.result.current.entries.map((entry) => entry.position)).toEqual([0, 1, 2]);
    expect(useFailureSurface.getState().failure).not.toBeNull();
  });
});
