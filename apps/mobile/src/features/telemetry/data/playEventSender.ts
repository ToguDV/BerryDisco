import type { ApiClient } from '@/api/client';
import type { components } from '@/api/schema.g';
import type { PlayEvent, PlayEventBatchResult, PlayEventSender } from '../domain/playEvent';

type WirePlaybackEvent = components['schemas']['PlaybackEvent'];
type WirePlaybackEventBatch = components['schemas']['PlaybackEventBatch'];

/**
 * `POST /playback/events`, one batch.
 *
 * `source` is a member of every `PlaybackEvent` in the contract, and `PlaybackEventBatch` is
 * `{ events }` with `additionalProperties: false` (`docs/api/openapi.yaml`), so a batch-level
 * `source` is a 400 that loses the whole flush. The body type below is the generated one, so the
 * envelope cannot drift from the document again: an extra key does not compile.
 */
export class ApiPlayEventSender implements PlayEventSender {
  constructor(private readonly api: ApiClient) {}

  async send({ events }: { deviceId: string; events: PlayEvent[] }): Promise<PlayEventBatchResult> {
    const body: WirePlaybackEventBatch = { events: events.map(toWireEvent) };
    const response = await this.api.request<{ accepted?: number; duplicates?: number }>(
      '/playback/events',
      {
        method: 'POST',
        body,
      },
    );
    return { accepted: response?.accepted ?? 0, duplicates: response?.duplicates ?? 0 };
  }
}

/**
 * The domain event and the wire event carry the same members; mapping field by field is what makes
 * the compiler the check, and it keeps a future domain-only field off the wire.
 */
function toWireEvent(event: PlayEvent): WirePlaybackEvent {
  return {
    eventId: event.eventId,
    deviceId: event.deviceId,
    trackId: event.trackId,
    startedAt: event.startedAt,
    msPlayed: event.msPlayed,
    completed: event.completed,
    ...(event.positionMs === undefined ? {} : { positionMs: event.positionMs }),
    source: event.source,
  };
}
