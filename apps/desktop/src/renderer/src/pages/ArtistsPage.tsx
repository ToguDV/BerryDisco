import type { ReactNode } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Mic2, Upload } from 'lucide-react';
import type { Artist } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatCount, plural } from '../lib/format';
import { useUi } from '../store/ui';
import { Button, EmptyState, ErrorBanner, PageHeader, SkeletonRows } from '../components/ui';

export function ArtistsPage(): ReactNode {
  const openUpload = useUi((state) => state.openUpload);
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
  const items = artists.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="route">
      <PageHeader title="Artists" facts={<span className="t-numeric-md">{items.length} shown</span>} />
      {artists.error ? (
        <ErrorBanner
          message={errorMessage(artists.error instanceof Error ? artists.error.message : null)}
          onRetry={() => void artists.refetch()}
        />
      ) : null}
      {artists.isPending ? <SkeletonRows count={10} /> : null}
      {artists.isSuccess && items.length === 0 ? (
        <EmptyState
          icon={<Mic2 className="icon-xl" aria-hidden />}
          title="No artists yet"
          action={
            <Button variant="primary" icon={<Upload className="icon" aria-hidden />} onClick={openUpload}>
              Upload
            </Button>
          }
        />
      ) : null}
      {items.length > 0 ? (
        <ul className="entity-list">
          {items.map((artist) => (
            <li key={artist.id}>
              <Link to={`/artists/${artist.id}`} className="entity-row">
                <span className="entity-main">
                  <span className="entity-title">{artist.name}</span>
                  <span className="entity-sub t-numeric-md">
                    {plural(artist.albumCount, 'album')} · {plural(artist.trackCount, 'track')}
                  </span>
                </span>
                <span className="entity-count t-numeric-md">{formatCount(artist.trackCount)}</span>
              </Link>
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
