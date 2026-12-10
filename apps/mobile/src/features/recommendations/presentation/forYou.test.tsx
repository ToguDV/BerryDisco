/**
 * The "For you" surface: two labelled lists, each row carrying the reason the server gave, and a
 * play action that queues that list in its own order.
 *
 * What this asserts is the part a design review cares about: the reason is visible, the empty state
 * is a name rather than a sentence, and a failed surface reports one line instead of an empty list
 * pretending the account has nothing to rediscover.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import type { Track } from '@/features/library/domain/entities';

import type { RecommendationsRepository } from '../data/recommendationsApiRepository';
import type { Recommendation, RadioSeed } from '../domain/entities';
import { ForYouSection } from './ForYouSection';

const mockPlayFrom = jest.fn();

jest.mock('@/features/player/presentation/playback', () => ({
  playFrom: (...args: unknown[]) => mockPlayFrom(...args),
}));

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

function track(id: string, title: string): Track {
  return {
    id,
    title,
    albumId: 'a1',
    albumTitle: 'Album One',
    albumArtistId: 'ar1',
    albumArtistName: 'The Artist',
    artists: [{ id: 'ar1', name: 'The Artist' }],
    genreId: null,
    genreName: null,
    trackNo: 1,
    discNo: 1,
    year: 1992,
    durationMs: 293_000,
    codec: 'flac',
    container: 'flac',
    bitrateKbps: 1411,
    lossless: true,
    sampleRateHz: 44_100,
    channels: 2,
    fileSizeBytes: 41_280_000,
    hasCover: false,
    metadataConfidence: 'high',
    playCount: 0,
    lastPlayedAt: null,
    addedAt: '2026-11-02T21:10:00Z',
  };
}

class FakeRecommendations implements RecommendationsRepository {
  forgottenRows: Recommendation[] = [
    { track: track('t1', 'Xtal'), reason: 'rediscover' },
    { track: track('t2', 'Tha'), reason: 'rediscover' },
  ];
  discoveryRows: Recommendation[] = [
    { track: track('t3', 'Ageispolis'), reason: 'because_you_play' },
  ];
  failure: Error | null = null;
  readonly radioSeeds: RadioSeed[] = [];

  async radio(seed: RadioSeed): Promise<Recommendation[]> {
    this.radioSeeds.push(seed);
    if (this.failure) throw this.failure;
    return [{ track: track('t4', 'Pulsewidth'), reason: 'similar_to' }];
  }

  async forgotten(): Promise<Recommendation[]> {
    if (this.failure) throw this.failure;
    return this.forgottenRows;
  }

  async discovery(): Promise<Recommendation[]> {
    if (this.failure) throw this.failure;
    return this.discoveryRows;
  }
}

async function renderSection(repository: RecommendationsRepository) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ForYouSection repository={repository} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockPlayFrom.mockClear();
});

describe('ForYouSection', () => {
  it('renders both lists with the reason on every row', async () => {
    await renderSection(new FakeRecommendations());

    // Wait for a data row, not the heading: the heading renders before the queries
    // resolve, so asserting on rows right after it races the fetch (green locally,
    // red on the slower hosted runner).
    await waitFor(() => expect(screen.getByText('Xtal')).toBeTruthy());
    expect(screen.getByText('Forgotten favourites')).toBeTruthy();
    expect(screen.getByText('Discovery')).toBeTruthy();
    expect(screen.getByText('Xtal')).toBeTruthy();
    expect(screen.getByText('Ageispolis')).toBeTruthy();
    // The reason's name, in the user's words, once per row.
    expect(screen.getAllByText('Rediscover')).toHaveLength(2);
    expect(screen.getByText('You play')).toBeTruthy();
  });

  it('plays the clicked row with the rest of its list, in the server order', async () => {
    await renderSection(new FakeRecommendations());

    await waitFor(() => expect(screen.getByText('Tha')).toBeTruthy());
    await fireEvent.press(screen.getByText('Tha'));

    expect(mockPlayFrom).toHaveBeenCalledTimes(1);
    const [queue, index, context] = mockPlayFrom.mock.calls[0] as [Track[], number, string];
    expect(queue.map((entry) => entry.id)).toEqual(['t1', 't2']);
    expect(index).toBe(1);
    expect(context).toBe('Forgotten favourites');
  });

  it('shows a name, not a sentence, when a list has nothing to offer', async () => {
    const repository = new FakeRecommendations();
    repository.discoveryRows = [];
    await renderSection(repository);

    await waitFor(() => expect(screen.getByText('No discovery yet')).toBeTruthy());
  });

  it('reports one line on failure instead of an empty list', async () => {
    const repository = new FakeRecommendations();
    repository.failure = { kind: 'network' } as unknown as Error;
    await renderSection(repository);

    await waitFor(() =>
      expect(screen.getAllByText('Server unreachable. Retry.').length).toBeGreaterThan(0),
    );
  });
});
