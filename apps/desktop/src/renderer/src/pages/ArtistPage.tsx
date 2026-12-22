import type { ReactNode } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, ListPlus, Mic2, Play, Radio } from 'lucide-react';
import type { Album, Artist } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatCount, plural } from '../lib/format';
import { usePlayer } from '../store/player';
import { useTrackFeed, flattenTracks } from '../hooks/useTracks';
import { hasRecommendations } from '../lib/recommendations';
import { canEnrichMetadata } from '../lib/capabilities';
import { useSessionState } from '../lib/session';
import { useRadio } from '../hooks/useRadio';
import { useEnrichmentPoll } from '../hooks/useEnrichmentPoll';
import { AlbumArtwork, ArtistArtwork } from '../components/Artwork';
import { EnrichmentPanel } from '../components/EnrichmentPanel';
import { TrackTable } from '../components/TrackTable';
import { Button, EmptyState, ErrorBanner, SkeletonRows } from '../components/ui';

export function ArtistPage(): ReactNode {
  const { artistId = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const playQueue = usePlayer((state) => state.playQueue);
  const addToQueue = usePlayer((state) => state.addToQueue);
  const session = useSessionState();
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

  const tracks = useTrackFeed({ artistId, limit: 100 }, Boolean(artistId));
  const items = flattenTracks(tracks.data);
  const albumItems = albums.data?.pages.flatMap((page) => page.items) ?? [];

  const radio = useRadio({ type: 'artist', id: artistId }, artist.data?.name ?? 'Radio');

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

  return (
    <div className="route">
      <header className="artist-head">
        <ArtistArtwork
          name={value.name}
          seed={value.id}
          artistId={value.id}
          hasImage={Boolean(value.enrichment?.image)}
        />
        <div className="album-meta-block">
          <span className="t-label-xs dim">Artist</span>
          <h1 className="t-display-md">{value.name}</h1>
          <div className="facts">
            <span className="t-numeric-md">{plural(value.albumCount, 'album')}</span>
            <span className="dim">·</span>
            <span className="t-numeric-md">{plural(value.trackCount, 'track')}</span>
          </div>
          <div className="head-actions">
            <Button
              variant="primary"
              icon={<Play className="icon" aria-hidden />}
              disabled={items.length === 0}
              onClick={() => playQueue(items, 0, value.name)}
            >
              Play artist
            </Button>
            {showRadio ? (
              <Button
                variant="secondary"
                icon={<Radio className="icon" aria-hidden />}
                loading={radio.isPending}
                onClick={() => radio.mutate()}
              >
                Play radio
              </Button>
            ) : null}
            <Button
              variant="secondary"
              icon={<ListPlus className="icon" aria-hidden />}
              disabled={items.length === 0}
              onClick={() => {
                for (const track of items) addToQueue(track);
              }}
            >
              Add to queue
            </Button>
          </div>
        </div>
      </header>

      {radio.error ? (
        <ErrorBanner
          message={errorMessage(radio.error instanceof Error ? radio.error.message : null)}
          onRetry={() => radio.mutate()}
        />
      ) : null}
      {albums.error || tracks.error ? (
        <ErrorBanner
          message={errorMessage(
            (albums.error ?? tracks.error) instanceof Error
              ? ((albums.error ?? tracks.error) as Error).message
              : null,
          )}
          onRetry={() => {
            void albums.refetch();
            void tracks.refetch();
          }}
        />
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

      <section className="section">
        <div className="section-head">
          <h2 className="t-title-sm">Albums</h2>
        </div>
        {albums.isPending ? <SkeletonRows count={4} variant="card" /> : null}
        {albums.isSuccess && albumItems.length === 0 ? (
          <EmptyState icon={<Mic2 className="icon-xl" aria-hidden />} title="No albums" />
        ) : null}
        {albumItems.length > 0 ? (
          <div className="album-grid compact">
            {albumItems.map((album) => (
              <article className="album-card" key={album.id}>
                <Link to={`/albums/${album.id}`} className="album-link">
                  <AlbumArtwork album={album} size="card" />
                  <span className="album-title">{album.title}</span>
                  <span className="album-meta t-numeric-md">{album.year ?? '—'}</span>
                </Link>
              </article>
            ))}
          </div>
        ) : null}
      </section>

      <section className="section">
        <div className="section-head">
          <h2 className="t-title-sm">Tracks</h2>
          <span className="t-numeric-md dim">{formatCount(items.length)}</span>
        </div>
        {tracks.isPending ? <SkeletonRows count={8} /> : null}
        {items.length > 0 ? (
          <TrackTable tracks={items} contextLabel={value.name} label={`Tracks by ${value.name}`} />
        ) : null}
        {tracks.hasNextPage ? (
          <div className="load-more">
            <Button loading={tracks.isFetchingNextPage} onClick={() => void tracks.fetchNextPage()}>
              Load more
            </Button>
          </div>
        ) : null}
      </section>
    </div>
  );
}
