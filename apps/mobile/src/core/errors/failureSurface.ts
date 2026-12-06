import { create } from 'zustand';

import { failureMessage, type ApiFailure } from './apiFailure';

type Key = string;

function keyOf(failure: ApiFailure): Key {
  return failure.kind === 'server'
    ? `server:${failure.status}:${failure.code ?? 'null'}`
    : `${failure.kind}:${failureMessage(failure)}`;
}

type FailureSurfaceState = {
  failure: ApiFailure | null;
  /**
   * Shows the newest failure once. An identical failure (same kind, status and code) is a
   * repeat of the one already on screen, and a banner that redraws itself on every poll is
   * noise: `DESIGN.md` §1.1 R4.
   */
  show: (failure: ApiFailure) => void;
  dismiss: () => void;
  /** Session boundaries clear it: a 401 from the old server is not a failure on the new one. */
  clear: () => void;
};

/** The single app-wide failure surface (one banner, at most one failure). */
export const useFailureSurface = create<FailureSurfaceState>((set, get) => ({
  failure: null,
  show: (failure) => {
    const current = get().failure;
    if (current && keyOf(current) === keyOf(failure)) return;
    set({ failure });
  },
  dismiss: () => set({ failure: null }),
  clear: () => set({ failure: null }),
}));
