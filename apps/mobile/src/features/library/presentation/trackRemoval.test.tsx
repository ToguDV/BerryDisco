/**
 * Long-press → actions sheet → remove, against the real design components.
 *
 * The two things this file exists for: the gesture opens a sheet rather than deleting on its own,
 * and `deleteFiles` is only sent after the typed word matches. Both are contract promises
 * (`DESIGN.md` §6.2/§6.4, `API.md` §8.2), so they are asserted on the request that leaves the app.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import type { LibraryRepository } from '../data/libraryApiRepository';
import { makeAlbum, makeArtist, makeGenre, makeTrack } from '../data/testFixtures';
import { LibraryScreen } from './LibraryScreen';

const mockPush = jest.fn();
const mockBack = jest.fn();

jest.mock('lucide-react-native', () => {
  const Glyph = () => null;
  const target: Record<string, unknown> = { __esModule: true };
  return new Proxy(target, {
    get: (source, property) =>
      property in source ? source[property as string] : Glyph,
  });
});

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: mockBack, replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));

jest.mock('@/features/player/presentation/playback', () => ({
  playFrom: jest.fn(),
  usePlayback: { getState: () => ({ removeTracks: jest.fn(async () => {}) }) },
}));

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

function repositoryWith(
  overrides: Partial<LibraryRepository> = {},
): { repository: LibraryRepository; deleteTracks: jest.Mock } {
  const deleteTracks = jest.fn(async (ids: readonly string[]) => ({
    deleted: [...ids],
    missing: [],
  }));
  const emptyPage = async () => ({ items: [], nextCursor: null, total: 0 });
  return {
    deleteTracks,
    repository: {
      tracks: async () => ({ items: [makeTrack({ id: 'track-1', title: 'Xtal' })], nextCursor: null }),
      track: async () => makeTrack({ id: 'track-1', title: 'Xtal' }),
      deleteTracks,
      albums: emptyPage,
      albumsByArtist: emptyPage,
      album: async () => makeAlbum(),
      artists: emptyPage,
      artist: async () => makeArtist(),
      genres: async () => ({ items: [makeGenre()], nextCursor: null }),
      ...overrides,
    },
  };
}

async function renderLibrary(repository: LibraryRepository) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={client}>
      <LibraryScreen repository={repository} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockPush.mockClear();
});

describe('removing a track from the library', () => {
  it('opens the actions sheet on long-press instead of removing anything', async () => {
    const { repository, deleteTracks } = repositoryWith();
    const view = await renderLibrary(repository);

    await fireEvent(await view.findByTestId('track-row-track-1'), 'longPress');

    expect(view.getByTestId('track-actions')).toBeTruthy();
    expect(deleteTracks).not.toHaveBeenCalled();
  });

  it('keeps the confirm disabled until DELETE is typed, then sends deleteFiles', async () => {
    const { repository, deleteTracks } = repositoryWith();
    const view = await renderLibrary(repository);

    await fireEvent(await view.findByTestId('track-row-track-1'), 'longPress');
    await fireEvent.press(view.getByTestId('track-actions-remove'));

    await fireEvent.press(view.getByTestId('remove-track-confirm'));
    expect(deleteTracks).not.toHaveBeenCalled();

    await fireEvent.changeText(view.getByTestId('remove-track-confirm-input'), 'DELETE');
    // Re-queried: the handle from before the keystroke carries the pre-keystroke props.
    await fireEvent.press(view.getByTestId('remove-track-confirm'));

    await waitFor(() =>
      expect(deleteTracks).toHaveBeenCalledWith(['track-1'], true),
    );
  });

  it('sends deleteFiles: false when the user keeps the file', async () => {
    const { repository, deleteTracks } = repositoryWith();
    const view = await renderLibrary(repository);

    await fireEvent(await view.findByTestId('track-row-track-1'), 'longPress');
    await fireEvent.press(view.getByTestId('track-actions-remove'));
    await fireEvent.press(view.getByTestId('remove-track-keep-files'));
    // Keeping the file needs no typed confirmation: nothing irreversible is about to happen.
    await fireEvent.press(view.getByTestId('remove-track-confirm'));

    await waitFor(() =>
      expect(deleteTracks).toHaveBeenCalledWith(['track-1'], false),
    );
  });
});
