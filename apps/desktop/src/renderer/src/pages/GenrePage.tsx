import { useState, type CSSProperties, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, ListPlus, Play, Shuffle, Tags } from 'lucide-react';
import type { Genre, Track } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { plural } from '../lib/format';
import { fetchGenreTracks, playGenre } from '../lib/playback';
import { accentForSeed, accentToken, useAmbientPalette, usePageCrumb } from '../lib/afterglow';
import { artworkIndex, coverUrl } from '../lib/media';
import { useMediaBaseUrl } from '../lib/session';
import { usePlayer } from '../store/player';
import { useUi } from '../store/ui';
import { useTrackFeed, flattenTracks } from '../hooks/useTracks';
import { TrackTable } from '../components/TrackTable';
import { Button, EmptyState, ErrorBanner, SkeletonRows, cx } from '../components/ui';

export function GenrePage(): ReactNode {
  const { genreId = '' } = useParams();
  const navigate = useNavigate();
  const addToQueue = usePlayer((state) => state.addToQueue);
  const playQueue = usePlayer((state) => state.playQueue);
  const showToast = useUi((state) => state.showToast);
  const mediaBaseUrl = useMediaBaseUrl();
  const [busyAction, setBusyAction] = useState<'play' | 'shuffle' | 'queue' | null>(null);

  const genres = useQuery({
    queryKey: ['genres', 'lookup'],
    queryFn: () => get<Page<Genre>>(`/genres${queryString({ limit: 200, sort: 'title' })}`),
    staleTime: 5 * 60_000,
  });
  const genre = genres.data?.items.find((item) => item.id === genreId);
  const tracks = useTrackFeed({ genreId, limit: 100 }, Boolean(genreId));
  const items = flattenTracks(tracks.data);
  const lead = items[0];
  const coverSrc = mediaBaseUrl && lead?.hasCover ? coverUrl(mediaBaseUrl, lead.id) : null;
  const ambient = useAmbientPalette(coverSrc);
  usePageCrumb(genre?.name);

  if (genres.isPending) return <SkeletonRows count={8} />;
  if (genres.error || !genre) {
    return (
      <div className="route">
        <ErrorBanner message={errorMessage(genres.error instanceof Error ? genres.error.message : 'not_found')} />
        <Button variant="secondary" icon={<ChevronLeft className="icon" aria-hidden />} onClick={() => navigate(-1)}>
          Back
        </Button>
      </div>
    );
  }

  const value: Genre = genre;
  const albumCount = new Set(items.map((track) => track.albumId)).size;
  const accent = accentForSeed(value.id);
  const heroStyle = (
    ambient
      ? { ['--ambient-a' as string]: ambient.a, ['--ambient-b' as string]: ambient.b }
      : {
          ['--ambient-a' as string]: accentToken(accent, '500'),
          ['--ambient-b' as string]: accentToken(accent, '400'),
        }
  ) as CSSProperties;

  const runGenre = async (shuffle: boolean): Promise<void> => {
    setBusyAction(shuffle ? 'shuffle' : 'play');
    try {
      const played = await playGenre(value.id, value.name, shuffle);
      if (!played) showToast('No playable tracks');
    } catch (error) {
      showToast(errorMessage(error instanceof Error ? error.message : null), { persistent: true });
    } finally {
      setBusyAction(null);
    }
  };

  const addAllToQueue = async (): Promise<void> => {
    setBusyAction('queue');
    try {
      const all = await fetchGenreTracks(value.id);
      for (const track of all) addToQueue(track);
    } catch (error) {
      showToast(errorMessage(error instanceof Error ? error.message : null), { persistent: true });
    } finally {
      setBusyAction(null);
    }
  };

  const playGenreRow = (track: Track): void => {
    void (async () => {
      try {
        const all = await fetchGenreTracks(value.id);
        const index = all.findIndex((entry) => entry.id === track.id);
        if (index < 0) return;
        playQueue(all, index, value.name);
      } catch (error) {
        showToast(errorMessage(error instanceof Error ? error.message : null), { persistent: true });
      }
    })();
  };

  return (
    <div className="route">
      <div className="detail-hero genre-hero" style={heroStyle}>
        <div
          className={cx('dh-bg', !coverSrc && `artwork-${artworkIndex(value.id)}`)}
          style={coverSrc ? { backgroundImage: `url("${coverSrc}")` } : undefined}
          aria-hidden
        />
        <div className="dh-scrim" aria-hidden />
        <div className="dh-txt">
          <span className="eyebrow-sm">
            <span className="num">GENRE</span>
            {value.slug ? ` · ${value.slug}` : ''}
          </span>
          <h1 tabIndex={-1}>{value.name}</h1>
          <div className="dh-meta">
            <span className="t-numeric-md">{plural(value.trackCount, 'track')}</span>
            {albumCount > 0 ? (
              <>
                <span className="dot" aria-hidden />
                <span className="t-numeric-md">{plural(albumCount, 'album')}</span>
              </>
            ) : null}
          </div>
          <div className="dh-actions">
            <Button
              variant="primary"
              size="lg"
              icon={<Play className="ic-fill ic-sm" aria-hidden />}
              disabled={value.trackCount === 0 || busyAction !== null}
              loading={busyAction === 'play'}
              onClick={() => void runGenre(false)}
            >
              Play genre
            </Button>
            <Button
              variant="secondary"
              icon={<Shuffle className="ic-sm" aria-hidden />}
              disabled={value.trackCount === 0 || busyAction !== null}
              loading={busyAction === 'shuffle'}
              onClick={() => void runGenre(true)}
            >
              Shuffle
            </Button>
            <Button
              variant="secondary"
              icon={<ListPlus className="ic-sm" aria-hidden />}
              disabled={value.trackCount === 0 || busyAction !== null}
              loading={busyAction === 'queue'}
              onClick={() => void addAllToQueue()}
            >
              Add to queue
            </Button>
          </div>
        </div>
      </div>

      {tracks.error ? (
        <ErrorBanner
          message={errorMessage(tracks.error instanceof Error ? tracks.error.message : null)}
          onRetry={() => void tracks.refetch()}
        />
      ) : null}
      <section className="sec">
        <div className="sec-heading">
          <h2>Tracks</h2>
          <span className="pill">{plural(items.length, 'track')}</span>
        </div>
        {tracks.isPending ? <SkeletonRows count={10} /> : null}
        {items.length > 0 ? (
          <TrackTable
            tracks={items}
            contextLabel={value.name}
            label={`${value.name} tracks`}
            onPlayTrack={playGenreRow}
          />
        ) : null}
        {tracks.isSuccess && items.length === 0 ? (
          <EmptyState icon={<Tags className="icon-xl" aria-hidden />} title="No tracks" />
        ) : null}
      </section>
      {tracks.hasNextPage ? (
        <div className="load-more">
          <Button loading={tracks.isFetchingNextPage} onClick={() => void tracks.fetchNextPage()}>
            Load more
          </Button>
        </div>
      ) : null}
    </div>
  );
}
