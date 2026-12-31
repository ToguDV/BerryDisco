import { useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Disc2,
  Flame,
  History,
  ListMusic,
  MicVocal,
  Play,
  Pause,
  Radio,
  Shuffle,
  Sparkle,
  Sparkles,
  TrendingUp,
  Upload,
} from 'lucide-react';
import type {
  Album,
  Artist,
  ArtistStatsList,
  Genre,
  PlaybackResumeList,
  Playlist,
  RecommendationList,
  ServerStats,
  Track,
  YearInReviewStats,
} from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { accentForSeed, accentToken, greetingLine, monthWindow, relativeDaysLabel } from '../lib/afterglow';
import { canViewStats } from '../lib/capabilities';
import { errorMessage } from '../lib/errors';
import {
  formatBytes,
  formatCount,
  formatDuration,
  plural,
} from '../lib/format';
import { playAlbum, playLibraryShuffled, playPlaylist } from '../lib/playback';
import {
  hasPlaybackResume,
  hasRecommendations,
  reasonLabel,
} from '../lib/recommendations';
import { coverUrl } from '../lib/media';
import { useMediaBaseUrl, useSessionState } from '../lib/session';
import { currentTrack, usePlayer } from '../store/player';
import { useUi } from '../store/ui';
import { useRadio, type RadioSeed } from '../hooks/useRadio';
import { AlbumArtwork, Artwork, ArtistArtwork } from '../components/Artwork';
import { Button, ErrorBanner, SkeletonRows, cx } from '../components/ui';

function formatHoursMinutes(ms: number): string {
  const totalMinutes = Math.max(0, Math.round(ms / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return `${hours}h ${minutes}m`;
}

function HomeRadioButton({
  seed,
  contextLabel,
  icon,
  className,
  label,
}: {
  seed: RadioSeed;
  contextLabel: string;
  icon?: ReactNode;
  className?: string;
  label?: string;
}): ReactNode {
  const showToast = useUi((state) => state.showToast);
  const radio = useRadio(seed, contextLabel, {
    onStarted: () => showToast(`Radio started · ${contextLabel}`),
    onEmpty: () => showToast('No similar tracks to start radio'),
    onError: (message) => showToast(message, { persistent: true }),
  });
  return (
    <button
      type="button"
      className={cx(className ?? 'b b-glass', radio.isPending && 'is-busy')}
      aria-label={label ?? `Start radio from ${contextLabel}`}
      disabled={radio.isPending}
      onClick={(event) => {
        event.stopPropagation();
        radio.mutate();
      }}
    >
      {icon ?? <Radio className="ic-sm" aria-hidden />}
      {label ? <span>{label}</span> : null}
    </button>
  );
}

function AlbumCard({
  album,
  radioEnabled,
}: {
  album: Album;
  radioEnabled: boolean;
}): ReactNode {
  const showToast = useUi((state) => state.showToast);
  const play = async (): Promise<void> => {
    try {
      const played = await playAlbum(album.id, album.title);
      if (!played) showToast('No playable tracks');
    } catch (error) {
      showToast(errorMessage(error instanceof Error ? error.message : null), { persistent: true });
    }
  };
  return (
    <article className="album-card">
      <div className="ac-wrap">
        <Link to={`/albums/${album.id}`} className="ac-cover-link" aria-label={`Open ${album.title}`}>
          <AlbumArtwork album={album} size="fill" />
        </Link>
        {radioEnabled ? (
          <HomeRadioButton
            seed={{ type: 'album', id: album.id }}
            contextLabel={album.title}
            className="ac-radio"
            icon={<Radio className="ic-xs" aria-hidden />}
          />
        ) : null}
        <button type="button" className="ac-play" aria-label={`Play ${album.title}`} onClick={() => void play()}>
          <Play className="ic-fill ic-sm" aria-hidden />
        </button>
      </div>
      <Link to={`/albums/${album.id}`} className="album-card-text">
        <h3>{album.title}</h3>
        <p>
          {album.albumArtistName}
          {album.year ? ` · ${album.year}` : ''}
        </p>
      </Link>
    </article>
  );
}

function MixCard({
  tag,
  title,
  sub,
  reason,
  seed,
  artTrack,
  artAlbum,
  artLabel,
  to,
  play,
  playLabel,
}: {
  tag: string;
  title: string;
  sub: string;
  reason?: string;
  seed: string;
  artTrack?: Track;
  artAlbum?: Album;
  artLabel?: string;
  to: string;
  play: () => Promise<boolean> | boolean;
  playLabel: string;
}): ReactNode {
  const showToast = useUi((state) => state.showToast);
  const handlePlay = async (): Promise<void> => {
    try {
      const played = await play();
      if (!played) showToast('Nothing to play');
    } catch (error) {
      showToast(errorMessage(error instanceof Error ? error.message : null), { persistent: true });
    }
  };
  const accent = accentForSeed(seed);
  return (
    <article className="mix-card" style={{ ['--mix-accent' as string]: accentToken(accent, '500') }}>
      <div className="mix-art">
        <Link to={to} className="mix-art-link">
          <span className="sr-only">Open {title}</span>{' '}
          {artTrack ? (
            <Artwork
              title={artTrack.title}
              seed={artTrack.albumId}
              trackId={artTrack.id}
              hasCover={artTrack.hasCover}
              size="fill"
            />
          ) : artAlbum ? (
            <AlbumArtwork album={artAlbum} size="fill" />
          ) : (
            <Artwork title={artLabel ?? title} seed={seed} size="fill" />
          )}
          <span className="mix-tag">{tag}</span>
        </Link>
        <button type="button" className="mix-play" aria-label={playLabel} onClick={() => void handlePlay()}>
          <Play className="ic-fill ic-sm" aria-hidden />
        </button>
      </div>
      <Link to={to} className="mix-body">
        <h3>{title}</h3>
        <p>{sub}</p>
      </Link>
      {reason ? (
        <div className="mix-foot">
          <span className="reason">
            <Sparkles className="ic" aria-hidden /> {reason}
          </span>
        </div>
      ) : null}
    </article>
  );
}

function GenreTile({ genre, index }: { genre: Genre; index: number }): ReactNode {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className={`genre-tile gt-${index % 6}`}
      onClick={() => navigate(`/genres/${genre.id}`)}
    >
      <span className="sr-only">Open</span>{' '}
      <b>{genre.name}</b>
      <span>{plural(genre.trackCount, 'track')}</span>
      <ArrowRight className="ic" aria-hidden />
    </button>
  );
}

export function HomePage(): ReactNode {
  const navigate = useNavigate();
  const session = useSessionState();
  const mediaBaseUrl = useMediaBaseUrl();
  const info = session?.serverInfo;
  const showToast = useUi((state) => state.showToast);
  const openUpload = useUi((state) => state.openUpload);
  const playQueue = usePlayer((state) => state.playQueue);
  const playerTrack = usePlayer(currentTrack);
  const isPlaying = usePlayer((state) => state.isPlaying);
  const currentMs = usePlayer((state) => state.currentMs);
  const durationMs = usePlayer((state) => state.durationMs);
  const toggle = usePlayer((state) => state.toggle);
  const radioCapable = hasRecommendations(info);
  const statsCapable = canViewStats(info);
  const resumeCapable = hasPlaybackResume(info);

  const stats = useQuery({
    queryKey: ['server-stats'],
    queryFn: () => get<ServerStats>('/server/stats'),
    staleTime: 60_000,
  });

  const recentAlbums = useQuery({
    queryKey: ['home', 'recent-albums'],
    queryFn: () => get<Page<Album>>(`/albums${queryString({ limit: 8, sort: '-addedAt' })}`),
    staleTime: 60_000,
  });

  const recentTracks = useQuery({
    queryKey: ['home', 'recent-tracks'],
    queryFn: () => get<Page<Track>>(`/tracks${queryString({ limit: 4, sort: '-addedAt' })}`),
    staleTime: 60_000,
  });

  const genres = useQuery({
    queryKey: ['genres', 'all'],
    queryFn: () => get<Page<Genre>>(`/genres${queryString({ limit: 200, sort: 'title' })}`),
    staleTime: 5 * 60_000,
  });

  const playlists = useQuery({
    queryKey: ['home', 'playlists'],
    queryFn: () => get<Page<Playlist>>(`/playlists${queryString({ limit: 50, sort: '-addedAt' })}`),
    staleTime: 60_000,
  });

  const discovery = useQuery({
    queryKey: ['rec-discovery'],
    queryFn: () => get<RecommendationList>(`/recommendations/discovery${queryString({ limit: 50 })}`),
    enabled: radioCapable,
    staleTime: 60_000,
  });

  const forgotten = useQuery({
    queryKey: ['rec-forgotten'],
    queryFn: () => get<RecommendationList>(`/recommendations/forgotten${queryString({ limit: 50 })}`),
    enabled: radioCapable,
    staleTime: 60_000,
  });

  const year = useQuery({
    queryKey: ['stats', 'year-in-review'],
    queryFn: () => get<YearInReviewStats>('/server/stats/year-in-review'),
    enabled: statsCapable,
    staleTime: 60_000,
  });

  const month = useMemo(() => monthWindow(), []);
  const topArtists = useQuery({
    queryKey: ['home', 'top-artists', month.from.slice(0, 10)],
    queryFn: () =>
      get<ArtistStatsList>(
        `/server/stats/artists${queryString({
          from: month.from,
          to: month.to,
          sort: 'playCount',
          limit: 4,
        })}`,
      ),
    enabled: statsCapable,
    staleTime: 60_000,
  });

  const fallbackArtists = useQuery({
    queryKey: ['home', 'artists'],
    queryFn: () => get<Page<Artist>>(`/artists${queryString({ limit: 6, sort: 'title' })}`),
    enabled: !statsCapable || (topArtists.isSuccess && topArtists.data.items.length === 0),
    staleTime: 60_000,
  });

  const playback = useQuery({
    queryKey: ['home', 'playback'],
    queryFn: () => get<PlaybackResumeList>(`/server/playback${queryString({ limit: 20 })}`),
    enabled: resumeCapable && !playerTrack,
    staleTime: 30_000,
  });

  const latestResume = playback.data?.items.find((item) => !item.completed) ?? playback.data?.items[0];
  const resumeTrackQuery = useQuery({
    queryKey: ['track', latestResume?.trackId],
    queryFn: () => get<Track>(`/tracks/${latestResume?.trackId}`),
    enabled: Boolean(latestResume?.trackId) && !playerTrack,
    staleTime: 60_000,
  });
  const resumeTrack = resumeTrackQuery.data ?? null;
  const latestTrack = recentTracks.data?.items[0] ?? null;

  const recentAlbumItems = recentAlbums.data?.items ?? [];
  const discoveryItems = discovery.data?.items ?? [];
  const forgottenItems = forgotten.data?.items ?? [];
  const smartPlaylists = (playlists.data?.items ?? []).filter((playlist) => playlist.isSmart);

  const heroTrack = playerTrack ?? resumeTrack ?? latestTrack;
  const heroIsPlayer = Boolean(playerTrack);
  const heroIsResume = !playerTrack && Boolean(resumeTrack);
  const heroLabel = heroIsPlayer || heroIsResume ? 'Continue listening' : 'Fresh in your library';
  const heroPositionMs = heroIsPlayer ? currentMs : heroIsResume ? (latestResume?.positionMs ?? 0) : 0;
  const heroDurationMs =
    (heroIsPlayer ? durationMs : 0) || heroTrack?.durationMs || 0;
  const heroRatio = heroDurationMs > 0 ? Math.max(0, Math.min(1, heroPositionMs / heroDurationMs)) : 0;

  const heroPlay = (): void => {
    if (!heroTrack) return;
    if (heroIsPlayer) {
      toggle();
      return;
    }
    if (heroIsResume) {
      const startMs =
        latestResume && latestResume.positionMs < heroTrack.durationMs * 0.95
          ? latestResume.positionMs
          : 0;
      playQueue([heroTrack], 0, 'Continue listening', { startMs });
      return;
    }
    playQueue([heroTrack], 0, 'Home');
  };

  const playDiscovery = (): boolean => {
    if (discoveryItems.length === 0) return false;
    playQueue(
      discoveryItems.map((item) => item.track),
      0,
      'Daily Discovery',
      { reasons: new Map(discoveryItems.map((item) => [item.track.id, item.reason])) },
    );
    return true;
  };

  const playForgotten = (): boolean => {
    if (forgottenItems.length === 0) return false;
    playQueue(
      forgottenItems.map((item) => item.track),
      0,
      'Rediscover',
      { reasons: new Map(forgottenItems.map((item) => [item.track.id, item.reason])) },
    );
    return true;
  };

  const playForgottenAt = (index: number): void => {
    if (forgottenItems.length === 0) return;
    playQueue(
      forgottenItems.map((item) => item.track),
      index,
      'Rediscover',
      { reasons: new Map(forgottenItems.map((item) => [item.track.id, item.reason])) },
    );
  };

  const shuffleLibrary = async (): Promise<void> => {
    try {
      const played = await playLibraryShuffled();
      if (!played) showToast('Library is empty');
    } catch (error) {
      showToast(errorMessage(error instanceof Error ? error.message : null), { persistent: true });
    }
  };

  const playLatest = async (): Promise<void> => {
    if (!latestTrack) return;
    try {
      const played = await playAlbum(latestTrack.albumId, latestTrack.albumTitle);
      if (!played) showToast('No playable tracks');
    } catch (error) {
      showToast(errorMessage(error instanceof Error ? error.message : null), { persistent: true });
    }
  };

  const displayName = (() => {
    const raw = session?.user?.displayName || session?.user?.email?.split('@')[0] || 'listener';
    return raw.slice(0, 1).toUpperCase() + raw.slice(1);
  })();

  const emptyLibrary =
    stats.isSuccess &&
    stats.data.trackCount === 0 &&
    !heroTrack &&
    recentAlbumItems.length === 0;

  const topMonthly = topArtists.data?.items ?? [];
  const topGenres = [...(genres.data?.items ?? [])]
    .sort((left, right) => right.trackCount - left.trackCount)
    .slice(0, 4);

  const overview = stats.data;
  const error = stats.error ?? recentAlbums.error ?? recentTracks.error;

  return (
    <div className="home-page">
      <div className="home-head">
        <div>
          <span className="eyebrow-sm">
            <span className="num">HOME</span> {greetingLine()}
          </span>
          <h1 tabIndex={-1}>
            Welcome back,
            <br />
            <span className="grad-text">{displayName}.</span>
          </h1>
          {overview ? (
            <p className="lede">
              {plural(overview.trackCount, 'track')} · {plural(overview.albumCount, 'album')} ·{' '}
              {plural(overview.artistCount, 'artist')}, all yours.
            </p>
          ) : null}
        </div>
        {!emptyLibrary ? (
          <div className="home-head-actions">
            <button
              type="button"
              className="b b-glass"
              disabled={!overview || overview.trackCount === 0}
              onClick={() => void shuffleLibrary()}
            >
              <Shuffle className="ic-sm" aria-hidden /> Shuffle library
            </button>
            <button
              type="button"
              className="b b-primary"
              disabled={!latestTrack && !heroTrack}
              onClick={() => void playLatest()}
            >
              <Play className="ic-fill ic-sm" aria-hidden /> Play something
            </button>
          </div>
        ) : null}
      </div>

      {error ? (
        <ErrorBanner
          message={errorMessage(error instanceof Error ? error.message : null)}
          onRetry={() => {
            void stats.refetch();
            void recentAlbums.refetch();
            void recentTracks.refetch();
          }}
        />
      ) : null}

      {stats.isPending ? <SkeletonRows count={4} /> : null}

      {emptyLibrary ? (
        <div className="empty home-empty" role="status">
          <span className="e-ico" aria-hidden>
            <ListMusic className="ic-xl" />
          </span>
          <h3>Library empty</h3>
          <Button variant="primary" icon={<Upload className="ic" aria-hidden />} onClick={openUpload}>
            Upload
          </Button>
        </div>
      ) : null}

      {!emptyLibrary && !stats.isPending ? (
        <>
          <div className="bento">
            {heroTrack ? (
              <article className={cx('hero-continue', !isPlaying && 'is-paused')}>
                {heroTrack.hasCover ? (
                  <div
                    className="hc-bg"
                    style={{
                      backgroundImage: `url("${coverUrl(mediaBaseUrl, heroTrack.id) ?? ''}")`,
                    }}
                    aria-hidden
                  />
                ) : (
                  <div className={`hc-bg artwork-${((heroTrack.albumId.charCodeAt(0) || 1) % 6) + 1}`} aria-hidden />
                )}
                <div className="hc-scrim" aria-hidden />
                <div className="hc-copy">
                  <span className="hc-live">
                    <span className="bars" aria-hidden>
                      <i />
                      <i />
                      <i />
                      <i />
                    </span>{' '}
                    {heroLabel}
                  </span>
                  <h2>{heroTrack.albumTitle || heroTrack.title}</h2>
                  <p className="hc-sub">
                    {heroTrack.artists.map((artist) => artist.name).join(', ') || heroTrack.albumArtistName}
                    {heroTrack.trackNo ? ` · Track ${String(heroTrack.trackNo).padStart(2, '0')}` : ''} —{' '}
                    <b>{heroTrack.title}</b>
                  </p>
                  <div className="hc-progress">
                    <div className="hc-bar">
                      <i style={{ width: `${Math.round(heroRatio * 100)}%` }} />
                    </div>
                    <div className="hc-times">
                      <span>{formatDuration(heroPositionMs)}</span>
                      <span>{formatDuration(heroDurationMs)}</span>
                    </div>
                  </div>
                  <div className="hc-actions">
                    <button
                      type="button"
                      className="b b-primary b-lg"
                      onClick={heroPlay}
                      aria-label={heroIsPlayer && isPlaying ? 'Pause' : 'Play'}
                    >
                      {heroIsPlayer && isPlaying ? (
                        <Pause className="ic-fill ic-sm" aria-hidden />
                      ) : (
                        <Play className="ic-fill ic-sm" aria-hidden />
                      )}
                      <span>{heroIsPlayer && isPlaying ? 'Pause' : 'Play'}</span>
                    </button>
                    {heroIsPlayer ? (
                      <Link to={`/albums/${heroTrack.albumId}`} className="b b-glass">
                        <Disc2 className="ic-sm" aria-hidden /> Album
                      </Link>
                    ) : (
                      <button type="button" className="b b-glass" onClick={() => navigate('/tracks')}>
                        <Disc2 className="ic-sm" aria-hidden /> All tracks
                      </button>
                    )}
                    {radioCapable ? (
                      <HomeRadioButton
                        seed={{ type: 'track', id: heroTrack.id }}
                        contextLabel={heroTrack.title}
                        className="b b-glass"
                        icon={<Radio className="ic-sm" aria-hidden />}
                        label="Radio"
                      />
                    ) : null}
                  </div>
                </div>
                <div className="hc-art" aria-hidden>
                  <div className="hc-vinyl" />
                  <div className="hc-lp">
                    <AlbumArtwork album={{ id: heroTrack.albumId, title: heroTrack.albumTitle, hasCover: heroTrack.hasCover }} size="fill" />
                  </div>
                </div>
              </article>
            ) : null}

            <div className="side-stack">
              {recentAlbumItems[0] ? (
                <article className="mini-panel aotw">
                  <Link to={`/albums/${recentAlbumItems[0].id}`} aria-label={`Open ${recentAlbumItems[0].title}`}>
                    <AlbumArtwork album={recentAlbumItems[0]} size="fill" />
                  </Link>
                  <div className="aotw-txt">
                    <div className="k">
                      <Flame className="ic-xs" aria-hidden /> Latest album
                    </div>
                    <Link to={`/albums/${recentAlbumItems[0].id}`}>
                      <div className="t">{recentAlbumItems[0].title}</div>
                      <div className="s">
                        {recentAlbumItems[0].albumArtistName}
                        {recentAlbumItems[0].year ? ` · ${recentAlbumItems[0].year}` : ''}
                      </div>
                    </Link>
                  </div>
                  <button
                    type="button"
                    className="play-fab"
                    aria-label={`Play ${recentAlbumItems[0].title}`}
                    onClick={() => {
                      void playAlbum(recentAlbumItems[0]!.id, recentAlbumItems[0]!.title).then((played) => {
                        if (!played) showToast('No playable tracks');
                      });
                    }}
                  >
                    <Play className="ic-fill ic-sm" aria-hidden />
                  </button>
                </article>
              ) : null}

              {statsCapable && year.data && year.data.playCount > 0 ? (
                <article className="mini-panel year-panel">
                  <div className="yp-top">
                    <div>
                      <div className="yp-label">Year in sound</div>
                      <div className="yp-num">
                        {formatHoursMinutes(year.data.totalMsPlayed)}
                      </div>
                    </div>
                    <span className="pill pill-gold">
                      <TrendingUp className="ic-xs" aria-hidden /> {year.data.year}
                    </span>
                  </div>
                  <div className="yp-spark" aria-hidden>
                    {year.data.byMonth.map((monthItem) => {
                      const max = Math.max(...year.data.byMonth.map((entry) => entry.playCount), 1);
                      return (
                        <i
                          key={monthItem.month}
                          style={{ height: `${Math.max(4, Math.round((monthItem.playCount / max) * 100))}%` }}
                        />
                      );
                    })}
                  </div>
                  <div className="yp-meta">
                    <div>
                      Plays
                      <b>{formatCount(year.data.playCount)}</b>
                    </div>
                    <div>
                      Unique tracks
                      <b>{formatCount(year.data.uniqueTrackCount)}</b>
                    </div>
                    <div>
                      Artists
                      <b>{formatCount(year.data.uniqueArtistCount)}</b>
                    </div>
                  </div>
                  <button type="button" className="yp-link" onClick={() => navigate('/stats')}>
                    View stats <ArrowRight className="ic-xs" aria-hidden />
                  </button>
                </article>
              ) : overview ? (
                <article className="mini-panel year-panel">
                  <div className="yp-top">
                    <div>
                      <div className="yp-label">Library pulse</div>
                      <div className="yp-num">{formatCount(overview.trackCount)}</div>
                    </div>
                    <span className="pill pill-gold">
                      <Sparkle className="ic-xs" aria-hidden /> On disk
                    </span>
                  </div>
                  <div className="yp-meta">
                    <div>
                      Albums
                      <b>{formatCount(overview.albumCount)}</b>
                    </div>
                    <div>
                      Artists
                      <b>{formatCount(overview.artistCount)}</b>
                    </div>
                    <div>
                      Size
                      <b>{formatBytes(overview.totalFileSizeBytes)}</b>
                    </div>
                  </div>
                </article>
              ) : null}
            </div>
          </div>

          {discoveryItems.length > 0 ||
          forgottenItems.length > 0 ||
          smartPlaylists.length > 0 ||
          recentAlbumItems.length > 0 ? (
            <section className="sec">
              <div className="sec-heading">
                <h2>
                  <Sparkles className="ic-sm" aria-hidden /> Made for you
                </h2>
                <Link to="/for-you" className="more">
                  See all <ArrowRight className="ic-xs" aria-hidden />
                </Link>
              </div>
              <div className="rail">
                {discoveryItems.length > 0 ? (
                  <MixCard
                    tag="MIX"
                    title="Daily Discovery"
                    sub={`${discoveryItems.length} tracks · near your taste`}
                    reason={reasonLabel(discoveryItems[0]?.reason ?? 'similar_to')}
                    seed="daily-discovery"
                    artTrack={discoveryItems[0]?.track}
                    to="/for-you"
                    play={playDiscovery}
                    playLabel="Play Daily Discovery"
                  />
                ) : null}
                {forgottenItems.length > 0 ? (
                  <MixCard
                    tag="SMART"
                    title="Forgotten tracks"
                    sub={`${forgottenItems.length} tracks not played in 30+ days`}
                    reason={reasonLabel(forgottenItems[0]?.reason ?? 'rediscover')}
                    seed="forgotten"
                    artTrack={forgottenItems[0]?.track}
                    to="/for-you"
                    play={playForgotten}
                    playLabel="Play Forgotten tracks"
                  />
                ) : null}
                {smartPlaylists.slice(0, 2).map((playlist) => (
                  <MixCard
                    key={playlist.id}
                    tag="SMART"
                    title={playlist.name}
                    sub={`${plural(playlist.itemCount, 'track')} · evaluated on read`}
                    reason="smart playlist"
                    seed={playlist.id}
                    to={`/playlists/${playlist.id}`}
                    play={() => playPlaylist(playlist.id, playlist.name)}
                    playLabel={`Play ${playlist.name}`}
                  />
                ))}
                {discoveryItems.length === 0 &&
                forgottenItems.length === 0 &&
                smartPlaylists.length === 0
                  ? recentAlbumItems.slice(0, 4).map((album) => (
                      <MixCard
                        key={album.id}
                        tag="ALBUM"
                        title={album.title}
                        sub={`${album.albumArtistName}${album.year ? ` · ${album.year}` : ''}`}
                        seed={album.id}
                        artAlbum={album}
                        to={`/albums/${album.id}`}
                        play={() => playAlbum(album.id, album.title)}
                        playLabel={`Play ${album.title}`}
                      />
                    ))
                  : null}
              </div>
            </section>
          ) : null}

          <div className="home-split">
            {recentAlbumItems.length > 0 ? (
              <section>
                <div className="sec-heading">
                  <h2>
                    <Sparkle className="ic-sm" aria-hidden /> Fresh in your library
                  </h2>
                  <Link to="/albums" className="more">
                    All albums <ArrowRight className="ic-xs" aria-hidden />
                  </Link>
                </div>
                <div className="shelf4">
                  {recentAlbumItems.slice(0, 4).map((album) => (
                    <AlbumCard key={album.id} album={album} radioEnabled={radioCapable} />
                  ))}
                </div>
              </section>
            ) : null}

            {topGenres.length > 0 ? (
              <section>
                <div className="sec-heading">
                  <h2>
                    <Sparkles className="ic-sm" aria-hidden /> Dig into a genre
                  </h2>
                  <Link to="/genres" className="more">
                    All genres <ArrowRight className="ic-xs" aria-hidden />
                  </Link>
                </div>
                <div className="genre-mosaic">
                  {topGenres.map((genre, index) => (
                    <GenreTile key={genre.id} genre={genre} index={index} />
                  ))}
                </div>
              </section>
            ) : null}
          </div>

          {forgottenItems.length > 0 ? (
            <section className="sec">
              <div className="sec-heading">
                <h2>
                  <History className="ic-sm" aria-hidden /> Rediscover
                </h2>
                <Link to="/for-you" className="more">
                  Forgotten tracks <ArrowRight className="ic-xs" aria-hidden />
                </Link>
              </div>
              <div className="reason-rail">
                {forgottenItems.slice(0, 4).map((item, index) => (
                  <div className="redis-card" key={item.track.id}>
                    <button
                      type="button"
                      className="redis-main"
                      onClick={() => playForgottenAt(index)}
                    >
                      <span className="sr-only">Play</span>{' '}
                      <Artwork
                        title={item.track.title}
                        seed={item.track.albumId}
                        trackId={item.track.id}
                        hasCover={item.track.hasCover}
                        size="thumb"
                        className="redis-cover"
                      />
                      <span className="rc-t">
                        <b>{item.track.title}</b>
                        <span>
                          {item.track.artists.map((artist) => artist.name).join(', ') ||
                            item.track.albumArtistName}
                        </span>
                        <span className={`reason ${item.reason === 'rediscover' ? 'berry' : 'gold'}`}>
                          <History className="ic" aria-hidden /> {reasonLabel(item.reason)} ·{' '}
                          {relativeDaysLabel(item.track.lastPlayedAt)}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn sm"
                      aria-label={`Play ${item.track.title}`}
                      onClick={() => playForgottenAt(index)}
                    >
                      <Play className="ic-fill ic-xs" aria-hidden />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {(topMonthly.length > 0 || (fallbackArtists.data?.items.length ?? 0) > 0) && (
            <section className="sec">
              <div className="sec-heading">
                <h2>
                  <MicVocal className="ic-sm" aria-hidden />{' '}
                  {topMonthly.length > 0 ? 'Top artists this month' : 'Artists in your library'}
                </h2>
                <Link to="/artists" className="more">
                  All artists <ArrowRight className="ic-xs" aria-hidden />
                </Link>
              </div>
              <div className="artists-mini-grid">
                {topMonthly.length > 0
                  ? topMonthly.slice(0, 4).map((artist) => (
                      <button
                        key={artist.artistId}
                        type="button"
                        className="artist-row"
                        onClick={() => navigate(`/artists/${artist.artistId}`)}
                      >
                        <ArtistArtwork
                          name={artist.name}
                          seed={artist.artistId}
                          artistId={artist.artistId}
                          hasImage={artist.hasImage}
                          size="sm"
                        />
                        <span className="ar-t">
                          <b>{artist.name}</b>
                          <span>{plural(artist.playCount, 'play')}</span>
                        </span>
                        <span className="ar-plays">
                          <b>{formatHoursMinutes(artist.totalMsPlayed)}</b>
                          listened
                        </span>
                      </button>
                    ))
                  : (fallbackArtists.data?.items ?? []).slice(0, 4).map((artist) => (
                      <button
                        key={artist.id}
                        type="button"
                        className="artist-row"
                        onClick={() => navigate(`/artists/${artist.id}`)}
                      >
                        <ArtistArtwork
                          name={artist.name}
                          seed={artist.id}
                          artistId={artist.id}
                          hasImage={artist.hasImage}
                          size="sm"
                        />
                        <span className="ar-t">
                          <b>{artist.name}</b>
                          <span>{plural(artist.albumCount, 'album')}</span>
                        </span>
                        <span className="ar-plays">
                          <b>{formatCount(artist.trackCount)}</b>
                          tracks
                        </span>
                      </button>
                    ))}
              </div>
            </section>
          )}
        </>
      ) : null}
    </div>
  );
}
