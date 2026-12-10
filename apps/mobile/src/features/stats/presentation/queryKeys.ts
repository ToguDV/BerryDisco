/**
 * One ranked section's cache key. The window and the sort are part of the key because they are
 * part of the request: `?sort=lastPlayedAt` is a different ranking, not a re-render.
 */

import type { StatsWindow } from '../data/statsRepository';

export const statsKeys = {
  all: () => ['stats'] as const,
  tracks: (window: StatsWindow) => ['stats', 'tracks', keyOf(window)] as const,
  albums: (window: StatsWindow) => ['stats', 'albums', keyOf(window)] as const,
  artists: (window: StatsWindow) => ['stats', 'artists', keyOf(window)] as const,
  yearInReview: (year?: number) => ['stats', 'year-in-review', year ?? ''] as const,
};

function keyOf(window: StatsWindow): string {
  return [window.from ?? '', window.to ?? '', window.sort ?? 'playCount'].join('|');
}
