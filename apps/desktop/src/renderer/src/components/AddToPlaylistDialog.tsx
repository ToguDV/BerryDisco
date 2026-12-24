import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ListMusic } from 'lucide-react';
import type { Playlist } from '@berrydisco/contracts';
import { get, newIdempotencyKey, queryString, request, type Page } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { invalidatePlaylistQueries } from '../lib/query-invalidation';
import { useUi } from '../store/ui';
import { Button, EmptyState, ErrorBanner, Field, Modal, SkeletonRows } from './ui';

export interface AddToPlaylistDialogProps {
  trackIds: readonly string[];
  onClose: () => void;
}

/**
 * Add one or more selected tracks to a manual playlist. Smart playlists compute membership
 * from rules and reject item mutation, so only manual playlists are offered.
 */
export function AddToPlaylistDialog({
  trackIds,
  onClose,
}: AddToPlaylistDialogProps): ReactNode {
  const queryClient = useQueryClient();
  const showToast = useUi((state) => state.showToast);
  const [playlistId, setPlaylistId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const playlists = useQuery({
    queryKey: ['playlists', 'manual'],
    queryFn: () => get<Page<Playlist>>(`/playlists${queryString({ limit: 200, sort: 'title' })}`),
    staleTime: 60_000,
  });

  const manual = (playlists.data?.items ?? []).filter((playlist) => !playlist.isSmart);
  const selected = manual.some((playlist) => playlist.id === playlistId) ? playlistId : '';

  const add = async (): Promise<void> => {
    setError(null);
    if (!selected || trackIds.length === 0) return;
    setBusy(true);
    try {
      await request(
        'POST',
        `/playlists/${selected}/items`,
        { trackIds: [...trackIds] },
        { idempotencyKey: newIdempotencyKey() },
      );
      invalidatePlaylistQueries(queryClient, selected);
      showToast('Added to playlist');
      onClose();
    } catch (addError) {
      setError(errorMessage(addError instanceof Error ? addError.message : null));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Add to playlist"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!selected || trackIds.length === 0}
            onClick={() => void add()}
          >
            Add
          </Button>
        </>
      }
    >
      {playlists.isPending ? <SkeletonRows count={4} /> : null}
      {playlists.error ? (
        <ErrorBanner
          message={errorMessage(playlists.error instanceof Error ? playlists.error.message : null)}
          onRetry={() => void playlists.refetch()}
        />
      ) : null}
      {playlists.isSuccess && manual.length === 0 ? (
        <EmptyState icon={<ListMusic className="icon-xl" aria-hidden />} title="No manual playlists" />
      ) : null}
      {manual.length > 0 ? (
        <Field label="Playlist">
          <select value={selected} onChange={(event) => setPlaylistId(event.target.value)}>
            <option value="">Choose playlist</option>
            {manual.map((playlist) => (
              <option key={playlist.id} value={playlist.id}>
                {playlist.name}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      {error ? <ErrorBanner message={error} /> : null}
    </Modal>
  );
}
