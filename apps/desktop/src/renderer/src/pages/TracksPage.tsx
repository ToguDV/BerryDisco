import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ListMusic, Upload } from 'lucide-react';
import { CODECS } from '@berrydisco/contracts';
import type { Genre, ServerStats } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatBytes, formatCount, plural } from '../lib/format';
import { useTrackFeed, flattenTracks } from '../hooks/useTracks';
import { useUi } from '../store/ui';
import { TrackTable } from '../components/TrackTable';
import { Button, EmptyState, ErrorBanner, PageHeader, Select, SkeletonRows } from '../components/ui';

export function TracksPage(): ReactNode {
  const [genreId, setGenreId] = useState('');
  const [codec, setCodec] = useState('');
  const openUpload = useUi((state) => state.openUpload);
  const feed = useTrackFeed({
    genreId: genreId || undefined,
    codec: codec || undefined,
    limit: 100,
  });
  const tracks = flattenTracks(feed.data);
  const sentinel = useRef<HTMLDivElement>(null);

  const genres = useQuery({
    queryKey: ['genres', 'filter'],
    queryFn: () => get<Page<Genre>>(`/genres${queryString({ limit: 200, sort: 'title' })}`),
    staleTime: 5 * 60_000,
  });

  const stats = useQuery({
    queryKey: ['server-stats'],
    queryFn: () => get<ServerStats>('/server/stats'),
    staleTime: 60_000,
  });

  useEffect(() => {
    const node = sentinel.current;
    if (!node || !feed.hasNextPage || feed.isFetchingNextPage) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) void feed.fetchNextPage();
    }, { rootMargin: '400px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [feed.hasNextPage, feed.isFetchingNextPage, feed.fetchNextPage]);

  const filtered = Boolean(genreId || codec);

  return (
    <div className="route">
      <PageHeader
        title="All tracks"
        facts={
          stats.data ? (
            <>
              <span className="t-numeric-md">{plural(stats.data.trackCount, 'track')}</span>
              <span className="dim">·</span>
              <span className="t-numeric-md">{formatBytes(stats.data.totalFileSizeBytes)}</span>
            </>
          ) : undefined
        }
        actions={
          <div className="filter-row">
            <Select
              aria-label="Genre"
              value={genreId}
              onChange={(event) => setGenreId(event.target.value)}
            >
              <option value="">All genres</option>
              {(genres.data?.items ?? []).map((genre) => (
                <option key={genre.id} value={genre.id}>
                  {genre.name}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Format"
              value={codec}
              onChange={(event) => setCodec(event.target.value)}
            >
              <option value="">All formats</option>
              {CODECS.map((value) => (
                <option key={value} value={value}>
                  {value.toUpperCase()}
                </option>
              ))}
            </Select>
          </div>
        }
      />

      {feed.error ? (
        <ErrorBanner
          message={errorMessage(feed.error instanceof Error ? feed.error.message : null)}
          onRetry={() => void feed.refetch()}
        />
      ) : null}

      {feed.isPending ? <SkeletonRows count={12} /> : null}

      {feed.isSuccess && tracks.length === 0 ? (
        filtered ? (
          <EmptyState
            icon={<ListMusic className="icon-xl" aria-hidden />}
            title="No matches"
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setGenreId('');
                  setCodec('');
                }}
              >
                Clear filters
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<ListMusic className="icon-xl" aria-hidden />}
            title="Library empty"
            action={
              <Button variant="primary" icon={<Upload className="icon" aria-hidden />} onClick={openUpload}>
                Upload
              </Button>
            }
          />
        )
      ) : null}

      {tracks.length > 0 ? <TrackTable tracks={tracks} contextLabel="All tracks" label="All tracks" /> : null}

      {feed.hasNextPage ? (
        <div className="load-sentinel" ref={sentinel}>
          {feed.isFetchingNextPage ? (
            <span className="t-numeric-md dim">{formatCount(tracks.length)} loaded</span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
