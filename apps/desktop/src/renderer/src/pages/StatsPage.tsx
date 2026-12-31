import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, Navigate } from 'react-router-dom';
import {
  Calendar,
  ChartNoAxesColumn,
  Disc3,
  Headphones,
  MicVocal,
  Play,
} from 'lucide-react';
import type {
  AlbumStatsList,
  ArtistStatsList,
  Track,
  TrackStatsList,
  YearInReviewStats,
} from '@berrydisco/contracts';
import { get, queryString } from '../lib/api';
import { canViewStats } from '../lib/capabilities';
import { errorMessage } from '../lib/errors';
import { formatCount, formatDuration, plural } from '../lib/format';
import { yearFacts, yearMonths } from '../lib/year-in-review';
import { useSessionState } from '../lib/session';
import { usePlayer } from '../store/player';
import { useUi } from '../store/ui';
import { AlbumArtwork, Artwork, ArtistArtwork } from '../components/Artwork';
import { EmptyState, ErrorBanner, PageHeader, SkeletonRows } from '../components/ui';

function formatHoursMinutes(ms: number): string {
  const totalMinutes = Math.max(0, Math.round(ms / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return `${hours}h ${minutes}m`;
}

function barWidth(value: number, max: number): string {
  if (max <= 0 || value <= 0) return '0%';
  return `${Math.max(4, Math.round((value / max) * 100))}%`;
}

/**
 * Listening stats (M3), gated on `stats.detail`. Aggregates are derived server-side
 * from `play_events` at read time; the client renders the server's numbers with their
 * units and never invents deltas, streaks or shares.
 */
export function StatsPage(): ReactNode {
  const session = useSessionState();
  const enabled = canViewStats(session?.serverInfo);
  const playQueue = usePlayer((state) => state.playQueue);
  const showToast = useUi((state) => state.showToast);

  const year = useQuery({
    queryKey: ['stats', 'year-in-review'],
    queryFn: () => get<YearInReviewStats>('/server/stats/year-in-review'),
    enabled,
    staleTime: 60_000,
  });
  const yearData = year.data;
  const yearFrom = yearData?.from;
  const yearTo = yearData?.to;
  const yearWindowReady = Boolean(yearFrom && yearTo);

  // Every list on this page is scoped to the same calendar year as the review header and
  // recap, so "Top album"/"Top track" can never mix an all-time winner into the year panel.
  const tracks = useQuery({
    queryKey: ['stats', 'tracks', yearFrom ?? null, yearTo ?? null],
    queryFn: () => {
      if (!yearFrom || !yearTo) return Promise.reject(new Error('stats_window_unavailable'));
      return get<TrackStatsList>(
        `/server/stats/tracks${queryString({ from: yearFrom, to: yearTo, limit: 10 })}`,
      );
    },
    enabled: enabled && yearWindowReady,
    staleTime: 60_000,
  });
  const albums = useQuery({
    queryKey: ['stats', 'albums', yearFrom ?? null, yearTo ?? null],
    queryFn: () => {
      if (!yearFrom || !yearTo) return Promise.reject(new Error('stats_window_unavailable'));
      return get<AlbumStatsList>(
        `/server/stats/albums${queryString({ from: yearFrom, to: yearTo, limit: 10 })}`,
      );
    },
    enabled: enabled && yearWindowReady,
    staleTime: 60_000,
  });
  const artists = useQuery({
    queryKey: ['stats', 'artists', yearFrom ?? null, yearTo ?? null],
    queryFn: () => {
      if (!yearFrom || !yearTo) return Promise.reject(new Error('stats_window_unavailable'));
      return get<ArtistStatsList>(
        `/server/stats/artists${queryString({ from: yearFrom, to: yearTo, limit: 10 })}`,
      );
    },
    enabled: enabled && yearWindowReady,
    staleTime: 60_000,
  });

  if (!enabled) return <Navigate to="/tracks" replace />;

  const pending =
    year.isPending ||
    (yearWindowReady && (tracks.isPending || albums.isPending || artists.isPending));
  const noPlays =
    year.isSuccess &&
    year.data.playCount === 0 &&
    tracks.isSuccess &&
    albums.isSuccess &&
    artists.isSuccess &&
    tracks.data.items.length === 0 &&
    albums.data.items.length === 0 &&
    artists.data.items.length === 0;

  const hasYear = yearData !== undefined && yearData.playCount > 0;
  const months = hasYear ? yearMonths(yearData) : [];
  const maxMonth = Math.max(...months.map((month) => month.playCount), 1);

  const trackItems = tracks.data?.items ?? [];
  const albumItems = albums.data?.items ?? [];
  const artistItems = artists.data?.items ?? [];
  const maxTrackPlays = Math.max(...trackItems.map((item) => item.playCount), 1);
  const maxAlbumPlays = Math.max(...albumItems.map((item) => item.playCount), 1);
  const maxArtistPlays = Math.max(...artistItems.map((item) => item.playCount), 1);

  const playStatTrack = async (trackId: string): Promise<void> => {
    try {
      const track = await get<Track>(`/tracks/${trackId}`);
      playQueue([track], 0, 'Top tracks');
    } catch (error) {
      showToast(errorMessage(error instanceof Error ? error.message : null), { persistent: true });
    }
  };

  const errorBanner = (
    query: { error: unknown; refetch: () => unknown },
  ): ReactNode =>
    query.error ? (
      <ErrorBanner
        message={errorMessage(query.error instanceof Error ? query.error.message : null)}
        onRetry={() => void query.refetch()}
      />
    ) : null;

  return (
    <div className="route stats-page">
      <PageHeader
        title="Your listening"
        eyebrow={
          <>
            <span className="num">STATS</span>
            {yearData ? ` · ${yearData.year}` : ''}
          </>
        }
        facts={
          hasYear ? (
            <>
              <span className="t-numeric-md">{plural(yearData.playCount, 'play')}</span>
              <span className="dim">·</span>
              <span className="t-numeric-md">{formatHoursMinutes(yearData.totalMsPlayed)}</span>
              <span className="dim">·</span>
              <span className="t-numeric-md">{plural(yearData.uniqueTrackCount, 'track')}</span>
            </>
          ) : undefined
        }
        actions={
          yearData ? (
            <span className="pill pill-accent stats-year-pill">
              <Calendar className="ic-sm" aria-hidden />
              <span className="t-numeric-md">{yearData.year}</span>
            </span>
          ) : undefined
        }
      />

      {errorBanner(year)}
      {errorBanner(tracks)}
      {errorBanner(albums)}
      {errorBanner(artists)}

      {pending ? <SkeletonRows count={8} /> : null}

      {noPlays ? (
        <EmptyState icon={<ChartNoAxesColumn className="icon-xl" aria-hidden />} title="No plays yet" />
      ) : null}

      {hasYear ? (
        <>
          <div className="stat-grid">
            <div className="stat-card">
              <span className="stat-card-icon" aria-hidden>
                <Headphones className="ic-sm" />
              </span>
              <span className="stat-card-value">{formatHoursMinutes(yearData.totalMsPlayed)}</span>
              <span className="stat-card-label">Time listened</span>
            </div>
            <div className="stat-card">
              <span className="stat-card-icon" aria-hidden>
                <Play className="ic-sm" />
              </span>
              <span className="stat-card-value">{formatCount(yearData.playCount)}</span>
              <span className="stat-card-label">Plays</span>
            </div>
            <div className="stat-card">
              <span className="stat-card-icon" aria-hidden>
                <Disc3 className="ic-sm" />
              </span>
              <span className="stat-card-value">{formatCount(yearData.uniqueTrackCount)}</span>
              <span className="stat-card-label">Unique tracks</span>
            </div>
            <div className="stat-card">
              <span className="stat-card-icon" aria-hidden>
                <MicVocal className="ic-sm" />
              </span>
              <span className="stat-card-value">{formatCount(yearData.uniqueArtistCount)}</span>
              <span className="stat-card-label">Unique artists</span>
            </div>
          </div>

          <div className="stats-grid">
            <section className="panel stats-chart-panel">
              <h2 className="t-title-md">By month</h2>
              <div className="panel-sub t-numeric-sm">{yearData.year}</div>
              {months.length > 0 ? (
                <div className="stat-chart">
                  {months.map((month) => {
                    const value = `${month.label}: ${formatCount(month.playCount)} ${month.playCount === 1 ? 'play' : 'plays'}, ${formatDuration(month.totalMsPlayed)}`;
                    return (
                      <div
                        key={month.month}
                        className="stat-month"
                        role="img"
                        tabIndex={0}
                        aria-label={value}
                        title={value}
                      >
                        <span className="stat-month-track" aria-hidden>
                          <span
                            className="stat-month-bar"
                            style={{ height: `${Math.max(6, Math.round((month.playCount / maxMonth) * 100))}%` }}
                          />
                        </span>
                        <span className="stat-month-value" aria-hidden>
                          {formatCount(month.playCount)}
                        </span>
                        <em className="stat-month-label">{month.label}</em>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="t-numeric-sm dim">—</p>
              )}
            </section>

            <section className="panel stats-recap-panel">
              <h2 className="t-title-md">Year in review</h2>
              <dl className="recap-facts">
                {yearFacts(yearData).map((fact) => (
                  <div key={fact.label}>
                    <dt>{fact.label}</dt>
                    <dd className="t-numeric-md">{fact.value}</dd>
                  </div>
                ))}
                {albumItems[0] ? (
                  <div>
                    <dt>Top album</dt>
                    <dd>{albumItems[0].title}</dd>
                  </div>
                ) : null}
                {yearData.topTracks[0] ? (
                  <div>
                    <dt>Top track</dt>
                    <dd>{yearData.topTracks[0].title}</dd>
                  </div>
                ) : null}
              </dl>
            </section>
          </div>
        </>
      ) : null}

      {trackItems.length > 0 || albumItems.length > 0 || artistItems.length > 0 ? (
        <>
          <div className="stats-grid stats-lists-grid">
            {trackItems.length > 0 ? (
              <section className="panel stats-panel">
                <div className="stats-panel-head">
                  <h2 className="t-title-md">Top tracks</h2>
                </div>
                <ul className="stat-top-list">
                  {trackItems.map((item, index) => (
                    <li key={item.trackId}>
                      <button
                        type="button"
                        className="stat-top-row"
                        onClick={() => void playStatTrack(item.trackId)}
                      >
                        <span className="sr-only">Play</span>{' '}
                        <span className="stat-rank t-numeric-xs">{index + 1}</span>
                        <Artwork
                          title={item.title}
                          seed={item.albumId}
                          trackId={item.trackId}
                          hasCover={item.hasCover}
                          albumCoverId={item.albumId}
                          hasAlbumCover={item.hasExternalCover}
                          size="thumb"
                          className="stat-art"
                        />
                        <span className="stat-top-text">
                          <b>{item.title}</b>
                          <span>{item.albumArtistName}</span>
                        </span>
                        <span className="stat-top-bar" aria-hidden>
                          <i style={{ width: barWidth(item.playCount, maxTrackPlays) }} />
                        </span>
                        <span className="stat-top-value t-numeric-sm">
                          {formatCount(item.playCount)}×
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {albumItems.length > 0 ? (
              <section className="panel stats-panel">
                <div className="stats-panel-head">
                  <h2 className="t-title-md">Top albums</h2>
                </div>
                <ul className="stat-top-list">
                  {albumItems.map((item, index) => (
                    <li key={item.albumId}>
                      <Link className="stat-top-row" to={`/albums/${item.albumId}`}>
                        <span className="stat-rank t-numeric-xs">{index + 1}</span>
                        <AlbumArtwork
                          album={{
                            id: item.albumId,
                            title: item.title,
                            hasCover: item.hasCover,
                            hasExternalCover: item.hasExternalCover,
                          }}
                          size="thumb"
                          className="stat-art"
                        />
                        <span className="stat-top-text">
                          <b>{item.title}</b>
                          <span>{item.albumArtistName}</span>
                        </span>
                        <span className="stat-top-bar" aria-hidden>
                          <i style={{ width: barWidth(item.playCount, maxAlbumPlays) }} />
                        </span>
                        <span className="stat-top-value t-numeric-sm">
                          {formatCount(item.playCount)}×
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>

          {artistItems.length > 0 ? (
            <section className="panel stats-panel stats-artists-panel">
              <div className="stats-panel-head">
                <h2 className="t-title-md">Top artists</h2>
              </div>
              <ul className="stat-top-list">
                {artistItems.map((item, index) => (
                  <li key={item.artistId}>
                    <Link className="stat-top-row" to={`/artists/${item.artistId}`}>
                      <span className="stat-rank t-numeric-xs">{index + 1}</span>
                      <ArtistArtwork
                        name={item.name}
                        seed={item.artistId}
                        artistId={item.artistId}
                        hasImage={item.hasImage}
                        size="sm"
                        className="stat-art"
                      />
                      <span className="stat-top-text">
                        <b>{item.name}</b>
                        <span>{plural(item.playedTrackCount, 'track')}</span>
                      </span>
                      <span className="stat-top-bar" aria-hidden>
                        <i style={{ width: barWidth(item.playCount, maxArtistPlays) }} />
                      </span>
                      <span className="stat-top-value t-numeric-sm">
                        {formatCount(item.playCount)}×
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
