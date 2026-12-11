import { describe, expect, it } from 'vitest';
import type { YearInReviewStats } from '@berrydisco/contracts';
import { yearFacts, yearMonths } from './year-in-review';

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

  it('titles the months with plays by month name and drops the zero buckets', () => {
    const months = yearMonths(
      stats({
        byMonth: [
          { month: 1, playCount: 0, totalMsPlayed: 0 },
          { month: 2, playCount: 3, totalMsPlayed: 30_000 },
          { month: 12, playCount: 1, totalMsPlayed: 10_000 },
        ] as YearInReviewStats['byMonth'],
      }),
    );
    expect(months).toEqual([
      { month: 2, label: 'Feb', playCount: 3, totalMsPlayed: 30_000 },
      { month: 12, label: 'Dec', playCount: 1, totalMsPlayed: 10_000 },
    ]);
  });

  it('falls back to the bare month number for a bucket outside 1-12', () => {
    const months = yearMonths(
      stats({
        byMonth: [{ month: 13, playCount: 2, totalMsPlayed: 20_000 }] as YearInReviewStats['byMonth'],
      }),
    );
    expect(months).toEqual([{ month: 13, label: '13', playCount: 2, totalMsPlayed: 20_000 }]);
  });
});
