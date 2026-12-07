import type { TelemetryEventInput } from '@berrydisco/contracts';
import type { ApiClient } from './api-client.js';
import { NetworkError, SignedOutError } from './api-client.js';
import { logger as defaultLogger, type Logger } from './logger.js';

interface QueuedEvent extends TelemetryEventInput {
  deviceId: string;
  source: 'desktop';
}

const MAX_QUEUE = 200;
const BATCH_SIZE = 10;
const FLUSH_INTERVAL_MS = 30_000;

/**
 * Playback telemetry never touches the playback path. The renderer enqueues and
 * forgets; the timer, the batch cap and the retry state live here.
 */
export class TelemetryQueue {
  private queue: QueuedEvent[] = [];
  private timer: NodeJS.Timeout | null = null;
  private flushing: Promise<void> | null = null;

  constructor(
    private readonly api: ApiClient,
    private readonly deviceId: () => string,
    private readonly logger: Logger = defaultLogger,
  ) {}

  enqueue(event: TelemetryEventInput): void {
    this.queue.push({ ...event, deviceId: this.deviceId(), source: 'desktop' });
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
    if (this.queue.length >= BATCH_SIZE) {
      void this.flush();
      return;
    }
    this.armTimer();
  }

  private armTimer(): void {
    if (this.timer || this.queue.length === 0) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, FLUSH_INTERVAL_MS);
    this.timer.unref?.();
  }

  flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    this.flushing = this.flushLoop().finally(() => {
      this.flushing = null;
      this.armTimer();
    });
    return this.flushing;
  }

  private async flushLoop(): Promise<void> {
    while (this.queue.length > 0) {
      const batch = this.queue.slice(0, BATCH_SIZE);
      try {
        const response = await this.api.request('recordPlaybackEvent', {
          method: 'POST',
          body: { events: batch },
          timeoutMs: 10_000,
        });
        if (response.error && response.error.status && response.error.status >= 500) return;
        if (response.error && response.error.status === 429) return;
        this.queue.splice(0, batch.length);
      } catch (error) {
        if (error instanceof SignedOutError) {
          this.queue = [];
          return;
        }
        if (error instanceof NetworkError) {
          // Dropped events are a product decision, not a failure worth a warning: keep the
          // reason at debug so a support log still shows why the queue stopped draining.
          this.logger.debug('telemetry.flush.deferred', { code: error.code, queued: this.queue.length });
          return;
        }
        this.logger.warn('telemetry.flush.failed', { err: error, queued: this.queue.length });
        return;
      }
    }
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  async flushWithTimeout(ms: number): Promise<void> {
    await Promise.race([
      this.flush(),
      new Promise<void>((resolve) => setTimeout(resolve, ms)),
    ]);
  }

  clear(): void {
    this.queue = [];
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
