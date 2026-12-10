import type { Track } from '@/features/library/domain/entities';
import { linearOrder, nextInOrder, previousInOrder, type RepeatMode } from './playOrder';

/**
 * Where the player is, as one immutable value.
 *
 * It is the whole player: the queue, the play order over it, the cursor in it, the transport
 * phase, the mode and the numbers a transport needs. Nothing here is derived from the audio
 * module's own types, so the state machine is testable without a device.
 */
export type PlayerPhase = 'idle' | 'loading' | 'buffering' | 'playing' | 'paused' | 'failed';

/** Where another device stopped in the current track, as `GET /server/playback` reports it. */
export type ResumeOffer = {
  positionMs: number;
};

export type PlayerState = {
  /** The queue in library order, which is what the queue panel shows. */
  queue: Track[];
  /** Queue index of the playing row. */
  index: number;
  /** Play order over `queue` indexes: identity, or a seeded permutation (M3 shuffle). */
  order: number[];
  shuffle: boolean;
  repeat: RepeatMode;
  phase: PlayerPhase;
  /** Elapsed position reported by the engine, milliseconds. */
  positionMs: number;
  /** The server's `durationMs` is authoritative; the engine only fills in a missing one. */
  durationMs: number;
  /** What the queue was started from (album, playlist, …), for "Playing from X". */
  context: string | null;
  /** One line, at most twelve words, or null. */
  failureMessage: string | null;
  /** A position another device left in this track, until the user takes it or dismisses it. */
  resume: ResumeOffer | null;
};

export const idlePlayer: PlayerState = {
  queue: [],
  index: 0,
  order: [],
  shuffle: false,
  repeat: 'off',
  phase: 'idle',
  positionMs: 0,
  durationMs: 0,
  context: null,
  failureMessage: null,
  resume: null,
};

export function currentTrack(state: PlayerState): Track | null {
  if (state.index < 0 || state.index >= state.queue.length) return null;
  return state.queue[state.index] ?? null;
}

/** The order position of the playing row, or 0 when the order and the queue disagree. */
export function positionInOrder(state: PlayerState): number {
  const position = state.order.indexOf(state.index);
  return position < 0 ? 0 : position;
}

export const playerSelectors = {
  current: currentTrack,
  isPlaying: (state: PlayerState) => state.phase === 'playing',
  isLoading: (state: PlayerState) => state.phase === 'loading' || state.phase === 'buffering',
  hasFailed: (state: PlayerState) => state.phase === 'failed',
  /** Whether the transport's next button can move: another row in the order, or `repeat: all`. */
  hasNext: (state: PlayerState) =>
    nextInOrder(state.order, state.index) !== null || state.repeat === 'all',
  hasPrevious: (state: PlayerState) =>
    currentTrack(state) !== null && (positionInOrder(state) > 0 || state.positionMs > 0),
  progress: (state: PlayerState) =>
    state.durationMs <= 0 ? 0 : Math.min(1, Math.max(0, state.positionMs / state.durationMs)),
  /** The queue index one step back in the order, for tests and the panel. */
  orderPrevious: (state: PlayerState) => previousInOrder(state.order, state.index),
};

export function copyPlayer(
  state: PlayerState,
  changes: Partial<PlayerState> & {
    clearContext?: boolean;
    clearFailure?: boolean;
    clearResume?: boolean;
  },
): PlayerState {
  return {
    queue: changes.queue ?? state.queue,
    index: changes.index ?? state.index,
    order: changes.order ?? state.order,
    shuffle: changes.shuffle ?? state.shuffle,
    repeat: changes.repeat ?? state.repeat,
    phase: changes.phase ?? state.phase,
    positionMs: changes.positionMs ?? state.positionMs,
    durationMs: changes.durationMs ?? state.durationMs,
    context: changes.clearContext ? null : (changes.context ?? state.context),
    failureMessage: changes.clearFailure ? null : (changes.failureMessage ?? state.failureMessage),
    resume: changes.clearResume ? null : (changes.resume ?? state.resume),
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
    a.shuffle === b.shuffle &&
    a.repeat === b.repeat &&
    a.resume?.positionMs === b.resume?.positionMs &&
    a.order.length === b.order.length &&
    a.order.every((entry, position) => entry === b.order[position]) &&
    a.queue.length === b.queue.length &&
    (currentTrack(a)?.id ?? '') === (currentTrack(b)?.id ?? '')
  );
}

/** A fresh state for a queue whose order is the linear one, modes carried over by `changes`. */
export function queuePlayer(
  queue: Track[],
  index: number,
  changes: Partial<PlayerState> = {},
): PlayerState {
  return {
    ...idlePlayer,
    ...changes,
    queue,
    index,
    order: changes.order ?? linearOrder(queue.length),
    resume: null,
  };
}
