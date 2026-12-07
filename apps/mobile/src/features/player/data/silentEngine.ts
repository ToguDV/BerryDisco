import type { AudioEngine, AudioProcessing, StreamSource, Unsubscribe } from '../domain/audioEngine';

/**
 * An engine that never produces sound.
 *
 * It is the base implementation the native adapter replaces; it is also what the web screenshot
 * harness and any test that does not care about audio use. Keeping it here means no screen has
 * to know whether sound is possible on its platform.
 */
export class SilentEngine implements AudioEngine {
  playing = false;
  positionMs = 0;
  private readonly positionListeners = new Set<(ms: number) => void>();
  private readonly playingListeners = new Set<(playing: boolean) => void>();
  private readonly processingListeners = new Set<(processing: AudioProcessing) => void>();

  async load(_source: StreamSource): Promise<number | null> {
    this.emitProcessing('ready');
    return null;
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
    this.positionMs = positionMs;
    for (const listener of this.positionListeners) listener(positionMs);
  }

  async stop(): Promise<void> {
    this.playing = false;
    this.positionMs = 0;
    this.emitProcessing('idle');
    this.emitPlaying(false);
  }

  dispose(): void {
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

  protected emitPlaying(playing: boolean): void {
    for (const listener of this.playingListeners) listener(playing);
  }

  protected emitProcessing(processing: AudioProcessing): void {
    for (const listener of this.processingListeners) listener(processing);
  }

  protected emitPosition(positionMs: number): void {
    for (const listener of this.positionListeners) listener(positionMs);
  }
}
