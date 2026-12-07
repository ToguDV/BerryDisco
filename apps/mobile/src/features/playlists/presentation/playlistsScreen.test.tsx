/**
 * The Playlists tab renders what the data layer loaded: the two chips, a row with the count and
 * duration, the two empty states, and the sheet → name dialog → create path.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import type { PlaylistsRepository } from '../data/playlistsApiRepository';
import { FakePlaylistsRepository, makePlaylistSummary } from '../data/testFixtures';
import { PlaylistsScreen } from './PlaylistsScreen';

const mockPush = jest.fn();
const mockBack = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: mockBack, replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));

/** See `libraryScreen.test.tsx`: the glyphs are not what these tests assert. */
jest.mock('lucide-react-native', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const glyph = (props: Record<string, unknown>) => createElement(View, props);
  return new Proxy({}, { get: () => glyph });
});

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

async function renderPlaylists(repository: PlaylistsRepository) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={client}>
      <PlaylistsScreen repository={repository} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockPush.mockClear();
  mockBack.mockClear();
});

describe('PlaylistsScreen', () => {
  it('renders both chips and a playlist row with its count and duration', async () => {
    const view = await renderPlaylists(
      new FakePlaylistsRepository([
        makePlaylistSummary({ id: 'p1', name: 'Late night', itemCount: 4, durationMs: 240000 }),
      ]),
    );

    // The app bar title and the selected chip carry the same word.
    expect(view.getAllByText('Playlists').length).toBeGreaterThanOrEqual(2);
    expect(view.getByText('Collections')).toBeTruthy();

    expect(await view.findByText('Late night')).toBeTruthy();
    expect(view.getByText('4')).toBeTruthy();
    expect(view.getByText('4:00')).toBeTruthy();
  });

  it('shows No playlists yet with one New playlist action', async () => {
    const view = await renderPlaylists(new FakePlaylistsRepository([]));

    expect(await view.findByText('No playlists yet')).toBeTruthy();
    expect(view.getByText('New playlist')).toBeTruthy();
    // The empty state's button, and only it: the app-bar action stands down so the screen never
    // offers two controls with one accessible name (DESIGN.md §2, R1). This is the assertion the
    // flake in `creates a manual playlist…` was missing — it found either one, depending on
    // whether the list had settled before the press.
    expect(view.getAllByLabelText('New playlist')).toHaveLength(1);
  });

  it('keeps the app-bar action, alone, once there is a playlist to add to', async () => {
    const view = await renderPlaylists(
      new FakePlaylistsRepository([makePlaylistSummary({ id: 'p1', name: 'Late night' })]),
    );

    expect(await view.findByText('Late night')).toBeTruthy();
    expect(view.getAllByLabelText('New playlist')).toHaveLength(1);
    expect(view.queryByText('No playlists yet')).toBeNull();
  });

  it('switches to the collections half and its own empty copy', async () => {
    const view = await renderPlaylists(new FakePlaylistsRepository([]));

    await fireEvent.press(view.getByTestId('playlists-chip-collections'));
    expect(await view.findByText('Recently added')).toBeTruthy();
    expect(view.getByText('41')).toBeTruthy();

    const empty = await renderPlaylists(
      Object.assign(new FakePlaylistsRepository([]), {
        collections: async () => [],
      }),
    );
    await fireEvent.press(empty.getByTestId('playlists-chip-collections'));
    expect(await empty.findByText('No collections')).toBeTruthy();
  });

  it('opens the new-playlist sheet and sends a smart playlist to the rules screen', async () => {
    const view = await renderPlaylists(new FakePlaylistsRepository([]));

    await fireEvent.press(view.getByLabelText('New playlist'));
    expect(await view.findByText('Smart playlist')).toBeTruthy();
    await fireEvent.press(view.getByText('Smart playlist'));

    expect(mockPush).toHaveBeenCalledWith('/playlists/new');
  });

  it('creates a manual playlist from the sheet and opens its detail', async () => {
    const view = await renderPlaylists(new FakePlaylistsRepository([]));

    await fireEvent.press(view.getByLabelText('New playlist'));
    await fireEvent.press(await view.findByText('Playlist'));

    const field = await view.findByTestId('playlist-name-field');
    await fireEvent.changeText(field, 'Late night');
    await fireEvent.press(view.getByTestId('playlist-name-save'));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/playlists/created'));
  });
});
