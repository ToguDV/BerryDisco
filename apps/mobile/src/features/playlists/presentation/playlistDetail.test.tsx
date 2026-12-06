/**
 * Playlist detail: the count line, the two row shapes (manual reorderable, smart read-only), and
 * the delete confirmation the copy budget allows — title, one data line, two actions.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { useFailureSurface } from '@/core/errors/failureSurface';

import { FakePlaylistsRepository, makeEntry, makePlaylistSummary } from '../data/testFixtures';
import type { PlaylistsRepository } from '../data/playlistsApiRepository';
import { PlaylistDetailScreen } from './PlaylistDetailScreen';

const mockPush = jest.fn();
const mockBack = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: mockBack, replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));

jest.mock('@/features/player/presentation/playback', () => ({ playFrom: jest.fn() }));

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

async function renderDetail(repository: PlaylistsRepository, playlistId = 'p1') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={client}>
      <PlaylistDetailScreen playlistId={playlistId} repository={repository} />
    </QueryClientProvider>,
  );
}

function manualRepository() {
  return new FakePlaylistsRepository([
    makePlaylistSummary({ id: 'p1', name: 'Late night', itemCount: 4, durationMs: 240000 }),
  ]);
}

beforeEach(() => {
  mockPush.mockClear();
  mockBack.mockClear();
  useFailureSurface.setState({ failure: null });
});

describe('PlaylistDetailScreen', () => {
  it('renders the name, the count line and the manual rows with a Remove control', async () => {
    const view = await renderDetail(manualRepository());

    expect(await view.findByText('Late night')).toBeTruthy();
    expect(view.getByText('4')).toBeTruthy();
    expect(view.getByText('4:00')).toBeTruthy();
    expect(view.getByText('Track a')).toBeTruthy();
    expect(view.getAllByLabelText('Remove')).toHaveLength(4);
    expect(view.getAllByLabelText(/^Reorder /)).toHaveLength(4);
  });

  it('sends Add tracks to the add screen for a manual playlist', async () => {
    const view = await renderDetail(manualRepository());

    await fireEvent.press(await view.findByLabelText('Add tracks'));
    expect(mockPush).toHaveBeenCalledWith('/playlists/p1/add');
  });

  it('shows a smart playlist read-only: the rules summary and no reorder or remove', async () => {
    const smart = makePlaylistSummary({
      id: 'p2',
      name: '90s techno',
      isSmart: true,
      itemCount: 7,
      rules: { match: 'all', rules: [{ field: 'year', op: 'gte', value: 1990 }] },
    });
    const view = await renderDetail(
      new FakePlaylistsRepository([smart], [makeEntry('a', 0), makeEntry('b', 1)]),
      'p2',
    );

    expect(await view.findByText('MATCH ALL')).toBeTruthy();
    expect(view.getByText('Year ≥')).toBeTruthy();
    expect(view.getByText('1990')).toBeTruthy();
    expect(view.queryAllByLabelText('Remove')).toHaveLength(0);
    expect(view.queryAllByLabelText(/^Reorder /)).toHaveLength(0);
    expect(view.queryByLabelText('Add tracks')).toBeNull();
    await fireEvent.press(view.getByLabelText('Edit rules'));
    expect(mockPush).toHaveBeenCalledWith('/playlists/p2/rules');
  });

  it('confirms a delete with the name and the item count, and stays on failure', async () => {
    const repository = manualRepository();
    const view = await renderDetail(repository);

    await fireEvent.press(await view.findByLabelText('Playlist actions'));
    await fireEvent.press(await view.findByText('Delete'));

    expect(view.getByText('Delete Late night?')).toBeTruthy();
    expect(view.getByText('This removes 4 items from the playlist.')).toBeTruthy();
    expect(view.getByText('Keep')).toBeTruthy();

    await fireEvent.press(view.getByTestId('playlist-confirm-delete'));
    await waitFor(() => expect(repository.deletedIds).toEqual(['p1']));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
  });

  it('keeps the screen and shows one line when a delete is refused', async () => {
    const repository = manualRepository();
    repository.delete = async () => {
      throw { kind: 'network' };
    };
    const view = await renderDetail(repository);

    await fireEvent.press(await view.findByLabelText('Playlist actions'));
    await fireEvent.press(await view.findByText('Delete'));
    await fireEvent.press(view.getByTestId('playlist-confirm-delete'));

    expect(await view.findByText('Server unreachable. Retry.')).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });
});
