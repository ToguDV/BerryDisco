import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Schema } from '@berrydisco/contracts';
import { newIdempotencyKey, request } from '../lib/api';
import { plural } from '../lib/format';
import { usePlayer } from '../store/player';
import { useUi } from '../store/ui';

export interface DeleteTracksInput {
  trackIds: readonly string[];
  /** `true` unlinks the audio files too; irreversible, so the dialog asks first (`API.md` §8.2). */
  deleteFiles: boolean;
}

/**
 * One removal, however many rows: `POST /tracks/delete` takes the whole selection, so the player
 * queue, the cached pages and the open detail panel are cleaned up exactly once.
 *
 * The client's selection can be stale (a rescan or another device removed a row), and the
 * contract answers those ids in `missing` instead of failing. That answer is a success here: the
 * user asked for those rows to be gone, and they are gone (`ADR-0007`).
 */
export function useDeleteTracks() {
  const queryClient = useQueryClient();

  return useMutation<Schema['TracksDeleteResult'], Error, DeleteTracksInput>({
    mutationFn: (input) =>
      request<Schema['TracksDeleteResult']>(
        'POST',
        '/tracks/delete',
        { trackIds: [...input.trackIds], deleteFiles: input.deleteFiles },
        { idempotencyKey: newIdempotencyKey() },
      ),
    onSuccess: (result, input) => {
      usePlayer.getState().removeTracks(result.deleted);

      // A detail panel whose track no longer exists would keep showing a 404.
      const detailTrackId = useUi.getState().detailTrackId;
      if (detailTrackId !== null && result.deleted.includes(detailTrackId)) {
        useUi.getState().closePanel();
      }

      void queryClient.invalidateQueries({
        predicate: (candidate) =>
          candidate.queryKey[0] !== 'session' && candidate.queryKey[0] !== 'uploads',
      });

      const removed = plural(result.deleted.length, 'track');
      useUi
        .getState()
        .showToast(input.deleteFiles ? `${removed} removed, files deleted` : `${removed} removed`);
    },
  });
}
