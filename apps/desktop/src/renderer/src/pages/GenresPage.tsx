import type { ReactNode } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Tags, Upload } from 'lucide-react';
import type { Genre } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatCount } from '../lib/format';
import { useUi } from '../store/ui';
import { Button, EmptyState, ErrorBanner, PageHeader, SkeletonRows } from '../components/ui';

export function GenresPage(): ReactNode {
  const openUpload = useUi((state) => state.openUpload);
  const genres = useInfiniteQuery({
    queryKey: ['genres'],
    queryFn: ({ pageParam }) =>
      get<Page<Genre>>(
        `/genres${queryString({ limit: 100, sort: 'title', cursor: pageParam || undefined })}`,
      ),
    initialPageParam: '',
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    staleTime: 5 * 60_000,
  });
  const items = genres.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="route">
      <PageHeader title="Genres" />
      {genres.error ? (
        <ErrorBanner
          message={errorMessage(genres.error instanceof Error ? genres.error.message : null)}
          onRetry={() => void genres.refetch()}
        />
      ) : null}
      {genres.isPending ? <SkeletonRows count={10} /> : null}
      {genres.isSuccess && items.length === 0 ? (
        <EmptyState
          icon={<Tags className="icon-xl" aria-hidden />}
          title="No genres yet"
          action={
            <Button variant="primary" icon={<Upload className="icon" aria-hidden />} onClick={openUpload}>
              Upload
            </Button>
          }
        />
      ) : null}
      {items.length > 0 ? (
        <ul className="entity-list">
          {items.map((genre) => (
            <li key={genre.id}>
              <Link to={`/genres/${genre.id}`} className="entity-row">
                <span className="entity-main">
                  <span className="entity-title">{genre.name}</span>
                  <span className="entity-sub t-numeric-md">{genre.slug}</span>
                </span>
                <span className="entity-count t-numeric-md">{formatCount(genre.trackCount)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {genres.hasNextPage ? (
        <div className="load-more">
          <Button loading={genres.isFetchingNextPage} onClick={() => void genres.fetchNextPage()}>
            Load more
          </Button>
        </div>
      ) : null}
    </div>
  );
}
