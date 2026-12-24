import type { ReactNode } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  AudioLines,
  AudioWaveform,
  Disc3,
  Leaf,
  Play,
  Radio,
  Sparkles,
  Tags,
  Upload,
} from 'lucide-react';
import type { Genre, ServerStats } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { plural } from '../lib/format';
import { useUi } from '../store/ui';
import { Button, EmptyState, ErrorBanner, PageHeader, SkeletonRows } from '../components/ui';

const GENRE_ICONS = [Disc3, AudioWaveform, Leaf, Radio, AudioLines, Sparkles] as const;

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
  const stats = useQuery({
    queryKey: ['server-stats'],
    queryFn: () => get<ServerStats>('/server/stats'),
    staleTime: 60_000,
  });
  const items = genres.data?.pages.flatMap((page) => page.items) ?? [];
  const genreCount = stats.data?.genreCount ?? items.length;

  return (
    <div className="route">
      <PageHeader
        title="Genres"
        eyebrow={
          <>
            <span className="num">LIBRARY</span> · {plural(genreCount, 'genre')}
          </>
        }
        facts={<span className="t-numeric-md">{plural(genreCount, 'genre')}</span>}
      />
      {genres.error ? (
        <ErrorBanner
          message={errorMessage(genres.error instanceof Error ? genres.error.message : null)}
          onRetry={() => void genres.refetch()}
        />
      ) : null}
      {genres.isPending ? <SkeletonRows count={6} variant="card" /> : null}
      {genres.isSuccess && items.length === 0 ? (
        <EmptyState
          icon={<Tags className="icon-xl" aria-hidden />}
          title="No genres yet"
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
        <ul className="entity-list genre-mosaic-lg">
          {items.map((genre, index) => {
            const GenreIcon = GENRE_ICONS[index % GENRE_ICONS.length] ?? Disc3;
            return (
              <li key={genre.id}>
                <Link
                  to={`/genres/${genre.id}`}
                  className={`genre-tile lg gt-${index % 6}`}
                >
                  <span className="sr-only">Open</span>{' '}
                  <b>{genre.name}</b>
                  <span className="count">
                    {plural(genre.trackCount, 'track')}
                    <GenreIcon className="ic genre-glyph" aria-hidden />
                  </span>
                  <Play className="ic genre-play" aria-hidden />
                </Link>
              </li>
            );
          })}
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
