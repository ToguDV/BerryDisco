import type { ReactNode } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Disc3, Play, Upload } from 'lucide-react';
import type { Album, ServerStats, Track } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatCount, plural } from '../lib/format';
import { usePlayer } from '../store/player';
import { useUi } from '../store/ui';
import { AlbumArtwork } from '../components/Artwork';
import { Button, EmptyState, ErrorBanner, PageHeader, SkeletonRows } from '../components/ui';

async function playAlbum(album: Album, playQueue: ReturnType<typeof usePlayer.getState>['playQueue']): Promise<void> {
  const page = await get<Page<Track>>(
    `/tracks${queryString({ albumId: album.id, limit: 200, sort: 'title' })}`,
  );
  const tracks = [...page.items].sort((left, right) => {
    if (left.discNo !== right.discNo) return left.discNo - right.discNo;
    if (left.trackNo !== right.trackNo) return left.trackNo - right.trackNo;
    return left.title.localeCompare(right.title);
  });
  if (tracks.length > 0) playQueue(tracks, 0, album.title);
}

export function AlbumsPage(): ReactNode {
  const openUpload = useUi((state) => state.openUpload);
  const playQueue = usePlayer((state) => state.playQueue);
  const albums = useInfiniteQuery({
    queryKey: ['albums'],
    queryFn: ({ pageParam }) =>
      get<Page<Album>>(
        `/albums${queryString({ limit: 60, sort: 'title', cursor: pageParam || undefined })}`,
      ),
    initialPageParam: '',
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    staleTime: 30_000,
  });
  const stats = useQuery({
    queryKey: ['server-stats'],
    queryFn: () => get<ServerStats>('/server/stats'),
    staleTime: 60_000,
  });
  const items = albums.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="route">
      <PageHeader
        title="Albums"
        facts={
          stats.data ? <span className="t-numeric-md">{plural(stats.data.albumCount, 'album')}</span> : undefined
        }
      />
      {albums.error ? (
        <ErrorBanner
          message={errorMessage(albums.error instanceof Error ? albums.error.message : null)}
          onRetry={() => void albums.refetch()}
        />
      ) : null}
      {albums.isPending ? <SkeletonRows count={8} variant="card" /> : null}
      {albums.isSuccess && items.length === 0 ? (
        <EmptyState
          icon={<Disc3 className="icon-xl" aria-hidden />}
          title="No albums yet"
          action={
            <Button variant="primary" icon={<Upload className="icon" aria-hidden />} onClick={openUpload}>
              Upload
            </Button>
          }
        />
      ) : null}
      {items.length > 0 ? (
        <div className="album-grid">
          {items.map((album) => (
            <article className="album-card" key={album.id}>
              <Link to={`/albums/${album.id}`} className="album-link">
                <AlbumArtwork album={album} size="card" />
                <span className="album-title">{album.title}</span>
                <span className="album-artist">{album.albumArtistName}</span>
                <span className="album-meta t-numeric-md">
                  {album.year ?? '—'} · {formatCount(album.trackCount)}
                </span>
              </Link>
              <button
                type="button"
                className="album-play"
                aria-label={`Play ${album.title}`}
                onClick={() => void playAlbum(album, playQueue)}
              >
                <Play className="icon" aria-hidden />
              </button>
            </article>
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
    </div>
  );
}
