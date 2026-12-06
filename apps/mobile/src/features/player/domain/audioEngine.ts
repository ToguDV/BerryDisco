import type { Track } from '@/features/library/domain/entities';

/**
 * The audio port. `expo-audio` is an adapter around it; tests supply a fake.
 *
 * A source carries its own headers, which is how the bearer token reaches the decoder without a
 * URL that contains a secret. A plugin can only be given headers once, so a token that expires
 * mid-track cannot be swapped without reloading: the machine's `retry()` re-resolves the source
 * and ADR-0018 records the limitation.
 */
export type AudioProcessing = 'idle' | 'loading' | 'buffering' | 'ready' | 'completed';

export type StreamSource = {
  uri: string;
  headers?: Record<string, string>;
};

export type StreamSourceFor = (track: Track) => Promise<StreamSource>;

export type Unsubscribe = () => void;

export interface AudioEngine {
  readonly playing: boolean;
  readonly positionMs: number;
  /** Loads a source and returns its duration when the engine knows it, else null. */
  load(source: StreamSource): Promise<number | null>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seek(positionMs: number): Promise<void>;
  stop(): Promise<void>;
  dispose(): Promise<void> | void;
  onPosition(listener: (positionMs: number) => void): Unsubscribe;
  onPlaying(listener: (playing: boolean) => void): Unsubscribe;
  onProcessing(listener: (processing: AudioProcessing) => void): Unsubscribe;
}
