import { create } from 'zustand';
import type { Track } from '@berrydisco/contracts';

interface PlayerState {
  queue: Track[];
  index: number;
  isPlaying: boolean;
  currentMs: number;
  durationMs: number;
  volume: number;
  contextLabel: string;
  error: string | null;
  playQueue: (tracks: Track[], startIndex: number, contextLabel: string) => void;
  toggle: () => void;
  setPlaying: (playing: boolean) => void;
  next: () => void;
  previous: () => void;
  seek: (ms: number) => void;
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

export const usePlayer = create<PlayerState>((set, get) => ({
  queue: [],
  index: 0,
  isPlaying: false,
  currentMs: 0,
  durationMs: 0,
  volume: 0.8,
  contextLabel: '',
  error: null,

  playQueue: (tracks, startIndex, contextLabel) => {
    if (tracks.length === 0) return;
    const index = Math.max(0, Math.min(startIndex, tracks.length - 1));
    const track = tracks[index];
    set({
      queue: tracks,
      index,
      isPlaying: true,
      currentMs: 0,
      durationMs: track?.durationMs ?? 0,
      contextLabel,
      error: null,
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
    if (state.index + 1 < state.queue.length) {
      const next = state.queue[state.index + 1];
      set({
        index: state.index + 1,
        currentMs: 0,
        durationMs: next?.durationMs ?? 0,
        isPlaying: true,
        error: null,
      });
    } else {
      set({ isPlaying: false, currentMs: state.durationMs });
    }
  },

  previous: () => {
    const state = get();
    if (state.currentMs > 3_000) {
      set({ currentMs: 0 });
      return;
    }
    if (state.index > 0) {
      const previous = state.queue[state.index - 1];
      set({
        index: state.index - 1,
        currentMs: 0,
        durationMs: previous?.durationMs ?? 0,
        isPlaying: true,
        error: null,
      });
    } else {
      set({ currentMs: 0 });
    }
  },

  seek: (ms) => set({ currentMs: Math.max(0, ms) }),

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
      });
      return;
    }
    set({ queue: [...state.queue, track] });
  },

  removeTracks: (ids) => {
    const state = get();
    const removed = new Set(ids);
    if (!state.queue.some((entry) => removed.has(entry.id))) return;
    const currentId = state.queue[state.index]?.id ?? null;
    const queue = state.queue.filter((entry) => !removed.has(entry.id));
    if (queue.length === 0) {
      set({ queue: [], index: 0, isPlaying: false, currentMs: 0, durationMs: 0, error: null });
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
      });
      return;
    }
    const index =
      currentId === null ? 0 : Math.max(0, queue.findIndex((entry) => entry.id === currentId));
    set({ queue, index });
  },

  playNext: (track) => {
    const state = get();
    if (state.queue.length === 0) {
      get().playQueue([track], 0, '');
      return;
    }
    const queue = [...state.queue];
    queue.splice(state.index + 1, 0, track);
    set({ queue });
  },

  removeAt: (index) => {
    const state = get();
    if (index < 0 || index >= state.queue.length) return;
    const queue = state.queue.filter((_, position) => position !== index);
    if (queue.length === 0) {
      set({ queue: [], index: 0, isPlaying: false, currentMs: 0, durationMs: 0, error: null });
      return;
    }
    let nextIndex = state.index;
    if (index < state.index) nextIndex -= 1;
    if (index === state.index) nextIndex = Math.min(state.index, queue.length - 1);
    const track = queue[nextIndex];
    set({
      queue,
      index: nextIndex,
      currentMs: index === state.index ? 0 : state.currentMs,
      durationMs: index === state.index ? (track?.durationMs ?? 0) : state.durationMs,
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
    set({ queue, index });
  },

  clearQueue: () => set({ queue: [], index: 0, isPlaying: false, currentMs: 0, durationMs: 0, error: null, contextLabel: '' }),
}));
