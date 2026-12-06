import type { Track } from '@/features/library/domain/entities';
import type { PlayEventDraft, TelemetrySink } from '@/features/telemetry/domain/playEvent';
import type {
  AudioEngine,
  AudioProcessing,
  StreamSource,
  Unsubscribe,
} from '../domain/audioEngine';

/**
 * An audio engine with no platform channel and no clock.
 *
 * `expo-audio` needs a device; `PlayerMachine` needs an `AudioEngine`. This is that seam: the
 * queue rules are asserted against the same events the adapter emits, in the same order —
 * processing, playing, position — without a decoder.
 */
export class FakePlayerEngine implements AudioEngine {
  playing = false;
  positionMs = 0;
  /** Every URI the machine asked to load, in order. */
  readonly loadedUris: string[] = [];
  readonly seekCalls: number[] = [];
  /** What `load` reports as the container's duration; the server's number must still win. */
  loadDurationMs: number | null = 4 * 60 * 1000;
  /** When set, `load` throws it instead of resolving. */
  loadError: unknown = null;
  disposeCalls = 0;

  private readonly positionListeners = new Set<(positionMs: number) => void>();
  private readonly playingListeners = new Set<(playing: boolean) => void>();
  private readonly processingListeners = new Set<(processing: AudioProcessing) => void>();

  async load(source: StreamSource): Promise<number | null> {
    this.loadedUris.push(source.uri);
    const error = this.loadError;
    if (error) throw error;
    this.emitProcessing('ready');
    return this.loadDurationMs;
  }

  async play(): Promise<void> {
    this.playing = true;
    this.emitPlaying(true);
  }

  async pause(): Promise<void> {
    this.playing = false;
    this.emitPlaying(false);
  }

  async seek(positionMs: number): Promise<void> {
    this.seekCalls.push(positionMs);
    this.positionMs = positionMs;
    this.emitPosition(positionMs);
  }

  async stop(): Promise<void> {
    this.playing = false;
    this.positionMs = 0;
    this.emitProcessing('idle');
    this.emitPlaying(false);
  }

  dispose(): void {
    this.disposeCalls += 1;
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

  emitPosition(positionMs: number): void {
    this.positionMs = positionMs;
    for (const listener of [...this.positionListeners]) listener(positionMs);
  }

  emitPlaying(playing: boolean): void {
    this.playing = playing;
    for (const listener of [...this.playingListeners]) listener(playing);
  }

  emitProcessing(processing: AudioProcessing): void {
    for (const listener of [...this.processingListeners]) listener(processing);
  }

  /** The end of the current source, as the decoder reports it. */
  emitCompleted(): void {
    this.emitProcessing('completed');
  }
}

/** Captures the drafts the machine hands to the one telemetry path. */
export class RecordingTelemetry implements TelemetrySink {
  readonly drafts: PlayEventDraft[] = [];

  record(draft: PlayEventDraft): void {
    this.drafts.push(draft);
  }
}

/** A library track with a server duration, so the player has metadata to trust. */
export function trackFixture(
  changes: { id: string; title?: string; durationMs?: number; hasCover?: boolean },
): Track {
  return {
    id: changes.id,
    title: changes.title ?? 'Xtal',
    artists: [{ id: 'artist-1', name: 'Aphex Twin' }],
    albumId: 'album-1',
    albumTitle: 'Selected Ambient Works 85-92',
    albumArtistId: 'artist-1',
    albumArtistName: 'Aphex Twin',
    genreId: 'genre-1',
    genreName: 'Ambient',
    discNo: 1,
    trackNo: 1,
    year: 1992,
    durationMs: changes.durationMs ?? 293_000,
    codec: 'flac',
    container: 'flac',
    bitrateKbps: 812,
    lossless: true,
    sampleRateHz: 44_100,
    channels: 2,
    fileSizeBytes: 30_015_488,
    metadataConfidence: 'high',
    playCount: 0,
    lastPlayedAt: null,
    addedAt: '2026-10-01T09:15:00.000Z',
    hasCover: changes.hasCover ?? false,
  };
}
