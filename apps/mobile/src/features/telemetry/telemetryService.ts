import { apiConfig } from '@/core/config/apiConfig';
import { failureRetryable, type ApiFailure } from '@/core/errors/apiFailure';
import type { DeviceId } from './domain/device';
import type { PlayEvent, PlayEventDraft, PlayEventSender, TelemetrySink } from './domain/playEvent';
import { TelemetryBuffer } from './domain/telemetryBuffer';
import { uuidv7 } from '@/core/uuid';

export type TelemetryServiceDeps = {
  sender: PlayEventSender;
  deviceId: () => Promise<string>;
  now?: () => number;
  newEventId?: () => string;
  retryBackoffMs?: number;
  maxRetryBackoffMs?: number;
};

/**
 * Batched playback telemetry: ten events or thirty seconds, retried with a capped exponential
 * backoff, ids minted at record time so a retry is a dedupe on the server rather than a double
 * count (API.md §10).
 *
 * The buffer is memory-only by design (ADR-0007): a process kill may lose up to 200 plays, and
 * that loss is accepted — blocking the player on a network write is not.
 */
export class TelemetryService implements TelemetrySink {
  private readonly buffer = new TelemetryBuffer();
  private readonly now: () => number;
  private readonly newEventId: () => string;
  private readonly retryBackoffMs: number;
  private readonly maxRetryBackoffMs: number;
  private inFlight: Promise<void> | null = null;
  private retryNotBefore = 0;
  private failures = 0;
  lastResult: { accepted: number; duplicates: number } | null = null;

  constructor(private readonly deps: TelemetryServiceDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.newEventId = deps.newEventId ?? (() => uuidv7());
    this.retryBackoffMs = deps.retryBackoffMs ?? apiConfig.telemetry.retryBackoffMs;
    this.maxRetryBackoffMs = deps.maxRetryBackoffMs ?? apiConfig.telemetry.maxRetryBackoffMs;
  }

  get pending(): number {
    return this.buffer.length;
  }

  /** Synchronous: the player never waits for a buffer write. */
  record(draft: PlayEventDraft): void {
    this.buffer.add({ eventId: this.newEventId(), draft, recordedAt: this.now() });
  }

  /** Prune first, then decide — a phone offline for a week must not post stale plays. */
  async tick(): Promise<void> {
    this.buffer.pruneExpired(this.now());
    await this.flush(false);
  }

  /** The app is going to the background: the buffer is flushed now, whatever its size. */
  async onBackground(): Promise<void> {
    await this.flush(true);
  }

  async flush(force = false): Promise<void> {
    if (this.inFlight) return this.inFlight;
    const now = this.now();
    if (!force && (!this.buffer.shouldFlushAt(now) || now < this.retryNotBefore)) return;
    if (this.buffer.length === 0) return;
    this.inFlight = this.sendBatch().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async sendBatch(): Promise<void> {
    const batch = this.buffer.batch();
    if (batch.length === 0) return;
    const deviceId = await this.deps.deviceId();
    const events: PlayEvent[] = batch.map((event) => ({
      eventId: event.eventId,
      deviceId,
      trackId: event.draft.trackId,
      startedAt: event.draft.startedAt,
      msPlayed: event.draft.msPlayed,
      completed: event.draft.completed,
      ...(event.draft.positionMs === undefined ? {} : { positionMs: event.draft.positionMs }),
      // The platform is a property of the event on the wire, not of the batch: the draft has no
      // source, so it is stamped here, once, for every event of every batch.
      source: apiConfig.platform,
    }));
    try {
      const result = await this.deps.sender.send({ deviceId, events });
      this.lastResult = result;
      this.buffer.removeIds(new Set(batch.map((event) => event.eventId)));
      this.failures = 0;
      this.retryNotBefore = 0;
    } catch (error) {
      if (isApiFailure(error) && !failureRetryable(error)) {
        // A deterministic rejection would poison the buffer forever: drop this batch, keep the
        // rest. The server is the authority on what it will not accept.
        this.buffer.removeIds(new Set(batch.map((event) => event.eventId)));
        this.failures = 0;
        this.retryNotBefore = 0;
        return;
      }
      this.failures += 1;
      this.retryNotBefore = this.now() + this.backoff(this.failures);
    }
  }

  /** 5 s, 10, 20, 40, 80, 160, then a 5-minute cap. */
  private backoff(failures: number): number {
    const shift = failures > 6 ? 6 : Math.max(0, failures - 1);
    return Math.min(this.retryBackoffMs * 2 ** shift, this.maxRetryBackoffMs);
  }

  clear(): void {
    this.buffer.clear();
  }
}

function isApiFailure(error: unknown): error is ApiFailure {
  if (!error || typeof error !== 'object') return false;
  const kind = (error as { kind?: unknown }).kind;
  return kind === 'server' || kind === 'network' || kind === 'input';
}

export type { DeviceId };
