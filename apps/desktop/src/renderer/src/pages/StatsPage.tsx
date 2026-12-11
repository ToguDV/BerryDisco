import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, Navigate } from 'react-router-dom';
import { ChartNoAxesColumn } from 'lucide-react';
import type { AlbumStatsList, ArtistStatsList, TrackStatsList, YearInReviewStats } from '@berrydisco/contracts';
import { get } from '../lib/api';
import { canViewStats } from '../lib/capabilities';
import { errorMessage } from '../lib/errors';
import { formatCount, formatDate, formatDuration } from '../lib/format';
import { yearFacts, yearMonths } from '../lib/year-in-review';
import { useSessionState } from '../lib/session';
import { EmptyState, ErrorBanner, PageHeader, SkeletonRows } from '../components/ui';

/**
 * Listening stats (M3), gated on `stats.detail`. Aggregates are derived server-side
 * from `play_events` at read time; the client only ranks what it is given and
 * formats every number as data (`numeric-md`), never as prose.
 */
export function StatsPage(): ReactNode {
  const session = useSessionState();
  const enabled = canViewStats(session?.serverInfo);

  const tracks = useQuery({
    queryKey: ['stats', 'tracks'],
    queryFn: () => get<TrackStatsList>('/server/stats/tracks?limit=50'),
    enabled,
    staleTime: 60_000,
  });
  const albums = useQuery({
    queryKey: ['stats', 'albums'],
    queryFn: () => get<AlbumStatsList>('/server/stats/albums?limit=50'),
    enabled,
    staleTime: 60_000,
  });
  const artists = useQuery({
    queryKey: ['stats', 'artists'],
    queryFn: () => get<ArtistStatsList>('/server/stats/artists?limit=50'),
    enabled,
    staleTime: 60_000,
  });
  const year = useQuery({
    queryKey: ['stats', 'year-in-review'],
    queryFn: () => get<YearInReviewStats>('/server/stats/year-in-review'),
    enabled,
    staleTime: 60_000,
  });

  if (!enabled) return <Navigate to="/tracks" replace />;

  const pending = tracks.isPending || albums.isPending || artists.isPending || year.isPending;
  const noPlays =
    tracks.isSuccess &&
    albums.isSuccess &&
    artists.isSuccess &&
    tracks.data.items.length === 0 &&
    albums.data.items.length === 0 &&
    artists.data.items.length === 0;

  return (
    <div className="route">
      <PageHeader title="Stats" />

      {year.error ? (
        <ErrorBanner
          message={errorMessage(year.error instanceof Error ? year.error.message : null)}
          onRetry={() => void year.refetch()}
        />
      ) : null}
      {tracks.error ? (
        <ErrorBanner
          message={errorMessage(tracks.error instanceof Error ? tracks.error.message : null)}
          onRetry={() => void tracks.refetch()}
        />
      ) : null}
      {albums.error ? (
        <ErrorBanner
          message={errorMessage(albums.error instanceof Error ? albums.error.message : null)}
          onRetry={() => void albums.refetch()}
        />
      ) : null}
      {artists.error ? (
        <ErrorBanner
          message={errorMessage(artists.error instanceof Error ? artists.error.message : null)}
          onRetry={() => void artists.refetch()}
        />
      ) : null}

      {pending ? <SkeletonRows count={8} /> : null}
      {noPlays ? (
        <EmptyState icon={<ChartNoAxesColumn className="icon-xl" aria-hidden />} title="No plays yet" />
      ) : null}

      {year.data && year.data.playCount > 0 ? (
        <>
          <section className="section">
            <div className="section-head">
              <h2 className="t-title-sm">Year in review</h2>
              <span className="t-numeric-md dim">{year.data.year}</span>
            </div>
            <ul className="stat-list">
              {yearFacts(year.data).map((fact) => (
                <li key={fact.label} className="stat-row">
                  <span className="stat-main">
                    <span className="t-body-md">{fact.label}</span>
                  </span>
                  <span className="t-numeric-md">{fact.value}</span>
                </li>
              ))}
            </ul>
          </section>

          {yearMonths(year.data).length > 0 ? (
            <section className="section">
              <div className="section-head">
                <h2 className="t-title-sm">By month</h2>
              </div>
              <ul className="stat-list">
                {yearMonths(year.data).map((month) => (
                  <li key={month.month} className="stat-row">
                    <span className="stat-main">
                      <span className="t-body-md">{month.label}</span>
                    </span>
                    <span className="t-numeric-md">{formatCount(month.playCount)}</span>
                    <span className="t-numeric-md dim">{formatDuration(month.totalMsPlayed)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {year.data.topTracks.length > 0 ? (
            <section className="section">
              <div className="section-head">
                <h2 className="t-title-sm">Top tracks this year</h2>
              </div>
              <ul className="stat-list">
                {year.data.topTracks.map((item) => (
                  <li key={item.trackId} className="stat-row">
                    <span className="stat-main">
                      <span className="t-body-md">{item.title}</span>
                      <span className="t-body-sm dim">{item.albumArtistName}</span>
                    </span>
                    <span className="t-numeric-md">{formatCount(item.playCount)}</span>
                    <span className="t-numeric-md dim">{formatDuration(item.totalMsPlayed)}</span>
                    <span className="t-numeric-md dim">{formatDate(item.lastPlayedAt)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      ) : null}

      {tracks.data && tracks.data.items.length > 0 ? (
        <section className="section">
          <div className="section-head">
            <h2 className="t-title-sm">Top tracks</h2>
          </div>
          <ul className="stat-list">
            {tracks.data.items.map((item) => (
              <li key={item.trackId} className="stat-row">
                <span className="stat-main">
                  <span className="t-body-md">{item.title}</span>
                  <span className="t-body-sm dim">{item.albumArtistName}</span>
                </span>
                <span className="t-numeric-md">{formatCount(item.playCount)}</span>
                <span className="t-numeric-md dim">{formatDuration(item.totalMsPlayed)}</span>
                <span className="t-numeric-md dim">{formatDate(item.lastPlayedAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {albums.data && albums.data.items.length > 0 ? (
        <section className="section">
          <div className="section-head">
            <h2 className="t-title-sm">Top albums</h2>
          </div>
          <ul className="stat-list">
            {albums.data.items.map((item) => (
              <li key={item.albumId}>
                <Link className="stat-row" to={`/albums/${item.albumId}`}>
                  <span className="stat-main">
                    <span className="t-body-md">{item.title}</span>
                    <span className="t-body-sm dim">{item.albumArtistName}</span>
                  </span>
                  <span className="t-numeric-md">{formatCount(item.playCount)}</span>
                  <span className="t-numeric-md dim">{formatDuration(item.totalMsPlayed)}</span>
                  <span className="t-numeric-md dim">{formatDate(item.lastPlayedAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {artists.data && artists.data.items.length > 0 ? (
        <section className="section">
          <div className="section-head">
            <h2 className="t-title-sm">Top artists</h2>
          </div>
          <ul className="stat-list">
            {artists.data.items.map((item) => (
              <li key={item.artistId}>
                <Link className="stat-row" to={`/artists/${item.artistId}`}>
                  <span className="stat-main">
                    <span className="t-body-md">{item.name}</span>
                  </span>
                  <span className="t-numeric-md">{formatCount(item.playCount)}</span>
                  <span className="t-numeric-md dim">{formatDuration(item.totalMsPlayed)}</span>
                  <span className="t-numeric-md dim">{formatDate(item.lastPlayedAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
