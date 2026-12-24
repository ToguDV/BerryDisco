import type { CSSProperties, ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, ChevronLeft, ListPlus, Play, Radio, Shuffle } from 'lucide-react';
import type { Album } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import {
  formatBytes,
  formatDuration,
  formatSampleRate,
  plural,
} from '../lib/format';
import { fetchAlbumTracks } from '../lib/playback';
import { hasRecommendations } from '../lib/recommendations';
import { canEnrichMetadata } from '../lib/capabilities';
import { useSessionState, useMediaBaseUrl } from '../lib/session';
import { accentForSeed, accentToken, useAmbientPalette, usePageCrumb } from '../lib/afterglow';
import { albumCoverUrl, artworkIndex, coverUrl } from '../lib/media';
import { usePlayer } from '../store/player';
import { useUi } from '../store/ui';
import { useRadio } from '../hooks/useRadio';
import { useEnrichmentPoll } from '../hooks/useEnrichmentPoll';
import { Artwork } from '../components/Artwork';
import { EnrichmentPanel } from '../components/EnrichmentPanel';
import { TrackTable } from '../components/TrackTable';
import { Button, ErrorBanner, SkeletonRows, cx } from '../components/ui';
import { AlbumCard } from './AlbumsPage';

export function AlbumPage(): ReactNode {
  const { albumId = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const playQueue = usePlayer((state) => state.playQueue);
  const addToQueue = usePlayer((state) => state.addToQueue);
  const showToast = useUi((state) => state.showToast);
  const session = useSessionState();
  const mediaBaseUrl = useMediaBaseUrl();
  const showRadio = hasRecommendations(session?.serverInfo ?? undefined);
  const showEnrichment = canEnrichMetadata(session?.serverInfo);
  const enrichmentPoll = useEnrichmentPoll(showEnrichment, albumId);

  const album = useQuery({
    queryKey: ['album', albumId],
    queryFn: () => get<Album>(`/albums/${albumId}`),
    enabled: Boolean(albumId),
    retry: false,
    refetchInterval: (query) => enrichmentPoll(query.state.data?.enrichment != null),
  });

  const tracksQuery = useQuery({
    queryKey: ['album-tracks', albumId],
    queryFn: () => fetchAlbumTracks(albumId),
    enabled: Boolean(albumId),
  });

  const artistId = album.data?.albumArtistId;
  const moreAlbums = useQuery({
    queryKey: ['albums', 'artist', artistId],
    queryFn: () =>
      get<Page<Album>>(`/albums${queryString({ artistId, limit: 5, sort: 'title' })}`),
    enabled: Boolean(artistId),
    retry: false,
    staleTime: 60_000,
  });

  const tracks = tracksQuery.data ?? [];
  const lead = tracks[0];
  // Embedded cover art lives behind `/tracks/{id}/cover`; the album-cover route is
  // enrichment-only (ADR-0029), so only use it when the album has no embedded cover.
  const bgSrc = mediaBaseUrl
    ? lead?.hasCover
      ? coverUrl(mediaBaseUrl, lead.id)
      : album.data?.enrichment?.cover
        ? albumCoverUrl(mediaBaseUrl, albumId)
        : null
    : null;
  const ambient = useAmbientPalette(bgSrc);

  const radio = useRadio({ type: 'album', id: albumId }, album.data?.title ?? 'Radio', {
    onEmpty: () => showToast('No similar tracks to start radio'),
  });
  usePageCrumb(album.data?.title);

  if (album.isPending || tracksQuery.isPending) return <SkeletonRows count={10} />;

  if (album.error || !album.data) {
    return (
      <div className="route">
        <ErrorBanner message={errorMessage(album.error instanceof Error ? album.error.message : 'not_found')} />
        <Button variant="secondary" icon={<ChevronLeft className="icon" aria-hidden />} onClick={() => navigate(-1)}>
          Back
        </Button>
      </div>
    );
  }

  const value = album.data;
  const totalSize = tracks.reduce((sum, track) => sum + track.fileSizeBytes, 0);
  const formats = [
    ...new Set(tracks.map((track) => `${track.codec.toUpperCase()} ${formatSampleRate(track.sampleRateHz)}`)),
  ];
  const genre = tracks.find((track) => track.genreName)?.genreName ?? null;
  const accent = accentForSeed(value.id);
  const heroStyle = (
    ambient
      ? { ['--ambient-a' as string]: ambient.a, ['--ambient-b' as string]: ambient.b }
      : {
          ['--ambient-a' as string]: accentToken(accent, '500'),
          ['--ambient-b' as string]: accentToken(accent, '400'),
        }
  ) as CSSProperties;
  const otherAlbums = (moreAlbums.data?.items ?? []).filter((entry) => entry.id !== value.id);

  const handlePlay = (): void => {
    if (tracks.length === 0) return;
    playQueue(tracks, 0, value.title);
  };

  const handleShuffle = (): void => {
    if (tracks.length === 0) return;
    playQueue(tracks, 0, value.title, { shuffleStart: true });
  };

  const addAllToQueue = (): void => {
    for (const track of tracks) addToQueue(track);
  };

  return (
    <div className="route">
      <div className="detail-hero album-hero" style={heroStyle}>
        <div
          className={cx('dh-bg', !bgSrc && `artwork-${artworkIndex(value.id)}`)}
          style={bgSrc ? { backgroundImage: `url("${bgSrc}")` } : undefined}
          aria-hidden
        />
        <div className="dh-scrim" aria-hidden />
        {lead?.hasCover ? (
          <Artwork
            title={value.title}
            seed={value.id}
            trackId={lead.id}
            hasCover
            size="detail"
            className="dh-cover"
          />
        ) : (
          <Artwork
            title={value.title}
            seed={value.id}
            albumCoverId={value.id}
            hasAlbumCover={Boolean(!value.hasCover && value.enrichment?.cover)}
            size="detail"
            className="dh-cover"
          />
        )}
        <div className="dh-txt">
          <span className="eyebrow-sm">
            <span className="num">ALBUM</span>
            {value.year ? ` · ${value.year}` : ''}
          </span>
          <h1 tabIndex={-1}>{value.title}</h1>
          <div className="dh-artist">
            <Link to={`/artists/${value.albumArtistId}`} className="dh-artist-link">
              {value.albumArtistName}
            </Link>
            {genre ? (
              <>
                <span className="dot" aria-hidden />
                <span>{genre}</span>
              </>
            ) : null}
          </div>
          <div className="dh-meta">
            <span className="t-numeric-md">{plural(value.trackCount, 'track')}</span>
            <span className="dot" aria-hidden />
            <span className="t-numeric-md">{formatDuration(value.durationMs)}</span>
            <span className="dot" aria-hidden />
            <span className="t-numeric-md">{formatBytes(totalSize)}</span>
            {formats.length > 0 ? (
              <>
                <span className="dot" aria-hidden />
                <span className="t-numeric-md">{formats.join(' / ')}</span>
              </>
            ) : null}
          </div>
          <div className="dh-actions">
            <Button
              variant="primary"
              size="lg"
              icon={<Play className="ic-fill ic-sm" aria-hidden />}
              disabled={tracks.length === 0}
              onClick={handlePlay}
            >
              Play
            </Button>
            <Button
              variant="secondary"
              icon={<Shuffle className="ic-sm" aria-hidden />}
              disabled={tracks.length === 0}
              onClick={handleShuffle}
            >
              Shuffle
            </Button>
            {showRadio ? (
              <Button
                variant="secondary"
                icon={<Radio className="ic-sm" aria-hidden />}
                loading={radio.isPending}
                onClick={() => radio.mutate()}
              >
                Play radio
              </Button>
            ) : null}
            <Button
              variant="secondary"
              icon={<ListPlus className="ic-sm" aria-hidden />}
              disabled={tracks.length === 0}
              onClick={addAllToQueue}
            >
              Add to queue
            </Button>
          </div>
        </div>
      </div>

      {radio.error ? (
        <ErrorBanner
          message={errorMessage(radio.error instanceof Error ? radio.error.message : null)}
          onRetry={() => radio.mutate()}
        />
      ) : null}
      {tracksQuery.error ? (
        <ErrorBanner
          message={errorMessage(tracksQuery.error instanceof Error ? tracksQuery.error.message : null)}
          onRetry={() => void tracksQuery.refetch()}
        />
      ) : null}


      <section className="sec">
        <div className="sec-heading">
          <h2>Tracklist</h2>
          {formats[0] ? (
            <span className="pill">{formats.join(' / ')}</span>
          ) : (
            <span className="pill">{plural(tracks.length, 'track')}</span>
          )}
        </div>
        {tracks.length === 0 ? (
          <p className="t-body-md dim">{plural(0, 'track')}</p>
        ) : (
          <TrackTable
            tracks={tracks}
            contextLabel={value.title}
            label={value.title}
            showAlbum={false}
          />
        )}
      </section>


      {otherAlbums.length > 0 ? (
        <section className="sec">
          <div className="sec-heading">
            <h2>More from {value.albumArtistName}</h2>
            <Link to={`/artists/${value.albumArtistId}`} className="more">
              Artist <ArrowRight className="ic-xs" aria-hidden />
            </Link>
          </div>
          <div className="shelf4">
            {otherAlbums.map((entry) => (
              <AlbumCard key={entry.id} album={entry} radioEnabled={showRadio} />
            ))}
          </div>
        </section>
      ) : null}
      {showEnrichment ? (
        <EnrichmentPanel
          key={albumId}
          entityType="album"
          entityId={albumId}
          enrichment={value.enrichment ?? null}
          onEnriched={() => {
            void queryClient.invalidateQueries({ queryKey: ['album', albumId] });
          }}
        />
      ) : null}

    </div>
  );
}
