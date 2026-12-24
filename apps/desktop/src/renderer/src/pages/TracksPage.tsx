import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  List,
  ListMusic,
  ListVideo,
  Play,
  Search,
  Shuffle,
  Upload,
  X,
} from 'lucide-react';
import { CODECS } from '@berrydisco/contracts';
import type { Genre, SearchResults, ServerStats, Track } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { canSearch } from '../lib/capabilities';
import { fetchLibraryTracksFiltered, fetchSearchTracks } from '../lib/playback';
import { useSessionState } from '../lib/session';
import { formatBytes, formatCount, plural } from '../lib/format';
import { useTrackFeed, flattenTracks } from '../hooks/useTracks';
import { usePlayer } from '../store/player';
import { useUi } from '../store/ui';
import { TrackTable } from '../components/TrackTable';
import { Button, EmptyState, ErrorBanner, PageHeader, Select, SkeletonRows, cx } from '../components/ui';

function trackMatchesFacets(track: Track, genreId: string, codec: string): boolean {
  return (!genreId || track.genreId === genreId) && (!codec || track.codec === codec);
}


export function TracksPage(): ReactNode {
  const queryClient = useQueryClient();
  const [genreId, setGenreId] = useState('');
  const [codec, setCodec] = useState('');
  const [query, setQuery] = useState('');
  const openUpload = useUi((state) => state.openUpload);
  const density = useUi((state) => state.density);
  const setDensity = useUi((state) => state.setDensity);
  const playQueue = usePlayer((state) => state.playQueue);
  const showToast = useUi((state) => state.showToast);
  const session = useSessionState();
  const searchCapable = canSearch(session?.serverInfo);
  const searchTerm = query.trim();
  const needle = searchCapable ? searchTerm.toLowerCase() : '';
  // Facets filter the complete server search, not just the pages already scrolled into view.
  const facetFiltered = Boolean(needle && (genreId || codec));

  // Keep the shell-wide density attribute in step with the toggle, matching the setting
  // on other surfaces that read `html[data-density]`.
  useEffect(() => {
    document.documentElement.dataset.density = density;
  }, [density]);

  // While a text query is active the list is the server's `/search` tracks group, never a
  // substring scan over loaded `/tracks` pages; the feed is disabled so the infinite
  // sentinel cannot cascade through the whole library behind the filter.
  const feed = useTrackFeed(
    {
      genreId: genreId || undefined,
      codec: codec || undefined,
      limit: 100,
    },
    !needle,
  );
  const tracks = useMemo(() => flattenTracks(feed.data), [feed.data]);
  const searchResults = useInfiniteQuery({
    queryKey: ['search', 'tracks', searchTerm],
    queryFn: ({ pageParam }) =>
      get<SearchResults>(
        `/search${queryString({
          q: searchTerm,
          types: 'tracks',
          limit: 50,
          cursor: pageParam || undefined,
        })}`,
      ),
    initialPageParam: '',
    getNextPageParam: (lastPage) => lastPage.nextCursors?.tracks ?? undefined,
    enabled: searchCapable && Boolean(needle) && !facetFiltered,
    staleTime: 30_000,
  });
  const completeSearch = useQuery({
    queryKey: ['search', 'tracks', 'all', searchTerm],
    queryFn: () => fetchSearchTracks(searchTerm),
    enabled: searchCapable && facetFiltered && Boolean(searchTerm),
    staleTime: 30_000,
  });
  const visibleTracks = useMemo(() => {
    if (!needle) return tracks;
    const searched = facetFiltered
      ? (completeSearch.data ?? [])
      : (searchResults.data?.pages ?? []).flatMap((page) => page.tracks);
    return searched.filter((track) => trackMatchesFacets(track, genreId, codec));
  }, [tracks, needle, facetFiltered, completeSearch.data, searchResults.data, genreId, codec]);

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
    if (!node || needle || !feed.hasNextPage || feed.isFetchingNextPage) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) void feed.fetchNextPage();
    }, { rootMargin: '400px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [needle, feed.hasNextPage, feed.isFetchingNextPage, feed.fetchNextPage]);

  const filtered = Boolean(genreId || codec || needle);
  const canPlay = visibleTracks.length > 0;
  const activeError = needle
    ? facetFiltered
      ? completeSearch.error
      : searchResults.error
    : feed.error;
  const activeLoading = needle
    ? facetFiltered
      ? completeSearch.isPending
      : searchResults.isPending
    : feed.isPending;
  const activeHasNextPage = needle
    ? facetFiltered
      ? false
      : Boolean(searchResults.hasNextPage)
    : Boolean(feed.hasNextPage);
  const activeEmpty =
    visibleTracks.length === 0 &&
    !activeLoading &&
    !activeHasNextPage &&
    (needle
      ? facetFiltered
        ? completeSearch.isSuccess
        : searchResults.isSuccess && !searchResults.isFetchingNextPage
      : feed.isSuccess && !feed.isFetchingNextPage && !feed.hasNextPage);

  const clearFilters = (): void => {
    setGenreId('');
    setCodec('');
    setQuery('');
  };

  const resolveQueueTracks = async (): Promise<Track[]> => {
    if (needle) {
      if (!searchCapable) return [];
      const searched = facetFiltered
        ? await queryClient.fetchQuery({
            queryKey: ['search', 'tracks', 'all', searchTerm],
            queryFn: () => fetchSearchTracks(searchTerm),
            staleTime: 30_000,
          })
        : await fetchSearchTracks(searchTerm);
      return searched.filter((track) => trackMatchesFacets(track, genreId, codec));
    }
    if (!genreId && !codec) return fetchLibraryTracksFiltered({});
    return fetchLibraryTracksFiltered({ genreId: genreId || undefined, codec: codec || undefined });
  };

  const playAll = async (): Promise<void> => {
    if (!canPlay) return;
    try {
      const list = await resolveQueueTracks();
      if (list.length === 0) return;
      playQueue(list, 0, 'All tracks');
    } catch (error) {
      showToast(errorMessage(error instanceof Error ? error.message : null), { persistent: true });
    }
  };

  const shuffleAll = async (): Promise<void> => {
    if (!canPlay) return;
    try {
      const list = await resolveQueueTracks();
      if (list.length === 0) return;
      playQueue(list, 0, 'Shuffled library', { shuffleStart: true });
    } catch (error) {
      showToast(errorMessage(error instanceof Error ? error.message : null), { persistent: true });
    }
  };

  const playRow = (track: Track): void => {
    void (async () => {
      try {
        const list = await resolveQueueTracks();
        const index = list.findIndex((entry) => entry.id === track.id);
        if (index < 0) return;
        playQueue(list, index, 'All tracks');
      } catch (error) {
        showToast(errorMessage(error instanceof Error ? error.message : null), { persistent: true });
      }
    })();
  };

  return (
    <div className="route">
      <PageHeader
        title="All tracks"
        eyebrow={
          <>
            <span className="num">LIBRARY</span>
            {stats.data ? ` · ${plural(stats.data.trackCount, 'track')}` : null}
          </>
        }
        facts={
          stats.data ? (
            <>
              <span className="t-numeric-md">{plural(stats.data.trackCount, 'track')}</span>
              <span className="dot" aria-hidden="true" />
              <span className="t-numeric-md">{plural(stats.data.albumCount, 'album')}</span>
              <span className="dot" aria-hidden="true" />
              <span className="t-numeric-md">{formatBytes(stats.data.totalFileSizeBytes)}</span>
            </>
          ) : undefined
        }
        actions={
          <>
            <Button
              variant="secondary"
              icon={<Shuffle className="icon-sm" aria-hidden />}
              disabled={!canPlay}
              onClick={() => void shuffleAll()}
            >
              Shuffle
            </Button>
            <Button
              variant="primary"
              icon={<Play className="icon-sm ic-fill" aria-hidden />}
              disabled={!canPlay}
              onClick={() => void playAll()}
            >
              Play all
            </Button>
          </>
        }
      />

      <div className="toolbar trk-toolbar">
        <div className="search-inline trk-search">
          <Search className="icon-sm" aria-hidden />
          <input
            type="search"
            aria-label="Filter tracks"
            placeholder="Filter tracks…"
            value={query}
            disabled={!searchCapable}
            data-search-input
            onKeyDown={(event) => {
              if (event.key === 'Escape' && query.length > 0) {
                event.preventDefault();
                event.stopPropagation();
                setQuery('');
              }
            }}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query ? (
            <button
              type="button"
              className="trk-search-clear"
              aria-label="Clear search"
              onClick={() => setQuery('')}
            >
              <X className="icon-sm" aria-hidden />
            </button>
          ) : null}
        </div>
        <div className="chips trk-genres" role="group" aria-label="Genres">
          <button
            type="button"
            className={cx('chip', genreId === '' && 'on')}
            aria-pressed={genreId === ''}
            onClick={() => setGenreId('')}
          >
            All genres
          </button>
          {(genres.data?.items ?? []).map((genre) => (
            <button
              key={genre.id}
              type="button"
              className={cx('chip', genreId === genre.id && 'on')}
              aria-pressed={genreId === genre.id}
              onClick={() => setGenreId(genre.id)}
            >
              {genre.name}
            </button>
          ))}
        </div>
        <span className="push" aria-hidden="true" />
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
        <div className="density-toggle" role="group" aria-label="Row density">
          <button
            type="button"
            className={cx(density === 'comfortable' && 'on')}
            aria-pressed={density === 'comfortable'}
            onClick={() => setDensity('comfortable')}
          >
            <List className="ic" aria-hidden />
            Comfortable
          </button>
          <button
            type="button"
            className={cx(density === 'compact' && 'on')}
            aria-pressed={density === 'compact'}
            onClick={() => setDensity('compact')}
          >
            <ListVideo className="ic" aria-hidden />
            Compact
          </button>
        </div>
      </div>

      {activeError ? (
        <ErrorBanner
          message={errorMessage(activeError instanceof Error ? activeError.message : null)}
          onRetry={() => {
            if (needle) {
              if (facetFiltered) void completeSearch.refetch();
              else void searchResults.refetch();
            } else {
              void feed.refetch();
            }
          }}
        />
      ) : null}

      {activeLoading ? <SkeletonRows count={12} /> : null}

      {activeEmpty ? (
        filtered ? (
          <EmptyState
            icon={<ListMusic className="icon-xl" aria-hidden />}
            title="No matches"
            action={
              <Button variant="secondary" onClick={clearFilters}>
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

      {visibleTracks.length > 0 ? (
        <TrackTable
          tracks={visibleTracks}
          contextLabel="All tracks"
          label="All tracks"
          onPlayTrack={playRow}
        />
      ) : null}

      {needle && !facetFiltered && searchResults.hasNextPage ? (
        <div className="load-more">
          <Button
            loading={searchResults.isFetchingNextPage}
            onClick={() => void searchResults.fetchNextPage()}
          >
            Load more
          </Button>
        </div>
      ) : null}

      {!needle && feed.hasNextPage ? (
        <div className="load-sentinel" ref={sentinel}>
          {feed.isFetchingNextPage ? (
            <span className="t-numeric-md dim">{formatCount(tracks.length)} loaded</span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
