/**
 * The Library tab renders what the data layer loaded: the four chips, a row with the exact
 * Flutter secondary line, the empty copy, and the two tap targets the screen owns.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render } from '@testing-library/react-native';

import type { LibraryRepository } from '../data/libraryApiRepository';
import { makeAlbum, makeArtist, makeGenre, makeTrack } from '../data/testFixtures';
import { LibraryScreen } from './LibraryScreen';

const mockPush = jest.fn();
const mockBack = jest.fn();

// `lucide-react-native` ships ESM behind its `react-native` export condition and the repo's
// jest config does not transform node_modules, so the icon table is stubbed here. The design
// components are exercised for layout and behaviour, not for SVG path data.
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

// The player owns its own tests; the library screen only calls the verb.
jest.mock('@/features/player/presentation/playback', () => ({ playFrom: jest.fn() }));

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

function repositoryWith(overrides: Partial<LibraryRepository> = {}): LibraryRepository {
  const noTracks = async () => ({ items: [], nextCursor: null });
  const noAlbums = async () => ({ items: [], nextCursor: null, total: 0 });
  const noArtists = async () => ({ items: [], nextCursor: null, total: 0 });
  const noGenres = async () => ({ items: [], nextCursor: null });
  return {
    tracks: noTracks,
    track: async () => makeTrack(),
    deleteTracks: async (ids) => ({ deleted: [...ids], missing: [] }),
    albums: noAlbums,
    albumsByArtist: noAlbums,
    album: async () => makeAlbum(),
    artists: noArtists,
    artist: async () => makeArtist(),
    genres: noGenres,
    ...overrides,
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

describe('LibraryScreen', () => {
  it('renders the four section chips', async () => {
    const view = await renderLibrary(repositoryWith());

    expect(view.getByText('Tracks')).toBeTruthy();
    expect(view.getByText('Albums')).toBeTruthy();
    expect(view.getByText('Artists')).toBeTruthy();
    expect(view.getByText('Genres')).toBeTruthy();
  });

  it('renders a track row with the formatted artist · duration line', async () => {
    const view = await renderLibrary(
      repositoryWith({
        tracks: async () => ({
          items: [makeTrack({ id: 'track-1', title: 'Xtal', durationMs: 293000 })],
          nextCursor: null,
        }),
      }),
    );

    expect(await view.findByText('Xtal')).toBeTruthy();
    expect(view.getByText('Aphex Twin · 4:53')).toBeTruthy();
  });

  it('taps a track row open and plays it from the row', async () => {
    const view = await renderLibrary(
      repositoryWith({
        tracks: async () => ({ items: [makeTrack({ id: 'track-1' })], nextCursor: null }),
      }),
    );

    await fireEvent.press(await view.findByTestId('track-row-track-1'));
    expect(mockPush).toHaveBeenCalledWith('/library/track/track-1');
  });

  it('shows the empty-library copy and its Upload action', async () => {
    const view = await renderLibrary(repositoryWith());

    expect(await view.findByText('Library empty')).toBeTruthy();
    await fireEvent.press(view.getByText('Upload'));
    expect(mockPush).toHaveBeenCalledWith('/upload');
    // One control, not two: the empty state's button is the screen's upload action while the list
    // is empty, so the app bar's stands down (DESIGN.md §2, R1).
    expect(view.getAllByLabelText('Upload')).toHaveLength(1);
  });

  it('keeps the app-bar Upload action, alone, once the library has a track', async () => {
    const view = await renderLibrary(
      repositoryWith({
        tracks: async () => ({ items: [makeTrack({ id: 'track-1' })], nextCursor: null }),
      }),
    );

    expect(await view.findByText('Xtal')).toBeTruthy();
    expect(view.queryByText('Library empty')).toBeNull();
    expect(view.getAllByLabelText('Upload')).toHaveLength(1);
  });

  it('switches to the albums section and shows its own empty copy', async () => {
    const view = await renderLibrary(
      repositoryWith({
        albums: async () => ({ items: [makeAlbum()], nextCursor: null, total: 1 }),
      }),
    );

    await fireEvent.press(view.getByTestId('library-chip-albums'));

    expect(await view.findByText('Selected Ambient Works 85-92')).toBeTruthy();
    expect(view.getByText('Aphex Twin · 1992')).toBeTruthy();
  });

  it('shows No albums yet for an empty album page', async () => {
    const view = await renderLibrary(repositoryWith());

    await fireEvent.press(view.getByTestId('library-chip-albums'));

    expect(await view.findByText('No albums yet')).toBeTruthy();
  });

  it('shows No artists yet and No genres yet for their empty pages', async () => {
    const view = await renderLibrary(repositoryWith());

    await fireEvent.press(view.getByTestId('library-chip-artists'));
    expect(await view.findByText('No artists yet')).toBeTruthy();

    await fireEvent.press(view.getByTestId('library-chip-genres'));
    expect(await view.findByText('No genres yet')).toBeTruthy();
  });

  it('formats an artist row as counts and a genre row as tracks', async () => {
    const view = await renderLibrary(
      repositoryWith({
        artists: async () => ({
          items: [makeArtist({ albumCount: 6, trackCount: 9214 })],
          nextCursor: null,
          total: 1,
        }),
        genres: async () => ({
          items: [makeGenre({ name: 'Drum & Bass', trackCount: 389 })],
          nextCursor: null,
        }),
      }),
    );

    await fireEvent.press(view.getByTestId('library-chip-artists'));
    expect(await view.findByText('6 albums · 9,214 tracks')).toBeTruthy();

    await fireEvent.press(view.getByTestId('library-chip-genres'));
    expect(await view.findByText('389 tracks')).toBeTruthy();
  });
});
