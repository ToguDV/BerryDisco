/**
 * The download list, as a screen consumes it.
 *
 * TanStack owns the read (`/downloads` in the query cache is `controller.list()`), and every
 * action is a mutation that refetches once — the list is small and the store is the truth, so
 * there is no optimistic row to reconcile. `busy` is the one ephemeral flag: it disables the
 * row's action while its own write is in flight.
 */

import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';

import { failureOf, type ApiFailure } from '@/core/errors/apiFailure';

import type { DownloadRecord } from '../domain/downloadTask';
import type { DownloadsController } from './downloadsRuntime';

export type DownloadsQuery = {
  rows: readonly DownloadRecord[];
  loading: boolean;
  failure: ApiFailure | null;
  busy: boolean;
  refresh: () => void;
  keepOffline: (tracks: Parameters<DownloadsController['keepOffline']>[0]) => Promise<void>;
  retryFailed: () => Promise<void>;
  remove: (trackId: string) => Promise<void>;
  removeAlbum: (albumId: string) => Promise<void>;
};

const downloadsKey = ['downloads', 'list'] as const;

export function useDownloads(controller: DownloadsController): DownloadsQuery {
  const query = useQuery<DownloadRecord[], ApiFailure>({
    queryKey: downloadsKey,
    queryFn: () => controller.list(),
  });
  const [busy, setBusy] = useState(false);

  const run = useCallback(
    async (action: () => Promise<unknown>) => {
      setBusy(true);
      try {
        await action();
      } finally {
        setBusy(false);
        await query.refetch();
      }
    },
    [query],
  );

  return {
    rows: query.data ?? [],
    loading: query.isPending,
    failure: query.error ? failureOf(query.error) : null,
    busy,
    refresh: () => void query.refetch(),
    keepOffline: (tracks) => run(() => controller.keepOffline(tracks)),
    retryFailed: () => run(() => controller.retryFailed()),
    remove: (trackId) => run(() => controller.remove(trackId)),
    removeAlbum: (albumId) => run(() => controller.removeAlbum(albumId)),
  };
}
