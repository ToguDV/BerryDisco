import { useMemo, useState, type ReactNode } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowUpDown, Disc3, Play, Radio, Upload } from 'lucide-react';
import type { Album, ServerStats } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { plural } from '../lib/format';
import { playAlbum } from '../lib/playback';
import { hasRecommendations } from '../lib/recommendations';
import { useSessionState } from '../lib/session';
import { useRadio } from '../hooks/useRadio';
import { useUi } from '../store/ui';
import { AlbumArtwork } from '../components/Artwork';
import {
  Button,
  EmptyState,
  ErrorBanner,
  PageHeader,
  Select,
  SkeletonRows,
  cx,
} from '../components/ui';

const ALBUM_SORTS = [
  { value: '-addedAt', label: 'Recently added' },
  { value: 'title', label: 'Title' },
  { value: 'artist', label: 'Artist' },
  { value: '-year', label: 'Year' },
] as const;

type AlbumSort = (typeof ALBUM_SORTS)[number]['value'];

function AlbumRadioButton({ album }: { album: Album }): ReactNode {
  const showToast = useUi((state) => state.showToast);
  const radio = useRadio({ type: 'album', id: album.id }, album.title, {
    onEmpty: () => showToast('No similar tracks to start radio'),
    onError: (message) => showToast(message, { persistent: true }),
  });
  return (
    <button
      type="button"
      className="ac-radio"
      aria-label={`Start radio from ${album.title}`}
      disabled={radio.isPending}
      onClick={(event) => {
        event.stopPropagation();
        radio.mutate();
      }}
    >
      <Radio className="ic-xs" aria-hidden />
    </button>
  );
}

export function AlbumCard({
  album,
  radioEnabled = false,
}: {
  album: Album;
  radioEnabled?: boolean;
}): ReactNode {
  const showToast = useUi((state) => state.showToast);
  const play = async (): Promise<void> => {
    try {
      const played = await playAlbum(album.id, album.title);
      if (!played) showToast('No playable tracks');
    } catch (error) {
      showToast(errorMessage(error instanceof Error ? error.message : null), {
        persistent: true,
      });
    }
  };

  return (
    <article className="album-card">
      <div className="ac-wrap">
        <Link to={`/albums/${album.id}`} className="ac-cover-link" aria-label={`Open ${album.title}`}>
          <AlbumArtwork album={album} size="fill" />
        </Link>
        {radioEnabled ? <AlbumRadioButton album={album} /> : null}
        <button
          type="button"
          className="ac-play"
          aria-label={`Play ${album.title}`}
          onClick={() => void play()}
        >
          <Play className="ic-fill ic-sm" aria-hidden />
        </button>
      </div>
      <Link to={`/albums/${album.id}`} className="album-card-text">
        <h3>{album.title}</h3>
        <p>
          {album.albumArtistName}
          {album.year !== null ? ` · ${album.year}` : ''} · {plural(album.trackCount, 'track')}
        </p>
      </Link>
    </article>
  );
}

export function AlbumsPage(): ReactNode {
  const openUpload = useUi((state) => state.openUpload);
  const session = useSessionState();
  const showRadio = hasRecommendations(session?.serverInfo);
  const [sort, setSort] = useState<AlbumSort>('-addedAt');
  const [selectedYear, setSelectedYear] = useState<number | null>(null);

  const albums = useInfiniteQuery({
    queryKey: ['albums', sort, selectedYear],
    queryFn: ({ pageParam }) =>
      get<Page<Album>>(
        `/albums${queryString({
          limit: 60,
          sort,
          year: selectedYear ?? undefined,
          cursor: pageParam || undefined,
        })}`,
      ),
    initialPageParam: '',
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    staleTime: 30_000,
  });
  const yearOptions = useQuery({
    queryKey: ['albums', 'year-options'],
    queryFn: () => get<Page<Album>>(`/albums${queryString({ limit: 200, sort: '-year' })}`),
    staleTime: 60_000,
  });
  const stats = useQuery({
    queryKey: ['server-stats'],
    queryFn: () => get<ServerStats>('/server/stats'),
    staleTime: 60_000,
  });

  const items = albums.data?.pages.flatMap((page) => page.items) ?? [];
  const years = useMemo(() => {
    const found = new Set<number>();
    for (const album of yearOptions.data?.items ?? []) {
      if (typeof album.year === 'number') found.add(album.year);
    }
    for (const album of items) {
      if (typeof album.year === 'number') found.add(album.year);
    }
    return [...found].sort((left, right) => right - left);
  }, [yearOptions.data, items]);

  const sortLabel = ALBUM_SORTS.find((option) => option.value === sort)?.label ?? 'Recently added';

  return (
    <div className="route">
      <PageHeader
        title="Albums"
        eyebrow={
          <>
            <span className="num">LIBRARY</span>
            {stats.data ? ` · ${plural(stats.data.albumCount, 'album')}` : ''}
          </>
        }
        facts={
          <>
            <span className="t-numeric-md">
              {plural(stats.data?.albumCount ?? items.length, 'album')}
            </span>
            {stats.data ? (
              <>
                <span className="dot" aria-hidden />
                <span className="t-numeric-md">{plural(stats.data.artistCount, 'artist')}</span>
              </>
            ) : null}
            <span className="dot" aria-hidden />
            <span>sorted by {sortLabel.toLowerCase()}</span>
          </>
        }
        actions={
          <span className="library-sort">
            <ArrowUpDown className="ic-sm" aria-hidden />
            <Select
              aria-label="Sort albums"
              value={sort}
              onChange={(event) => setSort(event.target.value as AlbumSort)}
            >
              {ALBUM_SORTS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </span>
        }
      />

      {years.length > 0 ? (
        <div className="toolbar library-toolbar">
          <div className="chips" role="group" aria-label="Filter albums by year">
            <button
              type="button"
              className={cx('chip', selectedYear === null && 'on')}
              aria-pressed={selectedYear === null}
              onClick={() => setSelectedYear(null)}
            >
              All
            </button>
            {years.map((option) => (
              <button
                key={option}
                type="button"
                className={cx('chip', selectedYear === option && 'on')}
                aria-pressed={selectedYear === option}
                onClick={() => setSelectedYear(selectedYear === option ? null : option)}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {albums.error ? (
        <ErrorBanner
          message={errorMessage(albums.error instanceof Error ? albums.error.message : null)}
          onRetry={() => void albums.refetch()}
        />
      ) : null}
      {albums.isPending ? <SkeletonRows count={8} variant="card" /> : null}
      {albums.isSuccess && items.length === 0 ? (
        selectedYear !== null ? (
          <EmptyState
            icon={<Disc3 className="icon-xl" aria-hidden />}
            title="No albums"
            action={
              <Button variant="secondary" onClick={() => setSelectedYear(null)}>
                Clear filter
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<Disc3 className="icon-xl" aria-hidden />}
            title="No albums yet"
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
        )
      ) : null}
      {items.length > 0 ? (
        <div className="album-grid">
          {items.map((album) => (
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
    </div>
  );
}
