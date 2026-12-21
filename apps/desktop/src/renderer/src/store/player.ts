import { create } from 'zustand';
import type { RecommendationReason, Track } from '@berrydisco/contracts';

export type RepeatMode = 'off' | 'all' | 'one';

export interface PlayQueueOptions {
  /** Playhead to apply once the stream metadata loads (multi-device resume). */
  startMs?: number;
  /** Per-track recommendation reason, shown in the queue while this queue plays. */
  reasons?: ReadonlyMap<string, RecommendationReason>;
}

/** The part of the player bar's `<audio>` element transport commands need. */
export interface PlayerAudioElement {
  currentTime: number;
}

let playerAudio: PlayerAudioElement | null = null;

/**
 * Registers the element the player bar owns so `previous()` can restart the stream past
 * three seconds no matter which path invoked it (button, shortcut or MediaSession).
 */
export function registerPlayerAudio(audio: PlayerAudioElement | null): void {
  playerAudio = audio;
}

interface PlayerState {
  queue: Track[];
  index: number;
  isPlaying: boolean;
  currentMs: number;
  durationMs: number;
  volume: number;
  contextLabel: string;
  error: string | null;
  repeatMode: RepeatMode;
  shuffle: boolean;
  /**
   * Queue positions in play order while shuffle is on (`null` = linear queue order).
   * Positions, not track ids, so a track queued twice still has two distinct slots;
   * every queue mutation remaps them (see the helpers below).
   */
  shuffleOrder: number[] | null;
  /** Recommendation reason by track id for the current queue; pruned with the queue. */
  reasons: Readonly<Record<string, RecommendationReason>>;
  /** One-shot seek the player bar applies when the incoming stream's metadata arrives. */
  pendingSeekMs: number | null;
  playQueue: (tracks: Track[], startIndex: number, contextLabel: string, options?: PlayQueueOptions) => void;
  toggle: () => void;
  setPlaying: (playing: boolean) => void;
  next: () => void;
  previous: () => void;
  /** Automatic advance when a track ends: repeat-one restarts, repeat-all wraps, off stops. */
  trackEnded: () => void;
  cycleRepeat: () => void;
  setShuffle: (enabled: boolean, rng?: () => number) => void;
  seek: (ms: number) => void;
  clearPendingSeek: () => void;
  setProgress: (ms: number, durationMs: number) => void;
  setVolume: (volume: number) => void;
  setError: (error: string | null) => void;
  addToQueue: (track: Track) => void;
  updateTrack: (track: Track) => void;
  /** Drops the given tracks from the queue; a deleted track must not stay playable. */
  removeTracks: (ids: readonly string[]) => void;
  playNext: (track: Track) => void;
  removeAt: (index: number) => void;
  move: (from: number, to: number) => void;
  clearQueue: () => void;
}

export function currentTrack(state: Pick<PlayerState, 'queue' | 'index'>): Track | null {
  return state.queue[state.index] ?? null;
}

/**
 * The shuffle permutation for a queue: the starting slot first, the rest Fisher–Yates shuffled
 * with the injected `rng`. The current track never moves when shuffle is switched on, and the
 * order is a permutation of every slot, so `previous` walks back through exactly what played.
 */
export function buildShuffleOrder(length: number, startIndex: number, rng: () => number): number[] {
  if (length <= 0) return [];
  const start = Math.max(0, Math.min(startIndex, length - 1));
  const rest: number[] = [];
  for (let position = 0; position < length; position += 1) {
    if (position !== start) rest.push(position);
  }
  for (let i = rest.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const a = rest[i] ?? 0;
    const b = rest[j] ?? 0;
    rest[i] = b;
    rest[j] = a;
  }
  return [start, ...rest];
}

type OrderState = Pick<PlayerState, 'queue' | 'index' | 'shuffleOrder' | 'repeatMode'>;

/** The slot after (or before) `index` in the effective play order; `null` at the edge. */
function stepInOrder(state: OrderState, direction: 1 | -1, wrap: boolean): number | null {
  const order = state.shuffleOrder;
  if (!order || order.length === 0) {
    const candidate = state.index + direction;
    if (candidate >= 0 && candidate < state.queue.length) return candidate;
    if (wrap && state.queue.length > 0) return direction === 1 ? 0 : state.queue.length - 1;
    return null;
  }
  const position = order.indexOf(state.index);
  if (position < 0) return null;
  const candidate = position + direction;
  if (candidate >= 0 && candidate < order.length) return order[candidate] ?? null;
  if (wrap) return direction === 1 ? (order[0] ?? null) : (order[order.length - 1] ?? null);
  return null;
}

function orderAfterRemoval(order: number[] | null, removed: ReadonlySet<number>): number[] | null {
  if (!order) return null;
  return order
    .filter((position) => !removed.has(position))
    .map((position) => position - [...removed].filter((entry) => entry < position).length);
}

function orderAfterInsert(order: number[] | null, insertAt: number, afterCurrent: number): number[] | null {
  if (!order) return null;
  const shifted = order.map((position) => (position >= insertAt ? position + 1 : position));
  const currentSlot = shifted.indexOf(afterCurrent >= insertAt ? afterCurrent + 1 : afterCurrent);
  shifted.splice(currentSlot + 1, 0, insertAt);
  return shifted;
}

function orderAfterMove(order: number[] | null, from: number, to: number): number[] | null {
  if (!order || from === to) return order;
  const remap = (position: number): number => {
    if (position === from) return to;
    if (from < to && position > from && position <= to) return position - 1;
    if (to < from && position >= to && position < from) return position + 1;
    return position;
  };
  return order.map(remap);
}

function pruneReasons(
  reasons: Readonly<Record<string, RecommendationReason>>,
  removedIds: ReadonlySet<string>,
): Readonly<Record<string, RecommendationReason>> {
  const kept: Record<string, RecommendationReason> = {};
  for (const [id, reason] of Object.entries(reasons)) {
    if (!removedIds.has(id)) kept[id] = reason;
  }
  return kept;
}

export const usePlayer = create<PlayerState>((set, get) => {
  const goTo = (index: number): void => {
    const track = get().queue[index];
    set({
      index,
      currentMs: 0,
      durationMs: track?.durationMs ?? 0,
      isPlaying: true,
      error: null,
      pendingSeekMs: null,
    });
  };

  const stopAtEnd = (): void => {
    const state = get();
    set({ isPlaying: false, currentMs: state.durationMs, pendingSeekMs: null });
  };

  return {
    queue: [],
    index: 0,
    isPlaying: false,
    currentMs: 0,
    durationMs: 0,
    volume: 0.8,
    contextLabel: '',
    error: null,
    repeatMode: 'off',
    shuffle: false,
    shuffleOrder: null,
    reasons: {},
    pendingSeekMs: null,

    playQueue: (tracks, startIndex, contextLabel, options) => {
      if (tracks.length === 0) return;
      const state = get();
      const index = Math.max(0, Math.min(startIndex, tracks.length - 1));
      const track = tracks[index];
      set({
        queue: tracks,
        index,
        isPlaying: true,
        currentMs: options?.startMs ?? 0,
        durationMs: track?.durationMs ?? 0,
        contextLabel,
        error: null,
        shuffleOrder: state.shuffle ? buildShuffleOrder(tracks.length, index, Math.random) : null,
        reasons: options?.reasons ? Object.fromEntries(options.reasons) : {},
        pendingSeekMs: options?.startMs ?? null,
      });
    },

    toggle: () => {
      const state = get();
      if (!currentTrack(state)) return;
      set({ isPlaying: !state.isPlaying });
    },

    setPlaying: (playing) => set({ isPlaying: playing }),

    next: () => {
      const state = get();
      if (state.queue.length === 0) return;
      const target = stepInOrder(state, 1, state.repeatMode === 'all');
      if (target === null) {
        stopAtEnd();
        return;
      }
      goTo(target);
    },

    previous: () => {
      const state = get();
      const audio = playerAudio;
      const positionMs =
        audio && Number.isFinite(audio.currentTime) ? audio.currentTime * 1000 : state.currentMs;
      if (positionMs > 3_000) {
        if (audio) audio.currentTime = 0;
        set({ currentMs: 0, pendingSeekMs: null });
        return;
      }
      const target = stepInOrder(state, -1, false);
      if (target === null) {
        if (audio) audio.currentTime = 0;
        set({ currentMs: 0, pendingSeekMs: null });
        return;
      }
      goTo(target);
    },

    trackEnded: () => {
      const state = get();
      if (state.queue.length === 0) return;
      if (state.repeatMode === 'one') {
        set({ currentMs: 0, isPlaying: true, error: null, pendingSeekMs: null });
        return;
      }
      const target = stepInOrder(state, 1, state.repeatMode === 'all');
      if (target === null) {
        stopAtEnd();
        return;
      }
      goTo(target);
    },

    cycleRepeat: () => {
      const mode = get().repeatMode;
      set({ repeatMode: mode === 'off' ? 'all' : mode === 'all' ? 'one' : 'off' });
    },

    setShuffle: (enabled, rng = Math.random) => {
      const state = get();
      if (!enabled) {
        set({ shuffle: false, shuffleOrder: null });
        return;
      }
      set({
        shuffle: true,
        shuffleOrder: buildShuffleOrder(state.queue.length, state.index, rng),
      });
    },

    seek: (ms) => set({ currentMs: Math.max(0, ms), pendingSeekMs: null }),

    clearPendingSeek: () => set({ pendingSeekMs: null }),

    setProgress: (ms, durationMs) => set({ currentMs: ms, durationMs }),

    setVolume: (volume) => set({ volume: Math.max(0, Math.min(1, volume)) }),

    setError: (error) => set({ error }),

    updateTrack: (track) => {
      const state = get();
      if (!state.queue.some((entry) => entry.id === track.id)) return;
      set({
        queue: state.queue.map((entry) => (entry.id === track.id ? track : entry)),
        durationMs:
          state.queue[state.index]?.id === track.id ? track.durationMs : state.durationMs,
      });
    },

    addToQueue: (track) => {
      const state = get();
      if (state.queue.length === 0) {
        set({
          queue: [track],
          index: 0,
          currentMs: 0,
          durationMs: track.durationMs,
          isPlaying: state.isPlaying,
          contextLabel: '',
          shuffleOrder: state.shuffle ? [0] : null,
          reasons: {},
          pendingSeekMs: null,
        });
        return;
      }
      set({
        queue: [...state.queue, track],
        shuffleOrder: state.shuffleOrder ? [...state.shuffleOrder, state.queue.length] : null,
      });
    },

    removeTracks: (ids) => {
      const state = get();
      const removed = new Set(ids);
      if (!state.queue.some((entry) => removed.has(entry.id))) return;
      const removedPositions = new Set<number>();
      state.queue.forEach((entry, position) => {
        if (removed.has(entry.id)) removedPositions.add(position);
      });
      const currentId = state.queue[state.index]?.id ?? null;
      const queue = state.queue.filter((entry) => !removed.has(entry.id));
      const shuffleOrder = orderAfterRemoval(state.shuffleOrder, removedPositions);
      const reasons = pruneReasons(state.reasons, removed);
      if (queue.length === 0) {
        set({
          queue: [],
          index: 0,
          isPlaying: false,
          currentMs: 0,
          durationMs: 0,
          error: null,
          shuffleOrder: null,
          reasons: {},
          pendingSeekMs: null,
        });
        return;
      }
      // The row under the playhead is deleted: stop on the track that took its place rather than
      // skipping it, and reset the clock so the bar never shows a position from another file.
      if (currentId !== null && removed.has(currentId)) {
        const nextIndex = Math.min(state.index, queue.length - 1);
        set({
          queue,
          index: nextIndex,
          currentMs: 0,
          durationMs: queue[nextIndex]?.durationMs ?? 0,
          shuffleOrder,
          reasons,
          pendingSeekMs: null,
        });
        return;
      }
      const index =
        currentId === null ? 0 : Math.max(0, queue.findIndex((entry) => entry.id === currentId));
      set({ queue, index, shuffleOrder, reasons });
    },

    playNext: (track) => {
      const state = get();
      if (state.queue.length === 0) {
        get().playQueue([track], 0, '');
        return;
      }
      const queue = [...state.queue];
      queue.splice(state.index + 1, 0, track);
      set({ queue, shuffleOrder: orderAfterInsert(state.shuffleOrder, state.index + 1, state.index) });
    },

    removeAt: (index) => {
      const state = get();
      if (index < 0 || index >= state.queue.length) return;
      const queue = state.queue.filter((_, position) => position !== index);
      const shuffleOrder = orderAfterRemoval(state.shuffleOrder, new Set([index]));
      if (queue.length === 0) {
        set({
          queue: [],
          index: 0,
          isPlaying: false,
          currentMs: 0,
          durationMs: 0,
          error: null,
          shuffleOrder: null,
          reasons: {},
          pendingSeekMs: null,
        });
        return;
      }
      let nextIndex = state.index;
      if (index < state.index) nextIndex -= 1;
      if (index === state.index) nextIndex = Math.min(state.index, queue.length - 1);
      const next = queue[nextIndex];
      set({
        queue,
        index: nextIndex,
        currentMs: index === state.index ? 0 : state.currentMs,
        durationMs: index === state.index ? (next?.durationMs ?? 0) : state.durationMs,
        shuffleOrder,
        pendingSeekMs: index === state.index ? null : state.pendingSeekMs,
      });
    },

    move: (from, to) => {
      const state = get();
      if (from === to || from < 0 || to < 0 || from >= state.queue.length || to >= state.queue.length) return;
      const currentId = state.queue[state.index]?.id;
      const queue = [...state.queue];
      const [moved] = queue.splice(from, 1);
      if (!moved) return;
      queue.splice(to, 0, moved);
      const index = currentId ? Math.max(0, queue.findIndex((track) => track.id === currentId)) : 0;
      set({ queue, index, shuffleOrder: orderAfterMove(state.shuffleOrder, from, to) });
    },

    clearQueue: () =>
      set({
        queue: [],
        index: 0,
        isPlaying: false,
        currentMs: 0,
        durationMs: 0,
        error: null,
        contextLabel: '',
        shuffleOrder: null,
        reasons: {},
        pendingSeekMs: null,
      }),
  };
});
