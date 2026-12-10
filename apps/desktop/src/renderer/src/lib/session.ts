import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SessionState } from '@berrydisco/contracts';
import { usePlayer } from '../store/player';
import { useUi } from '../store/ui';

export function useSessionState(): SessionState | undefined {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['session'],
    queryFn: () => window.berry.session.get(),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });

  useEffect(() => {
    return window.berry.session.onChange((state) => {
      queryClient.setQueryData(['session'], state);
      if (!state.signedIn) {
        usePlayer.getState().clearQueue();
        useUi.getState().closePanel();
        useUi.getState().dismissToast();
        queryClient.removeQueries({
          predicate: (candidate) => candidate.queryKey[0] !== 'session',
        });
      }
    });
  }, [queryClient]);

  return query.data;
}

export function useMediaBaseUrl(): string | null {
  return useSessionState()?.mediaBaseUrl ?? null;
}

/**
 * The auto-update phase for Settings → Updates: one fetch at mount, then main's pushes.
 * Lives in the ui store (not a query) because pushes arrive outside any component's fetch.
 */
export function useAutoUpdateSync(): void {
  useEffect(() => {
    let live = true;
    void window.berry.autoUpdate
      .get()
      .then((state) => {
        if (live) useUi.getState().setAutoUpdate(state);
      })
      .catch(() => undefined);
    const unsubscribe = window.berry.autoUpdate.onChange((state) => {
      useUi.getState().setAutoUpdate(state);
    });
    return () => {
      live = false;
      unsubscribe();
    };
  }, []);
}
