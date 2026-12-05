import { useMemo, useState, type ReactNode } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import type { Track } from '@berrydisco/contracts';
import { get, newIdempotencyKey, request, queryString, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { Artwork } from './Artwork';
import { Button, EmptyState, ErrorBanner, Modal, SkeletonRows } from './ui';
import { useUi } from '../store/ui';

export function AddTracksDialog({
  playlistId,
  playlistName,
  onClose,
}: {
  playlistId: string;
  playlistName: string;
  onClose: () => void;
}): ReactNode {
  const queryClient = useQueryClient();
  const showToast = useUi((state) => state.showToast);
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const tracks = useInfiniteQuery({
    queryKey: ['tracks', 'picker'],
    queryFn: ({ pageParam }) =>
      get<Page<Track>>(
        `/tracks${queryString({ limit: 100, sort: 'title', cursor: pageParam || undefined })}`,
      ),
    initialPageParam: '',
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    staleTime: 30_000,
  });

  const filtered = useMemo(() => {
    const list = tracks.data?.pages.flatMap((page) => page.items) ?? [];
    const needle = filter.trim().toLowerCase();
    if (!needle) return list;
    return list.filter(
      (track) =>
        track.title.toLowerCase().includes(needle) ||
        track.artists.some((artist) => artist.name.toLowerCase().includes(needle)) ||
        track.albumTitle.toLowerCase().includes(needle),
    );
  }, [filter, tracks.data]);

  const toggle = (id: string): void => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const add = async (): Promise<void> => {
    setError(null);
    if (selected.size === 0) return;
    setBusy(true);
    try {
      await request(
        'POST',
        `/playlists/${playlistId}/items`,
        { trackIds: [...selected] },
        { idempotencyKey: newIdempotencyKey() },
      );
      void queryClient.invalidateQueries({ queryKey: ['playlist-items', playlistId] });
      void queryClient.invalidateQueries({ queryKey: ['playlist', playlistId] });
      void queryClient.invalidateQueries({ queryKey: ['playlists'] });
      showToast('Tracks added');
      onClose();
    } catch (addError) {
      setError(errorMessage(addError instanceof Error ? addError.message : null));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Add to ${playlistName}`}
      onClose={onClose}
      wide
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void add()} loading={busy} disabled={selected.size === 0}>
            Add {selected.size} {selected.size === 1 ? 'track' : 'tracks'}
          </Button>
        </>
      }
    >
      <div className="filter-field">
        <Search className="icon-sm" aria-hidden />
        <input
          aria-label="Filter tracks"
          placeholder="Filter"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
      </div>
      {error ? <ErrorBanner message={error} /> : null}
      {tracks.isPending ? <SkeletonRows count={6} /> : null}
      {tracks.error ? <ErrorBanner message={errorMessage(tracks.error instanceof Error ? tracks.error.message : null)} /> : null}
      {tracks.isSuccess && filtered.length === 0 ? (
        <EmptyState icon={<Search className="icon-xl" aria-hidden />} title="No tracks" />
      ) : null}
      <ul className="picker-list">
        {filtered.map((track) => (
          <li key={track.id}>
            <label className="picker-row">
              <input
                type="checkbox"
                checked={selected.has(track.id)}
                onChange={() => toggle(track.id)}
              />
              <Artwork
                title={track.title}
                seed={track.albumId}
                trackId={track.id}
                hasCover={track.hasCover}
                size="thumb"
              />
              <span className="picker-main">
                <span className="picker-title">{track.title}</span>
                <span className="picker-sub">
                  {track.artists.map((artist) => artist.name).join(', ') || track.albumArtistName}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {tracks.hasNextPage ? (
        <div className="load-more">
          <Button loading={tracks.isFetchingNextPage} onClick={() => void tracks.fetchNextPage()}>
            Load more
          </Button>
        </div>
      ) : null}
    </Modal>
  );
}
