import { apiConfig } from '@/core/config/apiConfig';
import type { BufferedPlayEvent } from './playEvent';

/**
 * The bounded buffer behind playback telemetry.
 *
 * Pure: no timer, no clock of its own, no I/O. Flush at ten events or thirty seconds, keep at
 * most 200 events and seven days, drop the oldest when full — losing a few plays is acceptable,
 * blocking the player is not (ADR-0007).
 */
export class TelemetryBuffer {
  private readonly events: BufferedPlayEvent[] = [];
  /** Events discarded because the buffer was full or too old. A log number, never UI. */
  dropped = 0;

  constructor(
    private readonly limits = {
      batchSize: apiConfig.telemetry.batchSize,
      flushIntervalMs: apiConfig.telemetry.flushIntervalMs,
      maxEvents: apiConfig.telemetry.maxEvents,
      maxAgeMs: apiConfig.telemetry.maxAgeMs,
    },
  ) {}

  get length(): number {
    return this.events.length;
  }

  get isEmpty(): boolean {
    return this.events.length === 0;
  }

  get oldestRecordedAt(): number | null {
    return this.events[0]?.recordedAt ?? null;
  }

  add(event: BufferedPlayEvent): void {
    this.events.push(event);
    while (this.events.length > this.limits.maxEvents) {
      this.events.shift();
      this.dropped += 1;
    }
  }

  /** Called on every tick: a phone offline for a week does not post stale plays. */
  pruneExpired(now: number): void {
    const cutoff = now - this.limits.maxAgeMs;
    while (this.events.length > 0 && (this.events[0]?.recordedAt ?? 0) < cutoff) {
      this.events.shift();
      this.dropped += 1;
    }
  }

  shouldFlushAt(now: number): boolean {
    if (this.events.length === 0) return false;
    if (this.events.length >= this.limits.batchSize) return true;
    const oldest = this.events[0]?.recordedAt ?? now;
    return now - oldest >= this.limits.flushIntervalMs;
  }

  batch(): BufferedPlayEvent[] {
    return this.events.slice(0, this.limits.batchSize);
  }

  removeIds(eventIds: ReadonlySet<string>): void {
    for (let index = this.events.length - 1; index >= 0; index -= 1) {
      const event = this.events[index];
      if (event && eventIds.has(event.eventId)) this.events.splice(index, 1);
    }
  }

  clear(): void {
    this.events.length = 0;
  }

  /** Test-only view; the buffer has no public read model on purpose. */
  snapshot(): BufferedPlayEvent[] {
    return [...this.events];
  }
}
