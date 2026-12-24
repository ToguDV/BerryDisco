import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Disc3, Heart, History, Radio, Sparkles } from 'lucide-react';
import type {
  RecommendationItem,
  RecommendationList,
  RecommendationReason,
  Track,
} from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatCount } from '../lib/format';
import { hasRecommendations, reasonLabel } from '../lib/recommendations';
import { useSessionState } from '../lib/session';
import { useRadio } from '../hooks/useRadio';
import { usePlayer } from '../store/player';
import { useUi } from '../store/ui';
import { Artwork } from '../components/Artwork';
import { TrackTable } from '../components/TrackTable';
import { Button, EmptyState, ErrorBanner, PageHeader, SkeletonRows, cx } from '../components/ui';

function reasonMap(items: RecommendationItem[]): ReadonlyMap<string, RecommendationReason> {
  return new Map(items.map((item) => [item.track.id, item.reason]));
}

function ReasonIcon({ reason }: { reason: RecommendationReason }): ReactNode {
  if (reason === 'because_you_play') return <Heart className="ic" aria-hidden />;
  if (reason === 'rediscover') return <History className="ic" aria-hidden />;
  return <Sparkles className="ic" aria-hidden />;
}

function reasonTone(reason: RecommendationReason): string {
  if (reason === 'rediscover') return 'reason berry';
  if (reason === 'because_you_play') return 'reason gold';
  return 'reason';
}

function artistLine(track: Track): string {
  const artists = track.artists.map((artist) => artist.name).join(', ');
  return artists || track.albumArtistName;
}

/**
 * Recommendations (M4, DESIGN.md §4 #19): a track-seeded radio hero, the discovery mix as
 * cards that start the whole list at the chosen row, and forgotten favourites as a track
 * table. Every row carries the server's reason and every control is backed by a real
 * endpoint; a server without the capability sees only the library fallback.
 */
export function ForYouPage(): ReactNode {
  const session = useSessionState();
  const navigate = useNavigate();
  const capable = hasRecommendations(session?.serverInfo ?? undefined);
  const playQueue = usePlayer((state) => state.playQueue);
  const isPlaying = usePlayer((state) => state.isPlaying);
  const showToast = useUi((state) => state.showToast);
  const [seedId, setSeedId] = useState<string | null>(null);

  const recent = useQuery({
    queryKey: ['foryou', 'seed-tracks'],
    queryFn: () => get<Page<Track>>(`/tracks${queryString({ limit: 6, sort: '-addedAt' })}`),
    enabled: capable,
    staleTime: 60_000,
  });

  const discovery = useQuery({
    queryKey: ['rec-discovery'],
    queryFn: () => get<RecommendationList>(`/recommendations/discovery${queryString({ limit: 50 })}`),
    enabled: capable,
    staleTime: 60_000,
  });

  const forgotten = useQuery({
    queryKey: ['rec-forgotten'],
    queryFn: () => get<RecommendationList>(`/recommendations/forgotten${queryString({ limit: 50 })}`),
    enabled: capable,
    staleTime: 60_000,
  });

  const seedTracks = recent.data?.items ?? [];
  const selectedSeed = seedTracks.find((track) => track.id === seedId) ?? seedTracks[0] ?? null;
  const radio = useRadio(
    { type: 'track', id: selectedSeed?.id ?? '' },
    selectedSeed?.title ?? 'Radio',
    {
      onEmpty: () => showToast('No similar tracks to start radio'),
    },
  );

  if (!capable) {
    return (
      <div className="route">
        <PageHeader title="Recommendations" />
        <EmptyState
          icon={<Disc3 className="icon-xl" aria-hidden />}
          title="Nothing here"
          action={
            <Button variant="secondary" onClick={() => navigate('/tracks')}>
              Browse tracks
            </Button>
          }
        />
      </div>
    );
  }

  const discoveryItems = discovery.data?.items ?? [];
  const forgottenItems = forgotten.data?.items ?? [];

  const surprise = (): void => {
    if (seedTracks.length === 0) return;
    const pool =
      seedTracks.length > 1
        ? seedTracks.filter((track) => track.id !== selectedSeed?.id)
        : seedTracks;
    const pick = pool[Math.floor(Math.random() * pool.length)] ?? seedTracks[0];
    if (pick) setSeedId(pick.id);
  };

  const playDiscoveryAt = (index: number): void => {
    if (discoveryItems.length === 0) return;
    playQueue(
      discoveryItems.map((item) => item.track),
      index,
      'Discovery mix',
      { reasons: reasonMap(discoveryItems) },
    );
  };

  const allEmpty =
    recent.isSuccess &&
    discovery.isSuccess &&
    forgotten.isSuccess &&
    seedTracks.length === 0 &&
    discoveryItems.length === 0 &&
    forgottenItems.length === 0;

  return (
    <div className="route for-you-page">
      <PageHeader
        title="For you"
        eyebrow={<span className="num">MADE FOR YOU</span>}
      />

      {recent.error ? (
        <ErrorBanner
          message={errorMessage(recent.error instanceof Error ? recent.error.message : null)}
          onRetry={() => void recent.refetch()}
        />
      ) : null}

      {recent.isPending ? <SkeletonRows count={2} /> : null}

      {seedTracks.length > 0 ? (
        <section className={cx('radio-hero', isPlaying && 'is-playing')} aria-labelledby="foryou-radio-title">
          <div className="rh-bg" aria-hidden />
          <div className="rh-scrim" aria-hidden />
          <div className="rh-disc" aria-hidden />
          <div className="rh-txt">
            <span className="eyebrow-sm rh-eyebrow">
              <span className="num">RADIO</span>
            </span>
            <h2 id="foryou-radio-title">Start a station from anything.</h2>
            <div className="rh-seeds chips">
              {seedTracks.slice(0, 4).map((track) => (
                <button
                  key={track.id}
                  type="button"
                  className={cx('chip', selectedSeed?.id === track.id && 'on')}
                  aria-pressed={selectedSeed?.id === track.id}
                  title={track.title}
                  onClick={() => setSeedId(track.id)}
                >
                  <Disc3 className="ic" aria-hidden />
                  <span className="chip-label">{track.title}</span>
                </button>
              ))}
              <button type="button" className="chip" onClick={surprise}>
                <Sparkles className="ic" aria-hidden />
                Surprise me
              </button>
            </div>
            <div className="rh-actions">
              <Button
                variant="primary"
                size="lg"
                icon={<Radio className="ic" aria-hidden />}
                loading={radio.isPending}
                disabled={!selectedSeed}
                onClick={() => radio.mutate()}
              >
                Start radio
              </Button>
            </div>
            {radio.error ? (
              <ErrorBanner
                message={errorMessage(radio.error instanceof Error ? radio.error.message : null)}
                onRetry={() => radio.mutate()}
              />
            ) : null}
          </div>
        </section>
      ) : null}

      {discovery.error ? (
        <ErrorBanner
          message={errorMessage(discovery.error instanceof Error ? discovery.error.message : null)}
          onRetry={() => void discovery.refetch()}
        />
      ) : null}

      {discovery.isPending ? (
        <section className="section">
          <div className="sec-heading">
            <h2>
              <Sparkles className="ic-sm" aria-hidden /> Discovery mix
            </h2>
          </div>
          <SkeletonRows count={6} variant="card" />
        </section>
      ) : null}

      {discoveryItems.length > 0 ? (
        <section className="section">
          <div className="sec-heading">
            <h2>
              <Sparkles className="ic-sm" aria-hidden /> Discovery mix
            </h2>
            <span className="pill">{formatCount(discoveryItems.length)} tracks</span>
          </div>
          <div className="disc-grid">
            {discoveryItems.map((item, index) => (
              <button
                key={item.track.id}
                type="button"
                className="disc-card"
                onClick={() => playDiscoveryAt(index)}
              >
                <span className="sr-only">Play</span>{' '}
                <span className="disc-top">
                  <Artwork
                    title={item.track.title}
                    seed={item.track.albumId}
                    trackId={item.track.id}
                    hasCover={item.track.hasCover}
                    size="fill"
                    className="disc-art"
                  />
                  <span className="disc-text">
                    <b>{item.track.title}</b>
                    <span>
                      {artistLine(item.track)} · {item.track.albumTitle}
                    </span>
                  </span>
                </span>
                <span className="disc-reason-row">
                  <span className={reasonTone(item.reason)}>
                    <ReasonIcon reason={item.reason} />
                    {reasonLabel(item.reason)}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {forgotten.error ? (
        <ErrorBanner
          message={errorMessage(forgotten.error instanceof Error ? forgotten.error.message : null)}
          onRetry={() => void forgotten.refetch()}
        />
      ) : null}

      {forgotten.isPending ? (
        <section className="section">
          <div className="section-head">
            <h2 className="t-title-md">
              <History className="ic" aria-hidden /> Forgotten favourites
            </h2>
          </div>
          <SkeletonRows count={6} />
        </section>
      ) : null}

      {forgottenItems.length > 0 ? (
        <section className="section">
          <div className="section-head">
            <h2 className="t-title-md">
              <History className="ic" aria-hidden /> Forgotten favourites
            </h2>
            <span className="pill">{formatCount(forgottenItems.length)} tracks</span>
          </div>
          <TrackTable
            tracks={forgottenItems.map((item) => item.track)}
            contextLabel="Forgotten favourites"
            label="Forgotten favourites tracks"
            reasons={reasonMap(forgottenItems)}
          />
        </section>
      ) : null}

      {allEmpty ? (
        <EmptyState
          icon={<Disc3 className="icon-xl" aria-hidden />}
          title="Nothing here"
          action={
            <Button variant="secondary" onClick={() => navigate('/tracks')}>
              Browse tracks
            </Button>
          }
        />
      ) : null}
    </div>
  );
}
