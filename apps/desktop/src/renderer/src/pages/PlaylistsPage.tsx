import type { ReactNode } from 'react';
import { useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { ListMusic, Plus } from 'lucide-react';
import type { Playlist } from '@berrydisco/contracts';
import { get, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatDuration, plural } from '../lib/format';
import { PatternPlaylistDialog } from '../components/PatternPlaylistDialog';
import { PlaylistDialog } from '../components/PlaylistDialog';
import { Button, EmptyState, ErrorBanner, PageHeader, SkeletonRows } from '../components/ui';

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

  return (
    <div className="route">
      <PageHeader
        title="Playlists"
        actions={
          <>
            <Button variant="secondary" onClick={() => setPatternCreating(true)}>
              From pattern
            </Button>
            <Button variant="primary" icon={<Plus className="icon" aria-hidden />} onClick={() => setCreating(true)}>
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
      {playlists.isPending ? <SkeletonRows count={8} /> : null}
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
        <ul className="entity-list">
          {items.map((playlist) => (
            <li key={playlist.id}>
              <Link to={`/playlists/${playlist.id}`} className="entity-row">
                <span className="entity-main">
                  <span className="entity-title">{playlist.name}</span>
                  <span className="entity-sub t-numeric-md">
                    {playlist.isSmart ? 'Smart · ' : ''}
                    {plural(playlist.itemCount, 'track')} · {formatDuration(playlist.durationMs)}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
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
            void queryClient.invalidateQueries({ queryKey: ['playlists'] });
            navigate(`/playlists/${playlist.id}`);
          }}
        />
      ) : null}
      {patternCreating ? (
        <PatternPlaylistDialog
          onClose={() => setPatternCreating(false)}
          onSaved={(playlist) => {
            setPatternCreating(false);
            void queryClient.invalidateQueries({ queryKey: ['playlists'] });
            navigate(`/playlists/${playlist.id}`);
          }}
        />
      ) : null}
    </div>
  );
}
