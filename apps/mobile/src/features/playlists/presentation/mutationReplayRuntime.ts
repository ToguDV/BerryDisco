import { useEffect } from 'react';
import { AppState } from 'react-native';
import { create } from 'zustand';

import type { ReplayOutcome } from '../data/mutationReplay';
import { mutationReplay } from '../data/playlistService';

/** The one thing this lifecycle needs from the replay service; a test passes a counter. */
export type MutationReplayPort = {
  replay: () => Promise<ReplayOutcome>;
  pendingCount: () => Promise<number>;
  /** Drops every queued row (session end). Optional so a bare test double stays valid. */
  clear?: () => Promise<void>;
};

type ReplayRuntimeState = {
  /** Operations waiting for the server to acknowledge them. */
  pending: number;
  /** What the last attempt did; null before the first one. */
  lastOutcome: ReplayOutcome | null;
  setPending: (pending: number) => void;
  setOutcome: (outcome: ReplayOutcome) => void;
};

/**
 * The queue's visible state. `pending` is what makes the queue honest (DESIGN.md P6): a queued
 * edit is on screen in Settings until the server acknowledged it, instead of being a silent write
 * nobody can see.
 */
export const useMutationReplayRuntime = create<ReplayRuntimeState>((set) => ({
  pending: 0,
  lastOutcome: null,
  setPending: (pending) => set({ pending }),
  setOutcome: (lastOutcome) => set({ lastOutcome }),
}));

/**
 * Session end: the queued edits name the old server's playlists, so they go with the session
 * (the root layout calls this beside the upload queue's `cancelAll`). The pending count is
 * zeroed here rather than waiting for the lifecycle's next refresh, which may never come
 * while signed out.
 */
export async function clearQueuedMutations(
  service: MutationReplayPort = mutationReplay,
): Promise<void> {
  await service.clear?.();
  useMutationReplayRuntime.getState().setPending(0);
}

/**
 * Replays the offline playlist queue when the app comes back, and publishes its depth.
 *
 * "On reconnect" is not observable without a connectivity module, and none is a dependency: adding
 * one would be a new dependency decision (AGENTS §3). The two moments that stand for it are the app
 * launching — the queue survives a process kill, so a cold start is the normal reconnect — and the
 * app becoming active after being backgrounded, which is when a phone comes back from a tunnel or
 * a flight. Both triggers call the same `replay()`, and the service's in-flight guard makes the
 * second one harmless rather than a duplicate delivery.
 */
export function useMutationReplayLifecycle(
  enabled = true,
  service: MutationReplayPort = mutationReplay,
): void {
  const setPending = useMutationReplayRuntime((state) => state.setPending);
  const setOutcome = useMutationReplayRuntime((state) => state.setOutcome);

  useEffect(() => {
    let live = true;

    // A database that will not open (a host without the native driver, a corrupt file) must not
    // take the shell down with it: the queue is work in progress, not a reason to fail a launch.
    const refreshPending = async () => {
      try {
        const count = await service.pendingCount();
        if (live) setPending(count);
      } catch {
        if (live) setPending(0);
      }
    };

    const attempt = async () => {
      const result = await service.replay();
      if (!live) return;
      setOutcome(result);
      await refreshPending();
    };

    // A signed-out session has no token, so a replay would only spend a 401 on nothing. The depth
    // is still read, because the row in Settings is the record of work not yet sent.
    if (!enabled) {
      void refreshPending();
      return () => {
        live = false;
      };
    }

    void attempt();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void attempt();
    });
    return () => {
      live = false;
      subscription.remove();
    };
  }, [enabled, service, setPending, setOutcome]);
}
