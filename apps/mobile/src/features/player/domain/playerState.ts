import type { Track } from '@/features/library/domain/entities';

/**
 * Where the player is, as one immutable value.
 *
 * It is the whole player: the queue, the cursor in it, the transport phase and the two numbers
 * a transport needs. Nothing here is derived from the audio module's own types, so the state
 * machine is testable without a device.
 */
export type PlayerPhase = 'idle' | 'loading' | 'buffering' | 'playing' | 'paused' | 'failed';

export type PlayerState = {
  /** The queue in play order. Linear: it plays in order and stops (shuffle/repeat are M3). */
  queue: Track[];
  index: number;
  phase: PlayerPhase;
  /** Elapsed position reported by the engine, milliseconds. */
  positionMs: number;
  /** The server's `durationMs` is authoritative; the engine only fills in a missing one. */
  durationMs: number;
  /** What the queue was started from (album, playlist, …), for "Playing from X". */
  context: string | null;
  /** One line, at most twelve words, or null. */
  failureMessage: string | null;
};

export const idlePlayer: PlayerState = {
  queue: [],
  index: 0,
  phase: 'idle',
  positionMs: 0,
  durationMs: 0,
  context: null,
  failureMessage: null,
};

export function currentTrack(state: PlayerState): Track | null {
  if (state.index < 0 || state.index >= state.queue.length) return null;
  return state.queue[state.index] ?? null;
}

export const playerSelectors = {
  current: currentTrack,
  isPlaying: (state: PlayerState) => state.phase === 'playing',
  isLoading: (state: PlayerState) => state.phase === 'loading' || state.phase === 'buffering',
  hasFailed: (state: PlayerState) => state.phase === 'failed',
  hasNext: (state: PlayerState) => state.index + 1 < state.queue.length,
  hasPrevious: (state: PlayerState) => currentTrack(state) !== null,
  progress: (state: PlayerState) =>
    state.durationMs <= 0 ? 0 : Math.min(1, Math.max(0, state.positionMs / state.durationMs)),
};

export function copyPlayer(
  state: PlayerState,
  changes: Partial<PlayerState> & { clearContext?: boolean; clearFailure?: boolean },
): PlayerState {
  return {
    queue: changes.queue ?? state.queue,
    index: changes.index ?? state.index,
    phase: changes.phase ?? state.phase,
    positionMs: changes.positionMs ?? state.positionMs,
    durationMs: changes.durationMs ?? state.durationMs,
    context: changes.clearContext ? null : (changes.context ?? state.context),
    failureMessage: changes.clearFailure ? null : (changes.failureMessage ?? state.failureMessage),
  };
}

/** The comparison the Flutter ValueNotifier used: no notify when nothing observable changed. */
export function samePlayerState(a: PlayerState, b: PlayerState): boolean {
  return (
    a.index === b.index &&
    a.phase === b.phase &&
    a.positionMs === b.positionMs &&
    a.durationMs === b.durationMs &&
    a.context === b.context &&
    a.failureMessage === b.failureMessage &&
    a.queue.length === b.queue.length &&
    (currentTrack(a)?.id ?? '') === (currentTrack(b)?.id ?? '')
  );
}
