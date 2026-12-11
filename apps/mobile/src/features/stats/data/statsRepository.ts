/**
 * The three `stats.detail` rankings over the shared API client.
 *
 * The window is optional and the sort is the contract's own vocabulary (`playCount`,
 * `lastPlayedAt`, `totalMsPlayed`), so the screen never invents an ordering: the server ranks.
 * Rows are mapped through the generated contract types (`WireTrackStat` below), so a
 * field rename or retype in `openapi.yaml` is a compile error here, in `data/`, where the
 * generated type stops (ADR-0014) — never a silent `0`/`''` on screen. The runtime
 * coercion of each field stays, so a field a proxy drops becomes `''`/`0`, never
 * `undefined` on screen.
 */

import type { ApiClient } from '@/api/client';
import type { components } from '@/api/schema.g';
import { api } from '@/core/services';

import type { AlbumStat, ArtistStat, TrackStat, YearInReview } from '../domain/stats';

type WireTrackStats = components['schemas']['TrackStatsList'];
type WireAlbumStats = components['schemas']['AlbumStatsList'];
type WireArtistStats = components['schemas']['ArtistStatsList'];
type WireTrackStat = components['schemas']['TrackStat'];
type WireYearInReview = components['schemas']['YearInReviewStats'];
type WireYearMonth = components['schemas']['YearMonthStat'];

/** How many rows a section asks for: one screenful, ranked, no cursor by contract. */
export const statsLimit = 20;

export type StatsSort = 'playCount' | 'lastPlayedAt' | 'totalMsPlayed';

export type StatsWindow = { from?: string; to?: string; sort?: StatsSort };

export type StatsRepository = {
  tracks(window?: StatsWindow): Promise<TrackStat[]>;
  albums(window?: StatsWindow): Promise<AlbumStat[]>;
  artists(window?: StatsWindow): Promise<ArtistStat[]>;
  /** The server's current calendar year: no year selector is shipped (DESIGN.md screen 19). */
  yearInReview(): Promise<YearInReview>;
};

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function nullableText(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function mapTrackStat(row: WireTrackStat): TrackStat {
  return {
    trackId: text(row.trackId),
    title: text(row.title),
    albumId: text(row.albumId),
    albumTitle: text(row.albumTitle),
    albumArtistName: text(row.albumArtistName),
    playCount: count(row.playCount),
    lastPlayedAt: nullableText(row.lastPlayedAt),
    totalMsPlayed: count(row.totalMsPlayed),
    completedCount: count(row.completedCount),
  };
}

function mapYearMonth(row: WireYearMonth): YearInReview['byMonth'][number] {
  return { month: count(row.month), playCount: count(row.playCount), totalMsPlayed: count(row.totalMsPlayed) };
}

export class ApiStatsRepository implements StatsRepository {
  constructor(private readonly apiClient: ApiClient = api) {}

  async tracks(window: StatsWindow = {}): Promise<TrackStat[]> {
    const page = await this.apiClient.request<WireTrackStats>('/server/stats/tracks', {
      query: queryOf(window),
    });
    return (page.items ?? []).map((row) => mapTrackStat(row));
  }

  async albums(window: StatsWindow = {}): Promise<AlbumStat[]> {
    const page = await this.apiClient.request<WireAlbumStats>('/server/stats/albums', {
      query: queryOf(window),
    });
    return (page.items ?? []).map((row) => ({
      albumId: text(row.albumId),
      title: text(row.title),
      albumArtistName: text(row.albumArtistName),
      playCount: count(row.playCount),
      lastPlayedAt: nullableText(row.lastPlayedAt),
      totalMsPlayed: count(row.totalMsPlayed),
      completedCount: count(row.completedCount),
      playedTrackCount: count(row.playedTrackCount),
    }));
  }

  async artists(window: StatsWindow = {}): Promise<ArtistStat[]> {
    const page = await this.apiClient.request<WireArtistStats>('/server/stats/artists', {
      query: queryOf(window),
    });
    return (page.items ?? []).map((row) => ({
      artistId: text(row.artistId),
      name: text(row.name),
      playCount: count(row.playCount),
      lastPlayedAt: nullableText(row.lastPlayedAt),
      totalMsPlayed: count(row.totalMsPlayed),
      completedCount: count(row.completedCount),
      playedTrackCount: count(row.playedTrackCount),
    }));
  }

  async yearInReview(): Promise<YearInReview> {
    const review = await this.apiClient.request<WireYearInReview>('/server/stats/year-in-review');
    return {
      year: count(review.year),
      playCount: count(review.playCount),
      totalMsPlayed: count(review.totalMsPlayed),
      completedCount: count(review.completedCount),
      uniqueTrackCount: count(review.uniqueTrackCount),
      uniqueAlbumCount: count(review.uniqueAlbumCount),
      uniqueArtistCount: count(review.uniqueArtistCount),
      byMonth: (review.byMonth ?? []).map(mapYearMonth),
      topTracks: (review.topTracks ?? []).map((row) => mapTrackStat(row)),
    };
  }
}

function queryOf(window: StatsWindow) {
  return { from: window.from, to: window.to, sort: window.sort, limit: statsLimit };
}

/** The app's instance; the screen accepts a repository by prop for tests. */
export const statsRepository: StatsRepository = new ApiStatsRepository(api);
