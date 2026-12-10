/**
 * The Search tab: the gate, the field, and the three states a query can land in.
 *
 * The screen takes its capability as a prop, so the gate is asserted without an auth store; the
 * repository is a function, so the results are asserted without a server.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render } from '@testing-library/react-native';

import { capabilityAbsent, capabilityPresent, capabilityLoading } from '@/core/capabilities';
import { failureMessage, serverFailure } from '@/core/errors/apiFailure';

import type { SearchRepository } from '../data/searchRepository';
import { SearchScreen } from './SearchScreen';

const mockPush = jest.fn();

jest.mock('lucide-react-native', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const glyph = (props: Record<string, unknown>) => createElement(View, props);
  return new Proxy({}, { get: () => glyph });
});

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

const track = {
  id: 't1',
  title: 'Xtal',
  artists: [{ id: 'ar1', name: 'Aphex Twin' }],
  albumId: 'a1',
  albumTitle: 'Selected Ambient Works 85-92',
  albumArtistId: 'ar1',
  albumArtistName: 'Aphex Twin',
  genreId: null,
  genreName: null,
  discNo: 1,
  trackNo: 1,
  year: 1992,
  durationMs: 295_000,
  codec: 'flac',
  container: 'flac',
  bitrateKbps: 900,
  lossless: true,
  sampleRateHz: 44_100,
  channels: 2,
  fileSizeBytes: 40_000_000,
  metadataConfidence: 'high',
  playCount: 0,
  lastPlayedAt: null,
  addedAt: '2026-12-01T00:00:00Z',
  hasCover: true,
};

const album = {
  id: 'a1',
  title: 'Selected Ambient Works 85-92',
  albumArtistId: 'ar1',
  albumArtistName: 'Aphex Twin',
  year: 1992,
  trackCount: 13,
  durationMs: 4_000_000,
  addedAt: '2026-12-01T00:00:00Z',
  hasCover: true,
};

const artist = {
  id: 'ar1',
  name: 'Aphex Twin',
  sortName: 'Aphex Twin',
  albumCount: 3,
  trackCount: 40,
};

function emptyResults(query: string) {
  return {
    query,
    tracks: [],
    albums: [],
    artists: [],
    groups: {
      tracks: { type: 'tracks' as const, nextCursor: null },
      albums: { type: 'albums' as const, nextCursor: null },
      artists: { type: 'artists' as const, nextCursor: null },
    },
  };
}

function repositoryWith(overrides: Partial<SearchRepository> = {}): SearchRepository {
  return {
    search: async ({ query }) => ({
      ...emptyResults(query),
      tracks: [track],
      albums: [album],
      artists: [artist],
    }),
    ...overrides,
  };
}

/** Three macrotasks: TanStack notifies, React re-renders, and a section's own query settles. */
async function settle() {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function renderSearch(
  repository: SearchRepository,
  capability = capabilityPresent,
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = await render(
    <QueryClientProvider client={client}>
      <SearchScreen capability={capability} repository={repository} />
    </QueryClientProvider>,
  );
  await settle();
  return view;
}

beforeEach(() => {
  mockPush.mockClear();
});

describe('the capability gate', () => {
  it('opens no field when the server has no search capability', async () => {
    const repository = repositoryWith();
    const search = jest.spyOn(repository, 'search');
    const view = await renderSearch(repository, capabilityAbsent);

    expect(view.getByText('Search unavailable')).toBeTruthy();
    // A field that cannot answer is the dead link DESIGN.md §4 forbids.
    expect(view.queryByTestId('search-field')).toBeNull();
    expect(search).not.toHaveBeenCalled();
  });

  it('shows nothing rather than flashing the placeholder while /server/info is in flight', async () => {
    const view = await renderSearch(repositoryWith(), capabilityLoading);

    expect(view.queryByTestId('search-field')).toBeNull();
    expect(view.queryByText('Search unavailable')).toBeNull();
  });
});

describe('the query', () => {
  it('sends nothing until the text is long enough', async () => {
    const repository = repositoryWith();
    const search = jest.spyOn(repository, 'search');
    const view = await renderSearch(repository);

    expect(view.getByText('Search your library')).toBeTruthy();
    await fireEvent.changeText(view.getByTestId('search-field'), 'x');
    await settle();

    expect(search).not.toHaveBeenCalled();
  });

  it('renders the three groups with the rows the library screens use', async () => {
    const repository = repositoryWith();
    const search = jest.spyOn(repository, 'search');
    const view = await renderSearch(repository);

    await fireEvent.changeText(view.getByTestId('search-field'), 'xtal');
    await settle();

    expect(search).toHaveBeenCalledWith(expect.objectContaining({ query: 'xtal' }));
    expect(view.getByTestId('search-track-t1')).toBeTruthy();
    expect(view.getByTestId('search-album-a1')).toBeTruthy();
    expect(view.getByTestId('search-artist-ar1')).toBeTruthy();
    expect(view.getByText('Aphex Twin · 4:55')).toBeTruthy();
  });

  it('opens the entity a row names', async () => {
    const view = await renderSearch(repositoryWith());

    await fireEvent.changeText(view.getByTestId('search-field'), 'xtal');
    await settle();
    await fireEvent.press(view.getByTestId('search-album-a1'));

    expect(mockPush).toHaveBeenCalledWith('/library/album/a1');
  });

  it('shows one empty state when every group came back empty', async () => {
    const view = await renderSearch(
      repositoryWith({ search: async ({ query }) => emptyResults(query) }),
    );

    await fireEvent.changeText(view.getByTestId('search-field'), 'zzz');
    await settle();

    expect(view.getByText('No results')).toBeTruthy();
  });

  it('shows the failure with a retry, not an empty state', async () => {
    const view = await renderSearch(
      repositoryWith({
        search: async () => {
          throw serverFailure(503, 'service_unavailable');
        },
      }),
    );

    await fireEvent.changeText(view.getByTestId('search-field'), 'xtal');
    await settle();

    expect(view.queryByText('No results')).toBeNull();
    expect(view.getByText(failureMessage(serverFailure(503, 'service_unavailable')))).toBeTruthy();
    expect(view.getByText('Retry')).toBeTruthy();
  });
});
