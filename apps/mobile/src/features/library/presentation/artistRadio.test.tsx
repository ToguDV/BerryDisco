/**
 * Artist detail: radio starts from the artist (`seedType=artist`), and the action is
 * absent when the server did not advertise `recommendations`.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render } from '@testing-library/react-native';

import { capabilityAbsent, capabilityLoading, capabilityPresent, type CapabilityGate } from '@/core/capabilities';

import type { LibraryRepository } from '../data/libraryApiRepository';
import { makeAlbum, makeArtist, makeGenre, makeTrack } from '../data/testFixtures';
import { ArtistDetailScreen } from './ArtistDetailScreen';

const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn() }),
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

function repositoryWith(): LibraryRepository {
  return {
    tracks: async () => ({ items: [makeTrack()], nextCursor: null }),
    track: async () => makeTrack(),
    deleteTracks: async (ids) => ({ deleted: [...ids], missing: [] }),
    albums: async () => ({ items: [makeAlbum()], nextCursor: null, total: 1 }),
    albumsByArtist: async () => ({ items: [makeAlbum()], nextCursor: null, total: 1 }),
    album: async () => makeAlbum(),
    artists: async () => ({ items: [makeArtist()], nextCursor: null, total: 1 }),
    artist: async () => makeArtist({ id: 'artist-1' }),
    genres: async () => ({ items: [makeGenre()], nextCursor: null }),
  };
}

async function renderArtist(radioCapability: CapabilityGate = capabilityPresent) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ArtistDetailScreen artistId="artist-1" repository={repositoryWith()} radioCapability={radioCapability} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockPush.mockClear();
});

describe('ArtistDetailScreen radio', () => {
  it('starts radio from the artist', async () => {
    const view = await renderArtist();
    await fireEvent.press(await view.findByTestId('artist-radio'));
    expect(mockPush).toHaveBeenCalledWith(
      `/recommendations/radio?seedType=artist&seedId=artist-1&title=${encodeURIComponent('Aphex Twin')}`,
    );
  });

  it('hides radio without the recommendations capability', async () => {
    const view = await renderArtist(capabilityAbsent);
    expect((await view.findAllByText('Aphex Twin')).length).toBeGreaterThan(0);
    expect(view.queryByTestId('artist-radio')).toBeNull();
  });

  it('renders no radio action while the capability is still loading', async () => {
    const view = await renderArtist(capabilityLoading);
    expect((await view.findAllByText('Aphex Twin')).length).toBeGreaterThan(0);
    expect(view.queryByTestId('artist-radio')).toBeNull();
  });
});
