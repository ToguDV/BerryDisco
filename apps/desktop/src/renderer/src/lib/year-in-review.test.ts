import { describe, expect, it } from 'vitest';
import type { YearInReviewStats } from '@berrydisco/contracts';
import { yearFacts } from './year-in-review';

function stats(overrides: Partial<YearInReviewStats> = {}): YearInReviewStats {
  return {
    year: 2026,
    from: '2026-01-01T00:00:00Z',
    to: '2027-01-01T00:00:00Z',
    playCount: 9214,
    totalMsPlayed: 3_600_000,
    completedCount: 9000,
    uniqueTrackCount: 2400,
    uniqueAlbumCount: 310,
    uniqueArtistCount: 180,
    firstPlayedAt: '2026-01-02T09:00:00Z',
    lastPlayedAt: '2026-12-04T22:41:09Z',
    byMonth: [],
    topTracks: [],
    generatedAt: '2026-12-05T10:15:00Z',
    ...overrides,
  } as YearInReviewStats;
}

describe('yearFacts', () => {
  it('formats the server totals as data rows', () => {
    expect(yearFacts(stats())).toEqual([
      { label: 'Plays', value: '9,214' },
      { label: 'Completed', value: '9,000' },
      { label: 'Time played', value: '1:00:00' },
      { label: 'Tracks', value: '2,400' },
      { label: 'Albums', value: '310' },
      { label: 'Artists', value: '180' },
    ]);
  });

  it('keeps zero totals as zero rows', () => {
    const facts = yearFacts(stats({ playCount: 0, totalMsPlayed: 0 }));
    expect(facts[0]).toEqual({ label: 'Plays', value: '0' });
    expect(facts[2]).toEqual({ label: 'Time played', value: '0:00' });
  });
});
