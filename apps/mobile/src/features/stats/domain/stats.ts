/**
 * Listening statistics, as the screen needs them.
 *
 * The three rankings are the `stats.detail` endpoints (`GET /server/stats/tracks`, `/albums`,
 * `/artists`), derived from `play_events` at read time (`API.md` §8.6). Nothing here is a counter
 * the client keeps: `playCount` is the server's, and a screen that showed a locally incremented
 * count would be a second source of truth (ADR-0007).
 */

/**
 * Below thirty plays the lists are noise — three tracks played twice is not "top tracks"
 * (`DESIGN.md` §4 screen 19). The threshold applies to the plays a section actually reports,
 * which is a lower bound of the total: a section under it shows `Not enough plays yet`.
 */
export const statsMinPlays = 30;

export type TrackStat = {
  trackId: string;
  title: string;
  albumId: string;
  albumTitle: string;
  albumArtistName: string;
  playCount: number;
  lastPlayedAt: string | null;
  totalMsPlayed: number;
  completedCount: number;
};

export type AlbumStat = {
  albumId: string;
  title: string;
  albumArtistName: string;
  playCount: number;
  lastPlayedAt: string | null;
  totalMsPlayed: number;
  completedCount: number;
  playedTrackCount: number;
};

export type ArtistStat = {
  artistId: string;
  name: string;
  playCount: number;
  lastPlayedAt: string | null;
  totalMsPlayed: number;
  completedCount: number;
  playedTrackCount: number;
};

/** Any of the three rows: the only field every section shares. */
export type CountedStat = { playCount: number };

/** One UTC calendar month bucket of a year-in-review aggregate (months 1-12, zeros kept). */
export type YearMonthStat = { month: number; playCount: number; totalMsPlayed: number };

/**
 * One calendar year's aggregate (`GET /server/stats/year-in-review`): the totals, the
 * twelve monthly buckets and the ten most played tracks of that year.
 */
export type YearInReview = {
  year: number;
  playCount: number;
  totalMsPlayed: number;
  completedCount: number;
  uniqueTrackCount: number;
  uniqueAlbumCount: number;
  uniqueArtistCount: number;
  byMonth: YearMonthStat[];
  topTracks: TrackStat[];
};

/** Whether a section has enough plays to mean anything. Pure, so the rule is testable. */
export function hasEnoughPlays(items: readonly CountedStat[], minimum: number = statsMinPlays): boolean {
  return items.reduce((total, item) => total + item.playCount, 0) >= minimum;
}
