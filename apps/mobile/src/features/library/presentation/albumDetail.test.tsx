/**
 * Album detail: the header, the server's rows re-ordered by disc/track, and the one failure that
 * is not retryable (`not_found` + Back, never a Retry that would 404 again).
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render } from '@testing-library/react-native';

import { capabilityAbsent, capabilityLoading, capabilityPresent, type CapabilityGate } from '@/core/capabilities';
import { serverFailure } from '@/core/errors/apiFailure';

import type { LibraryRepository } from '../data/libraryApiRepository';
import { makeAlbum, makeArtist, makeGenre, makeTrack } from '../data/testFixtures';
import { AlbumDetailScreen } from './AlbumDetailScreen';

const mockPush = jest.fn();
const mockBack = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: mockBack, replace: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));

jest.mock('@/features/player/presentation/playback', () => ({ playFrom: jest.fn() }));

jest.mock('lucide-react-native', () => {
  const Glyph = () => null;
  const target: Record<string, unknown> = { __esModule: true };
  return new Proxy(target, {
    get: (source, property) =>
      property in source ? source[property as string] : Glyph,
  });
});

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

const album = makeAlbum({ id: 'album-1', trackCount: 13, durationMs: 4201000 });

const scrambled = [
  makeTrack({ id: 'track-3', discNo: 1, trackNo: 3, title: 'Three' }),
  makeTrack({ id: 'track-1', discNo: 1, trackNo: 1, title: 'One' }),
  makeTrack({ id: 'track-2', discNo: 1, trackNo: 2, title: 'Two' }),
];

function repositoryWith(overrides: Partial<LibraryRepository> = {}): LibraryRepository {
  return {
    tracks: async () => ({ items: scrambled, nextCursor: null }),
    track: async () => makeTrack(),
    deleteTracks: async (ids) => ({ deleted: [...ids], missing: [] }),
    albums: async () => ({ items: [album], nextCursor: null, total: 1 }),
    albumsByArtist: async () => ({ items: [album], nextCursor: null, total: 1 }),
    album: async () => album,
    artists: async () => ({ items: [makeArtist()], nextCursor: null, total: 1 }),
    artist: async () => makeArtist(),
    genres: async () => ({ items: [makeGenre()], nextCursor: null }),
    ...overrides,
  };
}

async function renderAlbum(repository: LibraryRepository, radioCapability: CapabilityGate = capabilityPresent) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={client}>
      <AlbumDetailScreen albumId="album-1" repository={repository} radioCapability={radioCapability} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockBack.mockClear();
  mockPush.mockClear();
});

describe('AlbumDetailScreen', () => {
  it('renders the header meta line from the domain formatters', async () => {
    const view = await renderAlbum(repositoryWith());

    expect(await view.findByText('Aphex Twin · 1992 · 13 tracks · 1:10:01')).toBeTruthy();
    expect(view.getByText('Tracks')).toBeTruthy();
  });

  it('renders the album tracks in disc/track order, not server order', async () => {
    const view = await renderAlbum(repositoryWith());

    const rows = await view.findAllByTestId(/^track-row-/);
    expect(rows.map((row) => row.props.testID)).toEqual([
      'track-row-track-1',
      'track-row-track-2',
      'track-row-track-3',
    ]);
  });

  it('shows the not-found copy and a Back action on a 404', async () => {
    const view = await renderAlbum(
      repositoryWith({
        album: async () => {
          throw serverFailure(404, 'not_found');
        },
      }),
    );

    expect(await view.findByText('That item is no longer in your library.')).toBeTruthy();
    expect(view.queryByText('Retry')).toBeNull();

    await fireEvent.press(view.getByText('Back'));
    expect(mockBack).toHaveBeenCalled();
  });

  it('starts radio from the album, and hides it without the recommendations capability', async () => {
    const view = await renderAlbum(repositoryWith());
    const radio = await view.findByTestId('album-radio');
    await fireEvent.press(radio);
    expect(mockPush).toHaveBeenCalledWith(
      `/recommendations/radio?seedType=album&seedId=album-1&title=${encodeURIComponent('Selected Ambient Works 85-92')}`,
    );

    const gated = await renderAlbum(repositoryWith(), capabilityAbsent);
    expect(gated.queryByTestId('album-radio')).toBeNull();

    const loading = await renderAlbum(repositoryWith(), capabilityLoading);
    await loading.findByText('Tracks');
    expect(loading.queryByTestId('album-radio')).toBeNull();
  });

  it('shows No tracks for an album with none', async () => {
    const view = await renderAlbum(
      repositoryWith({ tracks: async () => ({ items: [], nextCursor: null }) }),
    );

    expect(await view.findByText('No tracks')).toBeTruthy();
  });
});
