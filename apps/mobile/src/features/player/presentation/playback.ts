import { create } from 'zustand';

import { offlinePlaybackRegistration } from '@/features/downloads/data/downloadRegistry';
import { streamSourceWithDownloads } from '@/features/downloads/data/offlinePlayback';
import { telemetry } from '@/features/telemetry/telemetry';
import type { Track } from '@/features/library/domain/entities';
import { createAudioEngine } from '../data/audioEngine';
import { resumeRepository } from '../data/resumeApiRepository';
import { streamSourceFor } from '../data/streamSource';
import { PlayerMachine } from '../domain/playerMachine';
import type { RepeatMode } from '../domain/playOrder';
import { idlePlayer, type PlayerState } from '../domain/playerState';

export type PlaybackStore = {
  state: PlayerState;
  playQueue: (
    tracks: Track[],
    options?: { startIndex?: number; context?: string; shuffle?: boolean },
  ) => Promise<void>;
  toggle: () => Promise<void>;
  pause: () => Promise<void>;
  next: () => Promise<void>;
  previous: () => Promise<void>;
  seek: (positionMs: number) => Promise<void>;
  retry: () => Promise<void>;
  /** Drops tracks the library no longer has, so the queue cannot keep a 404 (`playerMachine`). */
  removeTracks: (ids: readonly string[]) => Promise<void>;
  stop: () => Promise<void>;
  setShuffle: (on: boolean) => void;
  setRepeat: (mode: RepeatMode) => void;
  /** Takes the offer from another device, and moves the playhead there. */
  acceptResume: () => Promise<void>;
  dismissResume: () => void;
};

/**
 * The player's source: a downloaded track plays its local file, everything else streams.
 *
 * `streamSourceFor` stays the stream resolver; the download registry only says whether a local
 * copy exists (`features/downloads/data/downloadRegistry.ts`). When nothing has registered — a
 * player test, a screen test — this is exactly the old behaviour.
 */
async function resolveStreamSource(track: Track) {
  const downloads = offlinePlaybackRegistration();
  if (!downloads) return streamSourceFor(track);
  return streamSourceWithDownloads(track, {
    store: downloads.store,
    stream: streamSourceFor,
    ...(downloads.markPlayed ? { markPlayed: downloads.markPlayed } : {}),
    ...(downloads.pin ? { pin: downloads.pin } : {}),
    ...(downloads.exists ? { exists: downloads.exists } : {}),
    ...(downloads.onMissingFile ? { onMissingFile: downloads.onMissingFile } : {}),
  });
}

const machine = new PlayerMachine({
  engine: createAudioEngine(),
  telemetry,
  streamSource: resolveStreamSource,
  // Stopping releases the download eviction pin: a stopped player holds no track, so the
  // budget may evict the file it played last instead of protecting it for ever.
  onStop: () => offlinePlaybackRegistration()?.pin?.(null),
  // Fire-and-forget: the lookup resolves after playback starts (see `offerResume`).
  resumeFor: async (track) => {
    const positionMs = await resumeRepository.resumePointFor(track);
    return positionMs === null ? null : { positionMs };
  },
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
    setShuffle: (on) => machine.setShuffle(on),
    setRepeat: (mode) => machine.setRepeat(mode),
    acceptResume: () => machine.acceptResume(),
    dismissResume: () => machine.dismissResume(),
  };
});

export function playbackMachine(): PlayerMachine {
  return machine;
}

/** Convenience selector for the rows: play this list from this row. */
export function playFrom(tracks: readonly Track[], index: number, context: string): void {
  void usePlayback.getState().playQueue([...tracks], { startIndex: index, context });
}
