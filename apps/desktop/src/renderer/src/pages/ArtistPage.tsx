import type { CSSProperties, ReactNode } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight,
  ChevronLeft,
  ListPlus,
  Mic2,
  Play,
  Radio,
  Shuffle,
} from 'lucide-react';
import type { Album, Artist, RelatedArtistList, Track } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { plural } from '../lib/format';
import { fetchArtistTracks, playArtist } from '../lib/playback';
import { hasRecommendations } from '../lib/recommendations';
import { canEnrichMetadata } from '../lib/capabilities';
import { useSessionState, useMediaBaseUrl } from '../lib/session';
import { accentForSeed, accentToken, useAmbientPalette, usePageCrumb } from '../lib/afterglow';
import { albumRepresentativeTrackKey, fetchAlbumRepresentativeTrack } from '../lib/album-cover';
import { albumCoverUrl, artistImageUrl, artworkIndex, coverUrl } from '../lib/media';
import { usePlayer } from '../store/player';
import { useUi } from '../store/ui';
import { useTrackFeed, flattenTracks } from '../hooks/useTracks';
import { useRadio } from '../hooks/useRadio';
import { useEnrichmentPoll } from '../hooks/useEnrichmentPoll';
import { ArtistArtwork } from '../components/Artwork';
import { EnrichmentPanel } from '../components/EnrichmentPanel';
import { TrackTable } from '../components/TrackTable';
import { Button, EmptyState, ErrorBanner, SkeletonRows, cx } from '../components/ui';
import { AlbumCard } from './AlbumsPage';

export function ArtistPage(): ReactNode {
  const { artistId = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const playQueue = usePlayer((state) => state.playQueue);
  const addToQueue = usePlayer((state) => state.addToQueue);
  const showToast = useUi((state) => state.showToast);
  const session = useSessionState();
  const mediaBaseUrl = useMediaBaseUrl();
  const showRadio = hasRecommendations(session?.serverInfo ?? undefined);
  const showEnrichment = canEnrichMetadata(session?.serverInfo);
  const enrichmentPoll = useEnrichmentPoll(showEnrichment, artistId);

  const artist = useQuery({
    queryKey: ['artist', artistId],
    queryFn: () => get<Artist>(`/artists/${artistId}`),
    enabled: Boolean(artistId),
    retry: false,
    refetchInterval: (query) => enrichmentPoll(query.state.data?.enrichment != null),
  });

  const albums = useInfiniteQuery({
    queryKey: ['artist-albums', artistId],
    queryFn: ({ pageParam }) =>
      get<Page<Album>>(
        `/albums${queryString({ artistId, limit: 60, sort: 'title', cursor: pageParam || undefined })}`,
      ),
    initialPageParam: '',
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: Boolean(artistId),
    staleTime: 60_000,
  });

  const tracks = useTrackFeed({ artistId, limit: 100, sort: '-playCount' }, Boolean(artistId));
  const items = flattenTracks(tracks.data);
  const albumItems = albums.data?.pages.flatMap((page) => page.items) ?? [];

  const relatedArtists = useQuery({
    queryKey: ['artists', 'related', artistId],
    queryFn: () =>
      get<RelatedArtistList>(`/artists/${artistId}/related${queryString({ limit: 4 })}`),
    enabled: Boolean(artistId),
    retry: false,
    staleTime: 60_000,
  });

  const hasImage = Boolean(artist.data?.enrichment?.image);
  // Prefer an album with embedded art (reached through a track); otherwise the first album with a
  // cached external cover answers `/albums/{albumId}/cover` (ADR-0029).
  const embeddedAlbum = albumItems.find((album) => album.hasCover);
  const externalAlbum = albumItems.find((album) => !album.hasCover && album.hasExternalCover);
  const coverTrack = useQuery({
    queryKey: albumRepresentativeTrackKey(embeddedAlbum?.id ?? ''),
    queryFn: () => fetchAlbumRepresentativeTrack(embeddedAlbum?.id ?? ''),
    enabled: Boolean(mediaBaseUrl && !hasImage && embeddedAlbum?.hasCover),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const bgSrc = !mediaBaseUrl
    ? null
    : hasImage
      ? artistImageUrl(mediaBaseUrl, artistId)
      : coverTrack.data?.hasCover
        ? coverUrl(mediaBaseUrl, coverTrack.data.id)
        : externalAlbum
          ? albumCoverUrl(mediaBaseUrl, externalAlbum.id)
          : null;
  const ambient = useAmbientPalette(bgSrc);

  const radio = useRadio({ type: 'artist', id: artistId }, artist.data?.name ?? 'Radio', {
    onEmpty: () => showToast('No similar tracks to start radio'),
  });
  usePageCrumb(artist.data?.name);

  if (artist.isPending) return <SkeletonRows count={8} />;
  if (artist.error || !artist.data) {
    return (
      <div className="route">
        <ErrorBanner message={errorMessage(artist.error instanceof Error ? artist.error.message : 'not_found')} />
        <Button variant="secondary" icon={<ChevronLeft className="icon" aria-hidden />} onClick={() => navigate(-1)}>
          Back
        </Button>
      </div>
    );
  }

  const value = artist.data;
  const enrichment = value.enrichment ?? null;
  const bio = enrichment?.description?.trim() || null;
  const tags = [
    ...new Set(
      [...(enrichment?.tags ?? []), ...(enrichment?.genres ?? []), ...(enrichment?.aliases ?? [])]
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ].slice(0, 12);
  const popular = items.slice(0, 5);
  const accent = accentForSeed(value.id);
  const heroStyle = (
    ambient
      ? { ['--ambient-a' as string]: ambient.a, ['--ambient-b' as string]: ambient.b }
      : {
          ['--ambient-a' as string]: accentToken(accent, '500'),
          ['--ambient-b' as string]: accentToken(accent, '400'),
        }
  ) as CSSProperties;
  const feedError = albums.error ?? tracks.error;
  const otherArtists = relatedArtists.data?.items ?? [];

  const handlePlayArtist = async (shuffle: boolean): Promise<void> => {
    try {
      const played = await playArtist(value.id, value.name, shuffle);
      if (!played) showToast('No playable tracks');
    } catch (error) {
      showToast(errorMessage(error instanceof Error ? error.message : null), { persistent: true });
    }
  };

  const handleAddAllToQueue = async (): Promise<void> => {
    try {
      const all = await fetchArtistTracks(value.id);
      for (const track of all) addToQueue(track);
    } catch (error) {
      showToast(errorMessage(error instanceof Error ? error.message : null), { persistent: true });
    }
  };

  const playArtistRow = (track: Track): void => {
    void (async () => {
      try {
        const all = await fetchArtistTracks(value.id);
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
      <div className="artist-hero" style={heroStyle}>
        <div
          className={cx('ah-bg', !bgSrc && `artwork-${artworkIndex(value.id)}`)}
          style={bgSrc ? { backgroundImage: `url("${bgSrc}")` } : undefined}
          aria-hidden
        />
        <div className="ah-scrim" aria-hidden />
        <div className="ah-inner">
          <div className="ah-av">
            <ArtistArtwork
              name={value.name}
              seed={value.id}
              artistId={value.id}
              hasImage={hasImage}
              size="fill"
            />
          </div>
          <div className="ah-txt">
            <span className="eyebrow-sm">
              <span className="num">ARTIST</span> · {plural(value.albumCount, 'album')}
            </span>
            <h1 tabIndex={-1}>{value.name}</h1>
            <div className="dh-meta">
              <span className="t-numeric-md">{plural(value.trackCount, 'track')}</span>
              {enrichment?.area ? (
                <>
                  <span className="dot" aria-hidden />
                  <span>{enrichment.area}</span>
                </>
              ) : null}
              {enrichment?.type ? (
                <>
                  <span className="dot" aria-hidden />
                  <span>{enrichment.type}</span>
                </>
              ) : null}
            </div>
            {bio ? <p className="ah-bio">{bio}</p> : null}
            {tags.length > 0 ? (
              <div className="ah-tags">
                {tags.map((tag) => (
                  <span className="pill" key={tag}>
                    {tag}
                  </span>
                ))}
              </div>
            ) : null}
            <div className="ah-actions">
              <Button
                variant="primary"
                size="lg"
                icon={<Play className="ic-fill ic-sm" aria-hidden />}
                disabled={value.trackCount === 0}
                onClick={() => void handlePlayArtist(false)}
              >
                Play artist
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
                icon={<Shuffle className="ic-sm" aria-hidden />}
                disabled={value.trackCount === 0}
                onClick={() => void handlePlayArtist(true)}
              >
                Shuffle
              </Button>
              <Button
                variant="secondary"
                icon={<ListPlus className="ic-sm" aria-hidden />}
                disabled={value.trackCount === 0}
                onClick={() => void handleAddAllToQueue()}
              >
                Add to queue
              </Button>
            </div>
          </div>
        </div>
      </div>

      {radio.error ? (
        <ErrorBanner
          message={errorMessage(radio.error instanceof Error ? radio.error.message : null)}
          onRetry={() => radio.mutate()}
        />
      ) : null}
      {feedError ? (
        <ErrorBanner
          message={errorMessage(feedError instanceof Error ? feedError.message : null)}
          onRetry={() => {
            void albums.refetch();
            void tracks.refetch();
          }}
        />
      ) : null}


      <section className="sec">
        <div className="sec-heading">
          <h2>Popular</h2>
          {popular.length > 0 ? <span className="pill">{plural(popular.length, 'track')}</span> : null}
        </div>
        {tracks.isPending ? <SkeletonRows count={5} /> : null}
        {popular.length > 0 ? (
          <TrackTable
            tracks={popular}
            contextLabel={value.name}
            label={`Popular tracks by ${value.name}`}
            onPlayTrack={playArtistRow}
          />
        ) : null}
        {tracks.isSuccess && items.length === 0 ? (
          <EmptyState icon={<Mic2 className="icon-xl" aria-hidden />} title="No tracks" />
        ) : null}
      </section>

      <section className="sec">
        <div className="sec-heading">
          <h2>Albums</h2>
          {albumItems.length > 0 ? <span className="pill">{plural(albumItems.length, 'album')}</span> : null}
        </div>
        {albums.isPending ? <SkeletonRows count={4} variant="card" /> : null}
        {albums.isSuccess && albumItems.length === 0 ? (
          <EmptyState icon={<Mic2 className="icon-xl" aria-hidden />} title="No albums under this artist" />
        ) : null}
        {albumItems.length > 0 ? (
          <div className="shelf4">
            {albumItems.map((album) => (
              <AlbumCard key={album.id} album={album} radioEnabled={showRadio} />
            ))}
          </div>
        ) : null}
        {albums.hasNextPage ? (
          <div className="load-more">
            <Button loading={albums.isFetchingNextPage} onClick={() => void albums.fetchNextPage()}>
              Load more
            </Button>
          </div>
        ) : null}
      </section>

      {otherArtists.length > 0 ? (
        <section className="sec">
          <div className="sec-heading">
            <h2>More artists</h2>
            <Link to="/artists" className="more">
              All artists <ArrowRight className="ic-xs" aria-hidden />
            </Link>
          </div>
          <div className="fans-row">
            {otherArtists.map((other) => (
              <Link key={other.id} to={`/artists/${other.id}`} className="fan-card">
                <ArtistArtwork
                  name={other.name}
                  seed={other.id}
                  artistId={other.id}
                  hasImage={other.hasImage}
                  size="row"
                />
                <span className="fan-card-text">
                  <b>{other.name}</b>
                  <span>{plural(other.albumCount, 'album')}</span>
                </span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}
      {showEnrichment ? (
        <EnrichmentPanel
          key={artistId}
          entityType="artist"
          entityId={artistId}
          enrichment={value.enrichment ?? null}
          onEnriched={() => {
            void queryClient.invalidateQueries({ queryKey: ['artist', artistId] });
          }}
        />
      ) : null}

    </div>
  );
}
