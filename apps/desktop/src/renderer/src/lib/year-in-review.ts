import type { YearInReviewStats } from '@berrydisco/contracts';
import { formatCount, formatDuration } from './format';

export type YearFact = { label: string; value: string };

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
