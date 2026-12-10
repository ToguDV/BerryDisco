import { create } from 'zustand';

import { telemetry } from '@/features/telemetry/telemetry';
import type { Track } from '@/features/library/domain/entities';
import { createAudioEngine } from '../data/audioEngine';
import { streamSourceFor } from '../data/streamSource';
import { PlayerMachine } from '../domain/playerMachine';
import { idlePlayer, type PlayerState } from '../domain/playerState';

export type PlaybackStore = {
  state: PlayerState;
  playQueue: (tracks: Track[], options?: { startIndex?: number; context?: string }) => Promise<void>;
  toggle: () => Promise<void>;
  pause: () => Promise<void>;
  next: () => Promise<void>;
  previous: () => Promise<void>;
  seek: (positionMs: number) => Promise<void>;
  retry: () => Promise<void>;
  /** Drops tracks the library no longer has, so the queue cannot keep a 404 (`playerMachine`). */
  removeTracks: (ids: readonly string[]) => Promise<void>;
  stop: () => Promise<void>;
};

const machine = new PlayerMachine({
  engine: createAudioEngine(),
  telemetry,
  streamSource: streamSourceFor,
});

/**
 * The player as the UI sees it. One machine per process: a rebuild never restarts playback.
 * The store mirrors the machine's state rather than owning it, so the rules live in the tested
 * state machine and the screens only call verbs.
 */
export const usePlayback = create<PlaybackStore>((set) => {
  machine.subscribe((state) => set({ state }));
  return {
    state: idlePlayer,
    playQueue: (tracks, options) => machine.playQueue(tracks, options),
    toggle: () => machine.toggle(),
    pause: () => machine.pause(),
    next: () => machine.next(),
    previous: () => machine.previous(),
    seek: (positionMs) => machine.seek(positionMs),
    retry: () => machine.retry(),
    removeTracks: (ids) => machine.removeTracks(ids),
    stop: () => machine.stop(),
  };
});

export function playbackMachine(): PlayerMachine {
  return machine;
}

/** Convenience selector for the rows: play this list from this row. */
export function playFrom(tracks: readonly Track[], index: number, context: string): void {
  void usePlayback.getState().playQueue([...tracks], { startIndex: index, context });
}
