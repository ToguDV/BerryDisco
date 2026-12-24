import type { ReactNode } from 'react';
import { useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { ListMusic, Plus, Sparkles } from 'lucide-react';
import type { Playlist } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { invalidatePlaylistQueries } from '../lib/query-invalidation';
import { plural } from '../lib/format';
import { Artwork } from '../components/Artwork';
import { PatternPlaylistDialog } from '../components/PatternPlaylistDialog';
import { PlaylistDialog } from '../components/PlaylistDialog';
import { Button, EmptyState, ErrorBanner, PageHeader, SkeletonRows } from '../components/ui';

function PlaylistCoverStack({ playlist }: { playlist: Playlist }): ReactNode {
  const covers = playlist.coverTrackIds.slice(0, 3);
  return (
    <div className="pl-stack">
      {covers.length > 0 ? (
        covers.map((trackId, index) => (
          <Artwork
            key={`${trackId}-${index}`}
            title={playlist.name}
            seed={trackId}
            trackId={trackId}
            hasCover
            size="fill"
          />
        ))
      ) : (
        <Artwork title={playlist.name} seed={playlist.id} size="fill" />
      )}
      {playlist.isSmart ? (
        <span className="smart-ico" aria-hidden>
          <Sparkles className="ic-xs" />
        </span>
      ) : null}
    </div>
  );
}

export function PlaylistsPage(): ReactNode {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [patternCreating, setPatternCreating] = useState(false);
  const playlists = useInfiniteQuery({
    queryKey: ['playlists', 'page'],
    queryFn: ({ pageParam }) =>
      get<Page<Playlist>>(
        `/playlists${queryString({ limit: 60, sort: 'title', cursor: pageParam || undefined })}`,
      ),
    initialPageParam: '',
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    staleTime: 60_000,
  });
  const items = playlists.data?.pages.flatMap((page) => page.items) ?? [];
  const manualCount = items.filter((playlist) => !playlist.isSmart).length;
  const smartCount = items.filter((playlist) => playlist.isSmart).length;

  return (
    <div className="route">
      <PageHeader
        title="Playlists"
        eyebrow={
          <>
            <span className="num">LIBRARY</span>
            {playlists.data ? ` · ${plural(items.length, 'playlist')}` : ''}
          </>
        }
        facts={
          items.length > 0 ? (
            <>
              <span className="t-numeric-md">{plural(items.length, 'playlist')}</span>
              <span className="dot" aria-hidden />
              <span className="t-numeric-md">{manualCount} manual</span>
              <span className="dot" aria-hidden />
              <span className="t-numeric-md">{smartCount} smart</span>
            </>
          ) : undefined
        }
        actions={
          <>
            <Button variant="secondary" onClick={() => setPatternCreating(true)}>
              From pattern
            </Button>
            <Button
              variant="primary"
              icon={<Plus className="icon" aria-hidden />}
              onClick={() => setCreating(true)}
            >
              New playlist
            </Button>
          </>
        }
      />
      {playlists.error ? (
        <ErrorBanner
          message={errorMessage(playlists.error instanceof Error ? playlists.error.message : null)}
          onRetry={() => void playlists.refetch()}
        />
      ) : null}
      {playlists.isPending ? <SkeletonRows count={6} variant="card" /> : null}
      {playlists.isSuccess && items.length === 0 ? (
        <EmptyState
          icon={<ListMusic className="icon-xl" aria-hidden />}
          title="No playlists"
          action={
            <Button variant="primary" onClick={() => setCreating(true)}>
              New playlist
            </Button>
          }
        />
      ) : null}
      {items.length > 0 ? (
        <div className="playlist-grid">
          {items.map((playlist) => (
            <article className="pl-card" key={playlist.id}>
              <Link
                to={`/playlists/${playlist.id}`}
                className="pl-card-link"
              >
                <span className="sr-only">Open</span>{' '}
                <PlaylistCoverStack playlist={playlist} />
                <h3>{playlist.name}</h3>
                <p>
                  {plural(playlist.itemCount, 'track')} · {playlist.isSmart ? 'Smart' : 'Manual'}
                </p>
              </Link>
            </article>
          ))}
          <button type="button" className="pl-new" onClick={() => setCreating(true)}>
            <Plus className="ic" aria-hidden />
            <span>New playlist</span>
          </button>
        </div>
      ) : null}
      {playlists.hasNextPage ? (
        <div className="load-more">
          <Button loading={playlists.isFetchingNextPage} onClick={() => void playlists.fetchNextPage()}>
            Load more
          </Button>
        </div>
      ) : null}
      {creating ? (
        <PlaylistDialog
          onClose={() => setCreating(false)}
          onSaved={(playlist) => {
            setCreating(false);
            invalidatePlaylistQueries(queryClient, playlist.id);
            navigate(`/playlists/${playlist.id}`);
          }}
        />
      ) : null}
      {patternCreating ? (
        <PatternPlaylistDialog
          onClose={() => setPatternCreating(false)}
          onSaved={(playlist) => {
            setPatternCreating(false);
            invalidatePlaylistQueries(queryClient, playlist.id);
            navigate(`/playlists/${playlist.id}`);
          }}
        />
      ) : null}
    </div>
  );
}
