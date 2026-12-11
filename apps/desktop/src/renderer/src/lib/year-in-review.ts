import type { YearInReviewStats } from '@berrydisco/contracts';
import { formatCount, formatDuration } from './format';

export type YearFact = { label: string; value: string };

export type YearMonth = { month: number; label: string; playCount: number; totalMsPlayed: number };

const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The months with plays, titled by month name (data, not copy). The server keeps the
 * twelve buckets with zeros; a bare `1`…`12` is neither a name nor a number with a unit
 * (DESIGN.md §1.1 R1/R4), and a zero month is a row that decorates, so both go.
 */
export function yearMonths(stats: YearInReviewStats): YearMonth[] {
  return stats.byMonth
    .filter((month) => month.playCount > 0)
    .map((month) => ({
      month: month.month,
      label: monthNames[month.month - 1] ?? `${month.month}`,
      playCount: month.playCount,
      totalMsPlayed: month.totalMsPlayed,
    }));
}

/**
 * The year-in-review totals as label/value rows (`GET /server/stats/year-in-review`).
 * Every value is the server's; the client only formats it. Pure so the mapping is
 * tested without rendering the stats page.
 */
export function yearFacts(stats: YearInReviewStats): YearFact[] {
  return [
    { label: 'Plays', value: formatCount(stats.playCount) },
    { label: 'Completed', value: formatCount(stats.completedCount) },
    { label: 'Time played', value: formatDuration(stats.totalMsPlayed) },
    { label: 'Tracks', value: formatCount(stats.uniqueTrackCount) },
    { label: 'Albums', value: formatCount(stats.uniqueAlbumCount) },
    { label: 'Artists', value: formatCount(stats.uniqueArtistCount) },
  ];
}
