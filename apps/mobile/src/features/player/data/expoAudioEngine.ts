import type { AudioPlayer, AudioStatus } from 'expo-audio';

import type {
  AudioEngine,
  AudioProcessing,
  StreamSource,
  Unsubscribe,
} from '../domain/audioEngine';

/** How often the plugin reports a position while playing (`DESIGN.md` §5.6 wants a live thumb). */
const POSITION_INTERVAL_MS = 250;

/** A source that reports neither a load nor an error becomes a failure the user can retry. */
const LOAD_TIMEOUT_MS = 15_000;

type ExpoAudio = typeof import('expo-audio');

type AudioPlugin = Pick<ExpoAudio, 'createAudioPlayer'>;

/**
 * How the adapter obtains the plugin. Production uses the dynamic import below; a test injects a
 * fake, because Jest's VM has no dynamic-import callback (the module is only reachable on device
 * or through Metro).
 */
export type AudioPluginLoader = () => Promise<AudioPlugin>;

let plugin: Promise<ExpoAudio> | null = null;

/**
 * `expo-audio`, imported on first use.
 *
 * Importing the package runs its native bridge setup, and this module is reached from the engine
 * factory in every Jest run, on web, and on a cold start before a track is chosen. A dynamic
 * import keeps `import './expoAudioEngine'` free of native work: a missing or unlinked plugin is
 * a failure of one track, not of the module graph.
 */
function audio(): Promise<ExpoAudio> {
  plugin ??= import('expo-audio');
  return plugin;
}

/**
 * The global audio mode a background-playing client needs. `app/_layout.tsx` owns the call (this
 * file must not configure the app at import time): `void configureBackgroundAudio()`.
 *
 * `doNotMix` asks for exclusive audio focus, which is what a player that keeps its own transport
 * in the notification shade wants; `mixWithOthers` would let another app talk over it silently.
 * Android additionally requires the player to be registered with the media session through
 * `setActiveForLockScreen` for sustained background playback — the OS stops the audio after about
 * three minutes otherwise. That registration belongs to the source's lifetime, so it lives in
 * `replace()`, not here.
 */
export async function configureBackgroundAudio(): Promise<void> {
  const { setAudioModeAsync } = await audio();
  await setAudioModeAsync({
    shouldPlayInBackground: true,
    interruptionMode: 'doNotMix',
  });
}

type PendingLoad = {
  resolve: (durationMs: number | null) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

/**
 * The only file in the client that imports `expo-audio`.
 *
 * It is a thin translation of the plugin's status stream into the three listeners the state
 * machine consumes, because the machine's rules (queue, restart threshold, one telemetry record
 * per listen) are the behaviour and must stay testable without a decoder. Nothing here decides
 * what happens at the end of a track: `completed` is reported and `PlayerMachine` advances.
 *
 * Timings the plugin reports in seconds are milliseconds here; the port's unit is the one the
 * contract and the tokens use.
 */
export class ExpoAudioEngine implements AudioEngine {
  private player: AudioPlayer | null = null;
  private statusSubscription: { remove(): void } | null = null;
  private pending: PendingLoad | null = null;
  private readonly positionListeners = new Set<(positionMs: number) => void>();
  private readonly playingListeners = new Set<(playing: boolean) => void>();
  private readonly processingListeners = new Set<(processing: AudioProcessing) => void>();
  private lastPositionMs = 0;
  private lastPlaying = false;
  private released = false;

  constructor(private readonly loadPlugin: AudioPluginLoader = audio) {}

  get playing(): boolean {
    return this.lastPlaying;
  }

  get positionMs(): number {
    return this.lastPositionMs;
  }

  /**
   * Loads `source` and resolves with the container duration the decoder found (milliseconds), or
   * null when it never reports one. The machine prefers the server's duration (ADR-0018), so this
   * number is only a fallback — but the promise itself is the load barrier: it resolves when the
   * source is playable and rejects when it is not, which is what turns a bad file into Retry.
   */
  async load(source: StreamSource): Promise<number | null> {
    const loaded = this.beginLoad();
    try {
      const { createAudioPlayer } = await this.loadPlugin();
      if (this.released) {
        this.abandonPending();
        return null;
      }
      this.replace(createAudioPlayer, source);
    } catch (error) {
      this.failLoad(error instanceof Error ? error : new Error('The decoder failed.'));
    }
    return loaded;
  }

  async play(): Promise<void> {
    this.player?.play();
  }

  async pause(): Promise<void> {
    try {
      this.player?.pause();
    } catch {
      // A player released by the platform cannot be paused; the machine's next state is what the
      // user sees, and Retry re-creates it.
    }
  }

  async seek(positionMs: number): Promise<void> {
    const player = this.player;
    if (!player) return;
    await player.seekTo(positionMs / 1000);
    this.lastPositionMs = positionMs;
  }

  async stop(): Promise<void> {
    const player = this.player;
    if (player) {
      this.lockScreen(() => player.clearLockScreenControls());
      try {
        player.pause();
        await player.seekTo(0);
      } catch {
        // Stopping a released player is already the outcome the caller asked for.
      }
    }
    this.lastPositionMs = 0;
    this.emitPosition(0);
    this.lastPlaying = false;
    this.emitPlaying(false);
    this.emitProcessing('idle');
  }

  dispose(): void {
    if (this.released) return;
    this.released = true;
    this.abandonPending();
    this.releaseStatusSubscription();
    this.releasePlayer();
    this.positionListeners.clear();
    this.playingListeners.clear();
    this.processingListeners.clear();
  }

  onPosition(listener: (positionMs: number) => void): Unsubscribe {
    this.positionListeners.add(listener);
    return () => this.positionListeners.delete(listener);
  }

  onPlaying(listener: (playing: boolean) => void): Unsubscribe {
    this.playingListeners.add(listener);
    return () => this.playingListeners.delete(listener);
  }

  onProcessing(listener: (processing: AudioProcessing) => void): Unsubscribe {
    this.processingListeners.add(listener);
    return () => this.processingListeners.delete(listener);
  }

  // --- loading -------------------------------------------------------------

  private beginLoad(): Promise<number | null> {
    // A load superseded by another load never settles: its continuation belongs to a track the
    // user already left, and letting it resume would commit that track's duration and phase over
    // the new one's. An unsettled promise leaks nothing but the object.
    this.abandonPending();
    let settle: (durationMs: number | null) => void = () => {};
    let fail: (error: Error) => void = () => {};
    const promise = new Promise<number | null>((resolve, reject) => {
      settle = resolve;
      fail = reject;
    });
    const timer = setTimeout(() => {
      this.pending = null;
      fail(new Error('The decoder did not load the file.'));
    }, LOAD_TIMEOUT_MS);
    this.pending = { resolve: settle, reject: fail, timer };
    return promise;
  }

  private replace(
    createAudioPlayer: ExpoAudio['createAudioPlayer'],
    source: StreamSource,
  ): void {
    this.releaseStatusSubscription();
    this.releasePlayer();
    const player = createAudioPlayer(
      { uri: source.uri, headers: source.headers ?? {} },
      { updateInterval: POSITION_INTERVAL_MS },
    );
    this.player = player;
    this.lastPositionMs = 0;
    // A fresh player is paused; the first status of the new source reports the truth.
    this.lastPlaying = false;
    this.statusSubscription = player.addListener('playbackStatusUpdate', (status) =>
      this.onStatus(status),
    );
    // Without this Android stops the audio after about three minutes in the background, which is
    // the whole reason the port exists. A new track replaces the player, so the metadata follows.
    const metadata = source.metadata;
    if (metadata) this.lockScreen(() => player.setActiveForLockScreen(true, metadata));
  }

  private onStatus(status: AudioStatus): void {
    if (this.released) return;

    this.lastPositionMs = Math.max(0, Math.round(status.currentTime * 1000));
    this.emitPosition(this.lastPositionMs);

    if (status.error) {
      this.failLoad(new Error(status.error));
      return;
    }

    if (status.isLoaded) this.resolveLoad(status.duration);

    if (status.playing !== this.lastPlaying) {
      this.lastPlaying = status.playing;
      this.emitPlaying(status.playing);
    }

    // The end of a file arrives with `playing: false` on the same tick. Reporting the playing
    // change first would close the listen as an ordinary pause and the `completed` record — the
    // one telemetry event that is unambiguous — would never be written. So completion is reported
    // alone; the next source's first status reports the paused truth (`PlayerMachine.onProcessing`).
    if (status.didJustFinish) {
      this.emitProcessing('completed');
      return;
    }

    if (status.isBuffering) {
      this.emitProcessing('buffering');
      return;
    }

    if (status.isLoaded) this.emitProcessing('ready');
  }

  private resolveLoad(durationSeconds: number): void {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    clearTimeout(pending.timer);
    const durationMs =
      Number.isFinite(durationSeconds) && durationSeconds > 0
        ? Math.round(durationSeconds * 1000)
        : null;
    pending.resolve(durationMs);
  }

  private failLoad(error: Error): void {
    const pending = this.pending;
    if (pending) {
      this.pending = null;
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    if (this.lastPlaying) {
      this.lastPlaying = false;
      this.emitPlaying(false);
    }
  }

  private abandonPending(): void {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    clearTimeout(pending.timer);
  }

  // --- release -------------------------------------------------------------

  private releaseStatusSubscription(): void {
    const subscription = this.statusSubscription;
    this.statusSubscription = null;
    subscription?.remove();
  }

  private releasePlayer(): void {
    const player = this.player;
    this.player = null;
    if (!player) return;
    this.lockScreen(() => player.clearLockScreenControls());
    try {
      player.remove();
    } catch {
      // The native object is already gone; there is nothing left to free.
    }
  }

  /**
   * Runs a media-session call as the platform capability it is.
   *
   * `expo-audio` implements the lock-screen API on native only: on web, and in a build whose
   * module is missing, the call throws. A track that plays without a notification is a degraded
   * player, not a failed one, so the exception stops here.
   */
  private lockScreen(action: () => void): void {
    try {
      action();
    } catch {
      // No media session on this platform; playback itself is unaffected.
    }
  }

  // --- fan-out -------------------------------------------------------------

  private emitPosition(positionMs: number): void {
    for (const listener of [...this.positionListeners]) listener(positionMs);
  }

  private emitPlaying(playing: boolean): void {
    for (const listener of [...this.playingListeners]) listener(playing);
  }

  private emitProcessing(processing: AudioProcessing): void {
    for (const listener of [...this.processingListeners]) listener(processing);
  }
}
