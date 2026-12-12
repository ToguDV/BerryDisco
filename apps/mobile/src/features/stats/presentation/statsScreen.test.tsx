/**
 * Stats: three independent sections, each with its own loading, failure and threshold state.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render } from '@testing-library/react-native';

import { capabilityAbsent, capabilityPresent } from '@/core/capabilities';
import { failureMessage, serverFailure } from '@/core/errors/apiFailure';

import type { StatsRepository } from '../data/statsRepository';
import { StatsScreen } from './StatsScreen';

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

function repositoryWith(overrides: Partial<StatsRepository> = {}): StatsRepository {
  return {
    tracks: async () => [
      {
        trackId: 't1',
        title: 'Xtal',
        albumId: 'a1',
        albumTitle: 'SAW 85-92',
        albumArtistName: 'Aphex Twin',
        playCount: 40,
        lastPlayedAt: null,
        totalMsPlayed: 1_000,
        completedCount: 40,
      },
    ],
    albums: async () => [
      {
        albumId: 'a1',
        title: 'SAW 85-92',
        albumArtistName: 'Aphex Twin',
        playCount: 40,
        lastPlayedAt: null,
        totalMsPlayed: 1_000,
        completedCount: 40,
        playedTrackCount: 13,
      },
    ],
    artists: async () => [
      {
        artistId: 'ar1',
        name: 'Aphex Twin',
        playCount: 40,
        lastPlayedAt: null,
        totalMsPlayed: 1_000,
        completedCount: 40,
        playedTrackCount: 13,
      },
    ],
    yearInReview: async () => ({
      year: 2026,
      playCount: 120,
      totalMsPlayed: 3_600_000,
      completedCount: 100,
      uniqueTrackCount: 40,
      uniqueAlbumCount: 10,
      uniqueArtistCount: 8,
      byMonth: [
        { month: 1, playCount: 120, totalMsPlayed: 3_600_000 },
        { month: 2, playCount: 0, totalMsPlayed: 0 },
      ],
      topTracks: [
        {
          trackId: 't1',
          title: 'Xtal',
          albumId: 'a1',
          albumTitle: 'SAW 85-92',
          albumArtistName: 'Aphex Twin',
          playCount: 40,
          lastPlayedAt: null,
          totalMsPlayed: 1_000,
          completedCount: 40,
        },
      ],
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

async function renderStats(repository: StatsRepository, capability = capabilityPresent) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = await render(
    <QueryClientProvider client={client}>
      <StatsScreen capability={capability} repository={repository} />
    </QueryClientProvider>,
  );
  await settle();
  return view;
}

beforeEach(() => {
  mockPush.mockClear();
});

describe('the capability gate', () => {
  it('renders no query and no list when stats.detail is absent', async () => {
    const repository = repositoryWith();
    const tracks = jest.spyOn(repository, 'tracks');
    const view = await renderStats(repository, capabilityAbsent);

    expect(view.getByText('Stats unavailable')).toBeTruthy();
    expect(view.queryByTestId('stats-screen')).toBeNull();
    expect(tracks).not.toHaveBeenCalled();
  });
});

describe('the year in review', () => {
  it('renders the totals, the month buckets and the top tracks, and opens the track', async () => {
    const view = await renderStats(repositoryWith());

    expect(view.getByText('Year in review · 2026')).toBeTruthy();
    expect(view.getByTestId('stats-year-fact-plays')).toBeTruthy();
    expect(view.getByText('120')).toBeTruthy();
    expect(view.getByTestId('stats-year-month-1')).toBeTruthy();
    expect(view.getByText('Jan')).toBeTruthy();
    expect(view.queryByTestId('stats-year-month-2')).toBeNull();
    expect(view.getByTestId('stats-year-track-t1')).toBeTruthy();

    await fireEvent.press(view.getByTestId('stats-year-track-t1'));
    expect(mockPush).toHaveBeenCalledWith('/library/track/t1');
  });

  it('says "Not enough plays yet" for a year with no plays, and keeps its own failure separate', async () => {
    const quiet = await renderStats(
      repositoryWith({
        yearInReview: async () => ({
          year: 2026,
          playCount: 0,
          totalMsPlayed: 0,
          completedCount: 0,
          uniqueTrackCount: 0,
          uniqueAlbumCount: 0,
          uniqueArtistCount: 0,
          byMonth: [],
          topTracks: [],
        }),
      }),
    );
    expect(quiet.getByText('Year in review · 2026')).toBeTruthy();
    expect(quiet.getByText('Not enough plays yet')).toBeTruthy();
    expect(quiet.queryByTestId('stats-year-fact-plays')).toBeNull();
    expect(quiet.getByTestId('stats-track-t1')).toBeTruthy();

    const failing = await renderStats(
      repositoryWith({
        yearInReview: async () => {
          throw serverFailure(500, 'internal_error');
        },
      }),
    );
    expect(failing.getByText(failureMessage(serverFailure(500, 'internal_error')))).toBeTruthy();
    expect(failing.getByTestId('stats-track-t1')).toBeTruthy();
  });
  it('applies the thirty-play floor to the year section, like the rankings', async () => {
    const view = await renderStats(
      repositoryWith({
        yearInReview: async () => ({
          year: 2026,
          playCount: 12,
          totalMsPlayed: 720_000,
          completedCount: 5,
          uniqueTrackCount: 4,
          uniqueAlbumCount: 2,
          uniqueArtistCount: 1,
          byMonth: [{ month: 1, playCount: 12, totalMsPlayed: 720_000 }],
          topTracks: [],
        }),
      }),
    );

    expect(view.getByText('Year in review · 2026')).toBeTruthy();
    expect(view.getByText('Not enough plays yet')).toBeTruthy();
    expect(view.queryByTestId('stats-year-fact-plays')).toBeNull();
    expect(view.queryByTestId('stats-year-month-1')).toBeNull();
  });
});

describe('the three sections', () => {
  it('renders one row per ranking and opens the entity it names', async () => {
    const view = await renderStats(repositoryWith());

    expect(view.getByTestId('stats-track-t1')).toBeTruthy();
    expect(view.getByTestId('stats-album-a1')).toBeTruthy();
    expect(view.getByTestId('stats-artist-ar1')).toBeTruthy();

    await fireEvent.press(view.getByTestId('stats-track-t1'));
    expect(mockPush).toHaveBeenCalledWith('/library/track/t1');
  });

  it('says "Not enough plays yet" for a section under the threshold', async () => {
    const view = await renderStats(
      repositoryWith({
        tracks: async () => [],
        artists: async () => [],
      }),
    );

    // Tracks and artists are empty, the album section still has 40 plays.
    expect(view.getAllByText('Not enough plays yet')).toHaveLength(2);
    expect(view.getByTestId('stats-album-a1')).toBeTruthy();
  });

  it('keeps the sections that answered when one of them fails', async () => {
    const view = await renderStats(
      repositoryWith({
        albums: async () => {
          throw serverFailure(500, 'internal_error');
        },
      }),
    );

    expect(view.getByTestId('stats-track-t1')).toBeTruthy();
    expect(view.getByTestId('stats-artist-ar1')).toBeTruthy();
    // The failing section names the failure; the other two still render their rows.
    expect(view.getByText(failureMessage(serverFailure(500, 'internal_error')))).toBeTruthy();
  });
});
