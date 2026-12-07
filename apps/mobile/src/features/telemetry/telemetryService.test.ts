/**
 * The playback telemetry contract, ported from the Flutter suite
 * (`test/features/telemetry/play_telemetry_test.dart`).
 *
 * Every test drives the real `TelemetryService` and the real `TelemetryBuffer`; only the clock,
 * the event-id mint and the sender are fakes. That is the whole point of the port: the rules
 * (ten events or thirty seconds, background flush, id reuse on retry, 200/7-day bounds) are the
 * behaviour the server depends on, and none of them live in the fake.
 */

import { serverFailure, type ApiFailure } from '@/core/errors/apiFailure';

import type {
  PlayEvent,
  PlayEventBatchResult,
  PlayEventDraft,
  PlayEventSender,
} from './domain/playEvent';
import { TelemetryBuffer } from './domain/telemetryBuffer';
import { TelemetryService } from './telemetryService';

const DEVICE_ID = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a05';
/** 2026-12-05T10:00:00Z, the Flutter suite's `FakeClock` start. */
const START = Date.UTC(2026, 11, 5, 10);

/** A clock a test moves by hand. */
class FakeClock {
  constructor(private millis: number = START) {}

  readonly now = (): number => this.millis;

  advance(ms: number): void {
    this.millis += ms;
  }
}

/** The sender, scripted: every batch it did answer, and the failure it should throw. */
class FakePlayEventSender implements PlayEventSender {
  failure: ApiFailure | null = null;
  readonly batches: PlayEvent[][] = [];
  devices = 0;
  lastDeviceId: string | null = null;

  async send(input: { deviceId: string; events: PlayEvent[] }): Promise<PlayEventBatchResult> {
    this.devices += 1;
    this.lastDeviceId = input.deviceId;
    if (this.failure) throw this.failure;
    this.batches.push(input.events);
    return { accepted: input.events.length, duplicates: 0 };
  }
}

/** A deterministic event id, so a retry can be compared with the first attempt. */
function idSequence(): () => string {
  let next = 0;
  return () => `event-${next++}`;
}

describe('playback telemetry batching', () => {
  let clock: FakeClock;
  let sender: FakePlayEventSender;

  const build = (): TelemetryService =>
    new TelemetryService({
      sender,
      deviceId: async () => DEVICE_ID,
      now: clock.now,
      newEventId: idSequence(),
    });

  const draft = (overrides: { trackId?: string; msPlayed?: number } = {}): PlayEventDraft => {
    const msPlayed = overrides.msPlayed ?? 30_000;
    return {
      trackId: overrides.trackId ?? 'track-1',
      startedAt: new Date(clock.now() - msPlayed).toISOString(),
      msPlayed,
      completed: false,
    };
  };

  /** `noUncheckedIndexedAccess` is on, and a missing batch is a failing test, not a `!`. */
  const onlyBatch = (): PlayEvent[] => {
    const batch = sender.batches[0];
    if (!batch) throw new Error('no batch was sent');
    return batch;
  };

  beforeEach(() => {
    clock = new FakeClock();
    sender = new FakePlayEventSender();
  });

  it('ten events flush without waiting for the interval', async () => {
    const telemetry = build();
    for (let index = 0; index < 10; index += 1) telemetry.record(draft());
    expect(telemetry.pending).toBe(10);

    await telemetry.tick();

    expect(sender.batches).toHaveLength(1);
    expect(onlyBatch()).toHaveLength(10);
    expect(telemetry.pending).toBe(0);
    expect(sender.lastDeviceId).toBe(DEVICE_ID);
  });

  it('three events wait 29 seconds and flush on the thirtieth', async () => {
    const telemetry = build();
    for (let index = 0; index < 3; index += 1) telemetry.record(draft());

    clock.advance(29_000);
    await telemetry.tick();
    expect(sender.batches).toHaveLength(0);

    clock.advance(1_000);
    await telemetry.tick();
    expect(sender.batches).toHaveLength(1);
    expect(onlyBatch()).toHaveLength(3);
  });

  it('going to the background flushes a single event immediately', async () => {
    const telemetry = build();
    telemetry.record(draft());

    // A tick would not flush yet; the lifecycle callback must.
    await telemetry.tick();
    expect(sender.batches).toHaveLength(0);

    await telemetry.onBackground();
    expect(onlyBatch()).toHaveLength(1);
    expect(telemetry.pending).toBe(0);
  });

  it('an empty buffer sends nothing', async () => {
    const telemetry = build();

    await telemetry.onBackground();
    await telemetry.tick();

    expect(sender.devices).toBe(0);
  });

  it('a batch carries the contract fields, in the order they were played', async () => {
    const telemetry = build();
    telemetry.record(draft({ trackId: 'track-a' }));
    telemetry.record(draft({ trackId: 'track-b', msPlayed: 60_000 }));
    clock.advance(30_000);
    await telemetry.tick();

    const batch = onlyBatch();
    expect(batch.map((event) => event.trackId)).toEqual(['track-a', 'track-b']);
    expect(batch[0]?.eventId).toBe('event-0');
    expect(batch[0]?.deviceId).toBe(DEVICE_ID);
    expect(batch[1]?.msPlayed).toBe(60_000);
    // The draft is stamped by the service as it was recorded, in UTC, at the contract's shape.
    expect(new Date(batch[1]?.startedAt ?? '').toISOString()).toBe(batch[1]?.startedAt);
    expect(batch[1]?.completed).toBe(false);
    expect(Object.keys(batch[1] ?? {}).sort()).toEqual(
      ['completed', 'deviceId', 'eventId', 'msPlayed', 'source', 'startedAt', 'trackId'].sort(),
    );
  });

  it('stamps source on every event of a flushed batch and empties the buffer only on 202', async () => {
    const telemetry = build();
    sender.failure = serverFailure(503, 'service_unavailable');
    telemetry.record(draft({ trackId: 'track-a' }));
    telemetry.record(draft({ trackId: 'track-b' }));
    clock.advance(30_000);

    // Refused, not accepted: the events stay buffered with the source they will travel with.
    await telemetry.tick();
    expect(telemetry.pending).toBe(2);

    sender.failure = null;
    clock.advance(5_000);
    await telemetry.tick();

    // `source` is a property of each `PlaybackEvent`, never of the batch (openapi.yaml).
    expect(onlyBatch().map((event) => event.source)).toEqual(['android', 'android']);
    expect(Object.keys(onlyBatch()[0] ?? {}).sort()).toEqual(
      ['completed', 'deviceId', 'eventId', 'msPlayed', 'source', 'startedAt', 'trackId'].sort(),
    );
    expect(telemetry.pending).toBe(0);
  });

  it('a retryable failure keeps the events with their ids and honours the 5 s backoff', async () => {
    const telemetry = build();
    sender.failure = serverFailure(503, 'service_unavailable');
    for (let index = 0; index < 10; index += 1) telemetry.record(draft());

    await telemetry.tick();
    expect(telemetry.pending).toBe(10);
    const firstAttempt = sender.devices;

    // Inside the backoff window: no second request yet.
    clock.advance(4_999);
    await telemetry.tick();
    expect(sender.devices).toBe(firstAttempt);

    sender.failure = null;
    clock.advance(1);
    await telemetry.tick();
    expect(sender.batches).toHaveLength(1);
    expect(onlyBatch().map((event) => event.eventId)).toEqual([
      'event-0',
      'event-1',
      'event-2',
      'event-3',
      'event-4',
      'event-5',
      'event-6',
      'event-7',
      'event-8',
      'event-9',
    ]);
    expect(telemetry.pending).toBe(0);
  });

  it('a deterministic rejection drops the batch instead of poisoning the buffer', async () => {
    const telemetry = build();
    sender.failure = serverFailure(422, 'validation_failed');
    for (let index = 0; index < 10; index += 1) telemetry.record(draft());

    await telemetry.tick();
    expect(telemetry.pending).toBe(0);

    sender.failure = null;
    telemetry.record(draft());
    clock.advance(30_000);
    await telemetry.tick();
    expect(sender.batches).toHaveLength(1);
    expect(onlyBatch()).toHaveLength(1);
  });

  it('the buffer caps at 200 events and drops the oldest', async () => {
    const telemetry = build();
    for (let index = 0; index < 205; index += 1) telemetry.record(draft({ trackId: `track-${index}` }));
    expect(telemetry.pending).toBe(200);

    for (let index = 0; index < 20; index += 1) await telemetry.tick();

    const trackIds = sender.batches.flat().map((event) => event.trackId);
    expect(trackIds).toHaveLength(200);
    expect(trackIds[0]).toBe('track-5');
  });

  it('events older than seven days are pruned before the flush decision', async () => {
    const telemetry = build();
    // Ten events, so `shouldFlushAt` is true on its own: only the prune can keep them off the wire.
    for (let index = 0; index < 10; index += 1) telemetry.record(draft({ trackId: 'stale' }));
    clock.advance(7 * 24 * 60 * 60 * 1000 + 1_000);

    await telemetry.tick();

    expect(sender.devices).toBe(0);
    expect(telemetry.pending).toBe(0);
  });

  it('a flush in flight is joined, not duplicated', async () => {
    const telemetry = build();
    for (let index = 0; index < 10; index += 1) telemetry.record(draft());

    const first = telemetry.flush();
    const second = telemetry.flush();
    await Promise.all([first, second]);

    expect(sender.devices).toBe(1);
    expect(onlyBatch()).toHaveLength(10);
  });
});

describe('telemetry buffer rules', () => {
  const event = (eventId: string, recordedAt: number) => ({
    eventId,
    draft: {
      trackId: 'track',
      startedAt: new Date(recordedAt).toISOString(),
      msPlayed: 1,
      completed: false,
    },
    recordedAt,
  });

  it('shouldFlushAt is the ten-events or thirty-seconds rule', () => {
    const buffer = new TelemetryBuffer();
    for (let index = 0; index < 9; index += 1) buffer.add(event(`event-${index}`, START));

    expect(buffer.shouldFlushAt(START + 29_000)).toBe(false);
    expect(buffer.shouldFlushAt(START + 30_000)).toBe(true);

    buffer.add(event('event-9', START + 5_000));
    expect(buffer.shouldFlushAt(START + 5_000)).toBe(true);
    expect(buffer.batch()).toHaveLength(10);
  });

  it('prunes to the seven-day window and counts what it dropped', () => {
    const buffer = new TelemetryBuffer();
    buffer.add(event('old', START));
    buffer.add(event('fresh', START + 6 * 24 * 60 * 60 * 1000));

    buffer.pruneExpired(START + 7 * 24 * 60 * 60 * 1000 + 1);

    expect(buffer.snapshot().map((entry) => entry.eventId)).toEqual(['fresh']);
    expect(buffer.dropped).toBe(1);
  });
});
