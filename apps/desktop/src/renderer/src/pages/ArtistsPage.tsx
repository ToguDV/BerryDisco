import type { ReactNode } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Mic2, Play, Upload } from 'lucide-react';
import type { Artist, ServerStats } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { plural } from '../lib/format';
import { fetchArtistTracks } from '../lib/playback';
import { usePlayer } from '../store/player';
import { useUi } from '../store/ui';
import { ArtistArtwork } from '../components/Artwork';
import { Button, EmptyState, ErrorBanner, PageHeader, SkeletonRows } from '../components/ui';

export function ArtistsPage(): ReactNode {
  const openUpload = useUi((state) => state.openUpload);
  const showToast = useUi((state) => state.showToast);
  const playQueue = usePlayer((state) => state.playQueue);
  const artists = useInfiniteQuery({
    queryKey: ['artists'],
    queryFn: ({ pageParam }) =>
      get<Page<Artist>>(
        `/artists${queryString({ limit: 80, sort: 'title', cursor: pageParam || undefined })}`,
      ),
    initialPageParam: '',
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    staleTime: 60_000,
  });
  const stats = useQuery({
    queryKey: ['server-stats'],
    queryFn: () => get<ServerStats>('/server/stats'),
    staleTime: 60_000,
  });
  const items = artists.data?.pages.flatMap((page) => page.items) ?? [];
  const artistCount = stats.data?.artistCount ?? items.length;

  const playArtist = async (artist: Artist): Promise<void> => {
    try {
      const tracks = await fetchArtistTracks(artist.id);
      if (tracks.length === 0) {
        showToast('No playable tracks');
        return;
      }
      playQueue(tracks, 0, artist.name);
    } catch (error) {
      showToast(errorMessage(error instanceof Error ? error.message : null), {
        persistent: true,
      });
    }
  };

  return (
    <div className="route">
      <PageHeader
        title="Artists"
        eyebrow={
          <>
            <span className="num">LIBRARY</span> · {plural(artistCount, 'artist')}
          </>
        }
        facts={<span className="t-numeric-md">{plural(artistCount, 'artist')}</span>}
      />
      {artists.error ? (
        <ErrorBanner
          message={errorMessage(artists.error instanceof Error ? artists.error.message : null)}
          onRetry={() => void artists.refetch()}
        />
      ) : null}
      {artists.isPending ? <SkeletonRows count={8} variant="card" /> : null}
      {artists.isSuccess && items.length === 0 ? (
        <EmptyState
          icon={<Mic2 className="icon-xl" aria-hidden />}
          title="No artists yet"
          action={
            <Button
              variant="primary"
              icon={<Upload className="icon" aria-hidden />}
              onClick={openUpload}
            >
              Upload
            </Button>
          }
        />
      ) : null}
      {items.length > 0 ? (
        <ul className="entity-list artist-grid">
          {items.map((artist) => (
            <li key={artist.id}>
              <article className="artist-card">
                <Link
                  to={`/artists/${artist.id}`}
                  className="artist-card-link"
                >
                  <span className="sr-only">Open</span>{' '}
                  <div className="artist-circle">
                    <ArtistArtwork
                      name={artist.name}
                      seed={artist.id}
                      artistId={artist.id}
                      hasImage={artist.hasImage}
                      size="fill"
                    />
                  </div>
                  <h3>{artist.name}</h3>
                  <p>
                    {plural(artist.albumCount, 'album')} · {plural(artist.trackCount, 'track')}
                  </p>
                </Link>
                <button
                  type="button"
                  className="artist-play"
                  aria-label={`Play ${artist.name}`}
                  onClick={() => void playArtist(artist)}
                >
                  <Play className="ic-fill ic-sm" aria-hidden />
                </button>
              </article>
            </li>
          ))}
        </ul>
      ) : null}
      {artists.hasNextPage ? (
        <div className="load-more">
          <Button loading={artists.isFetchingNextPage} onClick={() => void artists.fetchNextPage()}>
            Load more
          </Button>
        </div>
      ) : null}
    </div>
  );
}
