import { failureMessage, type ApiFailure } from '@/core/errors/apiFailure';
import type { Track } from '@/features/library/domain/entities';
import type { PlayEventDraft, TelemetrySink } from '@/features/telemetry/domain/playEvent';
import type { AudioEngine, AudioProcessing, StreamSourceFor, Unsubscribe } from './audioEngine';
import {
  copyPlayer,
  currentTrack,
  idlePlayer,
  samePlayerState,
  type PlayerState,
} from './playerState';

/** The previous button restarts the current track after this much playback. */
const RESTART_THRESHOLD_MS = 3_000;

export type PlayerMachineDeps = {
  engine: AudioEngine;
  /** The only telemetry path in the client: every listen ends here. */
  telemetry: TelemetrySink;
  streamSource: StreamSourceFor;
  /** Injected so a session's `msPlayed` is arithmetic, not wall-clock waiting. */
  now?: () => number;
};

/**
 * The player state machine: queue, transport, position, and the one telemetry record a listen
 * produces. UI-free and plugin-free on purpose, so the queue rules — next, previous after three
 * seconds, end-of-queue, buffering, failure, one event per listen — are testable headless.
 */
export class PlayerMachine {
  private stateValue: PlayerState = idlePlayer;
  private readonly listeners = new Set<(state: PlayerState) => void>();
  private readonly unsubscribes: Unsubscribe[] = [];
  private readonly now: () => number;
  private session: PlaySession | null = null;
  private completedCurrent = false;
  private disposed = false;

  constructor(private readonly deps: PlayerMachineDeps) {
    this.now = deps.now ?? (() => Date.now());
    const { engine } = deps;
    this.unsubscribes.push(
      engine.onPosition((positionMs) => this.onPosition(positionMs)),
      engine.onPlaying((playing) => this.onPlaying(playing)),
      engine.onProcessing((processing) => this.onProcessing(processing)),
    );
  }

  get state(): PlayerState {
    return this.stateValue;
  }

  subscribe(listener: (state: PlayerState) => void): Unsubscribe {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private commit(next: PlayerState): void {
    if (this.disposed) return;
    if (samePlayerState(this.stateValue, next)) return;
    this.stateValue = next;
    for (const listener of [...this.listeners]) listener(next);
  }

  /** Starts `queue` at `startIndex`: activating a row plays it and replaces the queue. */
  async playQueue(queue: Track[], options: { startIndex?: number; context?: string } = {}): Promise<void> {
    if (queue.length === 0) return;
    const index = Math.min(Math.max(options.startIndex ?? 0, 0), queue.length - 1);
    this.closeSession();
    this.commit({
      queue: [...queue],
      index,
      phase: 'loading',
      positionMs: 0,
      durationMs: queue[index]?.durationMs ?? 0,
      context: options.context ?? null,
      failureMessage: null,
    });
    await this.loadCurrent();
  }

  async toggle(): Promise<void> {
    const state = this.stateValue;
    if (state.phase === 'failed') return this.retry();
    if (!currentTrack(state)) return;
    if (state.phase === 'playing') return this.pause();
    return this.resume();
  }

  async resume(): Promise<void> {
    const state = this.stateValue;
    if (!currentTrack(state)) return;
    if (state.phase === 'failed') return this.retry();
    // The load path starts playback when it settles; asking twice would double-start and
    // double-record the session.
    if (state.phase === 'idle' || state.phase === 'loading') return;
    await this.deps.engine.play();
    this.openSession();
    this.commit(copyPlayer(state, { phase: 'playing', clearFailure: true }));
  }

  async pause(): Promise<void> {
    await this.deps.engine.pause();
    // A pause ends the listen: the event is recorded with the milliseconds actually played
    // instead of waiting for a boundary a process kill may never reach.
    this.closeSession();
    const state = this.stateValue;
    if (!currentTrack(state)) return;
    this.commit(copyPlayer(state, { phase: 'paused' }));
  }

  /** With no next item the queue stops on the last one (linear, no repeat). */
  async next(): Promise<void> {
    const state = this.stateValue;
    if (!(state.index + 1 < state.queue.length)) {
      await this.deps.engine.pause();
      this.closeSession();
      this.commit(copyPlayer(state, { phase: 'paused', positionMs: state.durationMs }));
      return;
    }
    await this.moveTo(state.index + 1);
  }

  async previous(): Promise<void> {
    const state = this.stateValue;
    if (!currentTrack(state)) return;
    if (state.positionMs > RESTART_THRESHOLD_MS || state.index === 0) {
      await this.seek(0);
      return;
    }
    await this.moveTo(state.index - 1);
  }

  /** Seeks within the current track, clamped to its length and optimistic on screen. */
  async seek(positionMs: number): Promise<void> {
    const state = this.stateValue;
    if (!currentTrack(state)) return;
    const limit = state.durationMs <= 0 ? positionMs : state.durationMs;
    const clamped = Math.min(Math.max(positionMs, 0), limit);
    this.commit(copyPlayer(state, { positionMs: clamped }));
    try {
      await this.deps.engine.seek(clamped);
    } catch {
      // A failed seek leaves the reported position where the engine is; the next position tick
      // corrects the thumb. A gesture the user can repeat is not an error surface.
    }
  }

  async retry(): Promise<void> {
    const state = this.stateValue;
    if (!currentTrack(state)) return;
    this.commit(copyPlayer(state, { phase: 'loading', clearFailure: true, positionMs: 0 }));
    await this.loadCurrent();
  }

  /** Stops playback and empties the queue: the mini player disappears. */
  async stop(): Promise<void> {
    this.closeSession();
    await this.deps.engine.stop();
    this.commit({ ...idlePlayer, queue: [] });
  }

  /**
   * Drops tracks a library delete removed (`POST /tracks/delete`).
   *
   * A removed track that is not playing only leaves the queue and the cursor stays on the same
   * row, so the rest of the album keeps its order. When the playhead itself is removed, playback
   * stops instead of loading the next file: the row that took its place is the one the user sees
   * under the same index, and starting audio nobody asked for is worse than a pause.
   */
  async removeTracks(ids: readonly string[]): Promise<void> {
    const state = this.stateValue;
    const removed = new Set(ids);
    if (!state.queue.some((track) => removed.has(track.id))) return;

    const currentId = currentTrack(state)?.id ?? null;
    const queue = state.queue.filter((track) => !removed.has(track.id));

    if (currentId !== null && removed.has(currentId)) {
      this.closeSession();
      await this.deps.engine.stop();
      if (queue.length === 0) {
        this.commit({ ...idlePlayer, queue: [] });
        return;
      }
      const index = Math.min(state.index, queue.length - 1);
      this.commit(
        copyPlayer(state, {
          queue,
          index,
          phase: 'paused',
          positionMs: 0,
          durationMs: queue[index]?.durationMs ?? 0,
          clearFailure: true,
        }),
      );
      return;
    }

    const index =
      currentId === null ? 0 : Math.max(0, queue.findIndex((track) => track.id === currentId));
    this.commit(copyPlayer(state, { queue, index }));
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.closeSession();
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    await this.deps.engine.dispose();
    this.listeners.clear();
  }

  private async moveTo(index: number): Promise<void> {
    const state = this.stateValue;
    if (index < 0 || index >= state.queue.length) return;
    this.closeSession();
    const track = state.queue[index];
    if (!track) return;
    this.commit(
      copyPlayer(state, {
        index,
        phase: 'loading',
        positionMs: 0,
        durationMs: track.durationMs,
        clearFailure: true,
      }),
    );
    await this.loadCurrent();
  }

  private async loadCurrent(): Promise<void> {
    const track = currentTrack(this.stateValue);
    if (!track) return;
    this.completedCurrent = false;
    try {
      const source = await this.deps.streamSource(track);
      if (this.disposed) return;
      const engineDuration = await this.deps.engine.load(source);
      if (this.disposed) return;
      this.commit(
        copyPlayer(this.stateValue, {
          durationMs: track.durationMs > 0 ? track.durationMs : (engineDuration ?? 0),
          phase: 'paused',
        }),
      );
      await this.deps.engine.play();
      if (this.disposed) return;
      this.openSession();
      this.commit(copyPlayer(this.stateValue, { phase: 'playing' }));
    } catch (error) {
      this.fail(error);
    }
  }

  private fail(error: unknown): void {
    if (this.disposed) return;
    this.closeSession();
    const message = isApiFailure(error) ? failureMessage(error) : 'Could not play this file.';
    this.commit(
      copyPlayer(this.stateValue, { phase: 'failed', failureMessage: message, positionMs: 0 }),
    );
  }

  private onPosition(positionMs: number): void {
    if (this.disposed) return;
    const state = this.stateValue;
    if (!currentTrack(state)) return;
    this.commit(copyPlayer(state, { positionMs }));
  }

  private onPlaying(playing: boolean): void {
    if (this.disposed) return;
    const state = this.stateValue;
    if (!currentTrack(state)) return;
    if (playing) {
      this.openSession();
      if (state.phase !== 'playing') this.commit(copyPlayer(state, { phase: 'playing' }));
      return;
    }
    this.closeSession();
    if (state.phase === 'playing' || state.phase === 'buffering') {
      this.commit(copyPlayer(state, { phase: 'paused' }));
    }
  }

  private onProcessing(processing: AudioProcessing): void {
    if (this.disposed) return;
    const state = this.stateValue;
    if (!currentTrack(state)) return;
    switch (processing) {
      case 'completed':
        if (this.completedCurrent) return;
        this.completedCurrent = true;
        // Reaching the end is the one event that is unambiguously completed.
        this.closeSession(true);
        void this.next();
        return;
      case 'buffering':
        this.commit(copyPlayer(state, { phase: 'buffering' }));
        return;
      case 'loading':
        if (state.phase === 'idle') return;
        this.commit(copyPlayer(state, { phase: 'loading' }));
        return;
      case 'ready':
      case 'idle': {
        const phase = this.deps.engine.playing ? 'playing' : 'paused';
        if (state.phase === 'loading' || state.phase === 'buffering') {
          this.commit(copyPlayer(state, { phase }));
        }
        return;
      }
    }
  }

  private openSession(): void {
    const track = currentTrack(this.stateValue);
    if (!track) return;
    const session = this.session;
    if (session && session.trackId === track.id) {
      session.start(this.now());
      return;
    }
    this.closeSession();
    const fresh = new PlaySession(track.id, this.now());
    fresh.start(this.now());
    this.session = fresh;
  }

  /** A listen that reported no milliseconds records nothing. */
  private closeSession(completed = false): void {
    const session = this.session;
    if (!session) return;
    this.session = null;
    const playedMs = session.stop(this.now());
    if (playedMs <= 0) return;
    this.deps.telemetry.record({
      trackId: session.trackId,
      startedAt: new Date(session.startedAt).toISOString(),
      msPlayed: playedMs,
      completed,
    });
  }
}

/** One listen: which track, when it started, and the milliseconds played across pauses. */
class PlaySession {
  private playedMs = 0;
  private runningSince: number | null = null;

  constructor(
    readonly trackId: string,
    readonly startedAt: number,
  ) {}

  start(now: number): void {
    if (this.runningSince === null) this.runningSince = now;
  }

  stop(now: number): number {
    if (this.runningSince !== null) {
      this.playedMs += Math.max(0, now - this.runningSince);
      this.runningSince = null;
    }
    return this.playedMs;
  }
}

function isApiFailure(error: unknown): error is ApiFailure {
  if (!error || typeof error !== 'object') return false;
  const kind = (error as { kind?: unknown }).kind;
  return kind === 'server' || kind === 'network' || kind === 'input';
}

export type { PlayEventDraft };
