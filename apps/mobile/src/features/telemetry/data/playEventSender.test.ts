/**
 * The wire half of playback telemetry: `POST /playback/events` with the events in order and
 * `source` on every event (`API.md` §10, `openapi.yaml` → `PlaybackEvent`) and the
 * accepted/duplicates counts coming back.
 *
 * The service tests assert *what* is batched; this one asserts the envelope the server reads. The
 * contract puts `source` on the event and nowhere else — `PlaybackEventBatch` is `{ events }` with
 * `additionalProperties: false`, so a batch-level `source` answers 400 and the flush is lost.
 */

import type { ApiClient } from '@/api/client';

import type { PlayEvent } from '../domain/playEvent';
import { ApiPlayEventSender } from './playEventSender';

const DEVICE_ID = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a05';

const event = (eventId: string, trackId: string): PlayEvent => ({
  eventId,
  deviceId: DEVICE_ID,
  trackId,
  startedAt: '2026-12-05T09:59:30.000Z',
  msPlayed: 30_000,
  completed: false,
  source: 'android',
});

/** What the sender hands the shared client: the only two things it chooses. */
type SentRequest = { method?: string; body?: unknown };

function senderWith(response: unknown) {
  const sent: SentRequest[] = [];
  const request = jest.fn(async (_path: string, options: SentRequest) => {
    sent.push(options);
    return response;
  });
  // The sender only calls `request`; the rest of `ApiClient` is the shared client's business.
  const sender = new ApiPlayEventSender({ request } as unknown as ApiClient);
  return { sender, request, sent };
}

describe('ApiPlayEventSender', () => {
  it('posts one batch to /playback/events as {events} with source on each event and none at the top level', async () => {
    const { sender, request, sent } = senderWith({ accepted: 2, duplicates: 0 });
    const events = [event('event-0', 'track-a'), event('event-1', 'track-b')];

    const result = await sender.send({ deviceId: DEVICE_ID, events });

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[0]).toBe('/playback/events');
    expect(sent[0]?.method).toBe('POST');
    expect(sent[0]?.body).toEqual({
      events: [
        {
          eventId: 'event-0',
          deviceId: DEVICE_ID,
          trackId: 'track-a',
          startedAt: '2026-12-05T09:59:30.000Z',
          msPlayed: 30_000,
          completed: false,
          source: 'android',
        },
        {
          eventId: 'event-1',
          deviceId: DEVICE_ID,
          trackId: 'track-b',
          startedAt: '2026-12-05T09:59:30.000Z',
          msPlayed: 30_000,
          completed: false,
          source: 'android',
        },
      ],
    });
    // The envelope is exactly the document's: `events` is the only member `PlaybackEventBatch` has.
    expect(Object.keys((sent[0]?.body ?? {}) as Record<string, unknown>)).toEqual(['events']);
    expect(sent[0]?.body).not.toHaveProperty('source');
    expect(result).toEqual({ accepted: 2, duplicates: 0 });
  });

  it('reports the duplicates the server deduped on (deviceId, eventId)', async () => {
    const { sender } = senderWith({ accepted: 0, duplicates: 1 });

    await expect(sender.send({ deviceId: DEVICE_ID, events: [event('event-0', 'track-a')] })).resolves.toEqual({
      accepted: 0,
      duplicates: 1,
    });
  });

  it('answers zeros when the server sends no body', async () => {
    const { sender } = senderWith(undefined);

    await expect(sender.send({ deviceId: DEVICE_ID, events: [event('event-0', 'track-a')] })).resolves.toEqual({
      accepted: 0,
      duplicates: 0,
    });
  });
});
