import type { NetworkFailure } from '@/core/errors/apiFailure';
import { PlayerMachine } from '../domain/playerMachine';
import { FakePlayerEngine, RecordingTelemetry, trackFixture } from './playerFakes';

/**
 * The queue rules of `DESIGN.md` §5.6 and the telemetry contract, against the whole state
 * machine with a fake engine: no device, no socket, no plugin. Ported one-for-one from the
 * Flutter client's `player_state_machine_test.dart`, because a port that changes the rules is a
 * different player.
 */

const START = Date.UTC(2026, 11, 5, 12, 0, 0);

/** Lets the machine's async continuations run before the assertions. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('PlayerMachine', () => {
  let engine: FakePlayerEngine;
  let telemetry: RecordingTelemetry;
  let clock: number;
  let machine: PlayerMachine;

  beforeEach(() => {
    engine = new FakePlayerEngine();
    telemetry = new RecordingTelemetry();
    clock = START;
    machine = new PlayerMachine({
      engine,
      telemetry,
      streamSource: async (track) => ({
        uri: `http://127.0.0.1:9/${track.id}`,
        headers: { Authorization: 'Bearer test-token' },
      }),
      now: () => clock,
    });
  });

  afterEach(async () => {
    await machine.dispose();
  });

  it('playing a queue loads the row, plays it and trusts the server duration', async () => {
    await machine.playQueue(
      [trackFixture({ id: 't1', durationMs: 293_000 }), trackFixture({ id: 't2' })],
      { startIndex: 0, context: 'Selected Ambient Works 85-92' },
    );
    await settle();

    expect(engine.loadedUris).toHaveLength(1);
    expect(engine.loadedUris[0]).toBe('http://127.0.0.1:9/t1');
    expect(machine.state.phase).toBe('playing');
    expect(machine.state.queue[machine.state.index]?.id).toBe('t1');
    expect(machine.state.context).toBe('Selected Ambient Works 85-92');
    // The engine reported four minutes; the server said 293 000 ms.
    expect(machine.state.durationMs).toBe(293_000);
  });

  it('a listen is recorded once, with the milliseconds actually played', async () => {
    await machine.playQueue([trackFixture({ id: 't1' })]);
    await settle();

    clock += 42_000;
    await machine.pause();

    expect(telemetry.drafts).toHaveLength(1);
    expect(telemetry.drafts[0]).toEqual({
      trackId: 't1',
      startedAt: new Date(START).toISOString(),
      msPlayed: 42_000,
      completed: false,
      // The playhead travels with the listen, so another device can continue here
      // (`GET /server/playback`, API.md §8.5). It is 0 because this fake engine never ticked.
      positionMs: 0,
    });

    // Pausing twice does not record a second, empty play.
    await machine.pause();
    expect(telemetry.drafts).toHaveLength(1);
  });

  it('reaching the end of a track advances and records a completed play', async () => {
    await machine.playQueue([trackFixture({ id: 't1' }), trackFixture({ id: 't2' })]);
    await settle();

    clock += 4 * 60 * 1000;
    engine.emitCompleted();
    await settle();
    await settle();

    expect(telemetry.drafts).toHaveLength(1);
    expect(telemetry.drafts[0]?.completed).toBe(true);
    expect(telemetry.drafts[0]?.msPlayed).toBe(240_000);
    expect(machine.state.queue[machine.state.index]?.id).toBe('t2');
    expect(engine.loadedUris[engine.loadedUris.length - 1]).toBe('http://127.0.0.1:9/t2');
  });

  it('the queue is linear: next on the last item stops at its end', async () => {
    await machine.playQueue(
      [trackFixture({ id: 't1' }), trackFixture({ id: 't2', durationMs: 1_000 })],
      { startIndex: 1 },
    );
    await settle();

    await machine.next();
    await settle();

    expect(machine.state.queue[machine.state.index]?.id).toBe('t2');
    expect(machine.state.phase).toBe('paused');
    expect(machine.state.positionMs).toBe(machine.state.durationMs);
    expect(engine.loadedUris).toHaveLength(1);
  });

  it('previous restarts after three seconds and steps back before it', async () => {
    await machine.playQueue([trackFixture({ id: 't1' }), trackFixture({ id: 't2' })], {
      startIndex: 1,
    });
    await settle();

    // Exactly the threshold is not "after" it: the comparison is strict, so this steps back.
    engine.emitPosition(3_000);
    await settle();
    await machine.previous();
    await settle();
    expect(machine.state.queue[machine.state.index]?.id).toBe('t1');

    // Over the threshold: restart the current item instead.
    await machine.playQueue([trackFixture({ id: 't1' }), trackFixture({ id: 't2' })], {
      startIndex: 1,
    });
    await settle();
    engine.emitPosition(9_000);
    await settle();
    await machine.previous();
    await settle();
    expect(machine.state.queue[machine.state.index]?.id).toBe('t2');
    expect(machine.state.positionMs).toBe(0);
  });

  it('seeking is clamped to the track', async () => {
    await machine.playQueue([trackFixture({ id: 't1', durationMs: 10_000 })]);
    await settle();

    await machine.seek(45_000);
    expect(machine.state.positionMs).toBe(10_000);

    await machine.seek(-5_000);
    expect(machine.state.positionMs).toBe(0);
  });

  it('buffering is its own phase, and a failed load offers a retry', async () => {
    await machine.playQueue([trackFixture({ id: 't1' })]);
    await settle();

    engine.emitProcessing('buffering');
    await settle();
    expect(machine.state.phase).toBe('buffering');

    const unreachable: NetworkFailure = { kind: 'network', host: '127.0.0.1' };
    engine.loadError = unreachable;
    await machine.playQueue([trackFixture({ id: 't1' })]);
    await settle();
    expect(machine.state.phase).toBe('failed');
    expect(machine.state.failureMessage).toBe('Server unreachable. Retry.');

    engine.loadError = null;
    await machine.retry();
    await settle();
    expect(machine.state.phase).toBe('playing');
    expect(machine.state.failureMessage).toBeNull();
  });

  it('a library delete takes the removed tracks out of the queue and stops on the playhead', async () => {
    await machine.playQueue([
      trackFixture({ id: 't1' }),
      trackFixture({ id: 't2' }),
      trackFixture({ id: 't3' }),
    ], { startIndex: 1 });
    await settle();
    expect(machine.state.queue.map((track) => track.id)).toEqual(['t1', 't2', 't3']);
    expect(machine.state.phase).toBe('playing');

    // A row behind the playhead leaves: the cursor follows the same track, not the same index.
    await machine.removeTracks(['t1']);
    await settle();
    expect(machine.state.queue.map((track) => track.id)).toEqual(['t2', 't3']);
    expect(machine.state.queue[machine.state.index]?.id).toBe('t2');
    expect(machine.state.phase).toBe('playing');

    // The playhead itself is deleted: playback stops, the queue keeps what is left.
    await machine.removeTracks(['t2']);
    await settle();
    expect(machine.state.queue.map((track) => track.id)).toEqual(['t3']);
    expect(machine.state.phase).toBe('paused');
    expect(machine.state.positionMs).toBe(0);
    expect(machine.state.durationMs).toBe(machine.state.queue[0]?.durationMs);
    expect(engine.loadedUris).toHaveLength(1);

    // Removing the last one empties the queue, and an id that is not queued changes nothing.
    await machine.removeTracks(['t9']);
    expect(machine.state.queue.map((track) => track.id)).toEqual(['t3']);
    await machine.removeTracks(['t3']);
    expect(machine.state.queue).toEqual([]);
    expect(machine.state.phase).toBe('idle');
  });

  it('the player is one object per process: a second subscriber does not restart it', async () => {
    await machine.playQueue([trackFixture({ id: 't1' })]);
    await settle();
    expect(engine.loadedUris).toHaveLength(1);

    // Subscribing is what a rebuild does; the machine and its queue must not be rebuilt or
    // reloaded, and the new listener must see the next change rather than a fresh load.
    const seen: number[] = [];
    const unsubscribe = machine.subscribe((state) => seen.push(state.positionMs));

    engine.emitPosition(1_000);
    await settle();
    expect(seen).toEqual([1_000]);
    expect(engine.loadedUris).toHaveLength(1);
    expect(machine.state.queue[machine.state.index]?.id).toBe('t1');
    expect(machine.state.phase).toBe('playing');

    unsubscribe();
    engine.emitPosition(2_000);
    await settle();
    expect(seen).toEqual([1_000]);
  });

  it('records the playhead with the listen, which is what another device resumes from', async () => {
    await machine.playQueue([trackFixture({ id: 't1', durationMs: 293_000 })]);
    await settle();

    clock += 20_000;
    engine.emitPosition(183_000);
    await settle();
    await machine.pause();

    expect(telemetry.drafts[0]?.positionMs).toBe(183_000);
  });

  it('shuffle fixes a seeded order with the start row first and makes Previous follow it', async () => {
    const shuffled = new PlayerMachine({
      engine,
      telemetry,
      streamSource: async (track) => ({ uri: `http://127.0.0.1:9/${track.id}`, headers: {} }),
      now: () => clock,
      newSeed: () => 1234,
    });
    const queue = ['t1', 't2', 't3', 't4', 't5'].map((id) => trackFixture({ id }));

    await shuffled.playQueue(queue, { startIndex: 2, shuffle: true });
    await settle();

    const order = shuffled.state.order;
    // Every row exactly once, and the row the user tapped is first.
    expect([...order].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4]);
    expect(order[0]).toBe(2);
    expect(shuffled.state.queue[shuffled.state.index]?.id).toBe('t3');

    // Next walks the permutation, not the queue.
    await shuffled.next();
    await settle();
    expect(shuffled.state.index).toBe(order[1]);

    // Previous walks it backwards — this is the rule the deferral register asked for.
    await shuffled.previous();
    await settle();
    expect(shuffled.state.index).toBe(2);

    // Past three seconds, Previous restarts the row instead of moving.
    engine.emitPosition(4_000);
    await settle();
    await shuffled.previous();
    await settle();
    expect(shuffled.state.index).toBe(2);
    expect(engine.seekCalls.at(-1)).toBe(0);

    await shuffled.dispose();
  });

  it('turning shuffle on keeps the playing row, and turning it off restores the queue order', async () => {
    await machine.playQueue(['t1', 't2', 't3', 't4'].map((id) => trackFixture({ id })));
    await settle();
    await machine.next();
    await settle();
    expect(machine.state.index).toBe(1);

    machine.setShuffle(true);
    expect(machine.state.shuffle).toBe(true);
    expect(machine.state.order[0]).toBe(1);
    expect(machine.state.index).toBe(1);
    expect(machine.state.phase).toBe('playing');

    machine.setShuffle(false);
    expect(machine.state.shuffle).toBe(false);
    expect(machine.state.order).toEqual([0, 1, 2, 3]);
    expect(machine.state.index).toBe(1);
  });

  it('repeat all wraps the order and repeat one replays the row that ended', async () => {
    await machine.playQueue([trackFixture({ id: 't1' }), trackFixture({ id: 't2' })]);
    await settle();
    await machine.next();
    await settle();
    expect(machine.state.index).toBe(1);

    // all: a completion on the last row of the order wraps to its head.
    machine.setRepeat('all');
    clock += 10_000;
    engine.emitCompleted();
    await settle();
    await settle();
    expect(machine.state.index).toBe(0);
    expect(machine.state.phase).toBe('playing');

    // one: the row that ended is restarted, without reloading the source, and the next
    // completion is handled too rather than swallowed by the once-per-track guard.
    machine.setRepeat('one');
    const loads = engine.loadedUris.length;
    clock += 10_000;
    engine.emitCompleted();
    await settle();
    await settle();
    expect(machine.state.index).toBe(0);
    expect(engine.loadedUris).toHaveLength(loads);
    expect(engine.seekCalls.at(-1)).toBe(0);
    expect(machine.state.phase).toBe('playing');
    expect(telemetry.drafts.filter((draft) => draft.completed)).toHaveLength(2);

    clock += 10_000;
    engine.emitCompleted();
    await settle();
    await settle();
    expect(telemetry.drafts.filter((draft) => draft.completed)).toHaveLength(3);
  });

  it('repeat off stops on the last row of the order instead of wrapping', async () => {
    await machine.playQueue([trackFixture({ id: 't1' }), trackFixture({ id: 't2' })]);
    await settle();
    await machine.next();
    await settle();

    clock += 10_000;
    engine.emitCompleted();
    await settle();
    await settle();

    expect(machine.state.index).toBe(1);
    expect(machine.state.phase).toBe('paused');
    expect(telemetry.drafts.at(-1)?.completed).toBe(true);
  });

  it('offers another device\'s position, ignoring this device and finished listens', async () => {
    const withResume = new PlayerMachine({
      engine,
      telemetry,
      streamSource: async (track) => ({ uri: `http://127.0.0.1:9/${track.id}`, headers: {} }),
      now: () => clock,
      resumeFor: async () => ({ positionMs: 120_000 }),
    });

    await withResume.playQueue([trackFixture({ id: 't1', durationMs: 293_000 })]);
    await settle();
    await settle();

    expect(withResume.state.resume).toEqual({ positionMs: 120_000 });
    await withResume.acceptResume();
    expect(engine.seekCalls.at(-1)).toBe(120_000);
    expect(withResume.state.resume).toBeNull();

    // A lookup that answers with a position inside the intro is not an offer.
    const tooEarly = new PlayerMachine({
      engine,
      telemetry,
      streamSource: async (track) => ({ uri: `http://127.0.0.1:9/${track.id}`, headers: {} }),
      now: () => clock,
      resumeFor: async () => ({ positionMs: 900 }),
    });
    await tooEarly.playQueue([trackFixture({ id: 't1', durationMs: 293_000 })]);
    await settle();
    await settle();
    expect(tooEarly.state.resume).toBeNull();

    await withResume.dispose();
    await tooEarly.dispose();
  });

  it('fires onStop on stop and dispose, but not on pause (the track is still loaded)', async () => {
    const onStop = jest.fn();
    const pinned = new PlayerMachine({
      engine,
      telemetry,
      streamSource: async (track) => ({ uri: `http://127.0.0.1:9/${track.id}`, headers: {} }),
      now: () => clock,
      onStop,
    });

    await pinned.playQueue([trackFixture({ id: 't1' })]);
    await settle();
    await pinned.pause();
    expect(onStop).not.toHaveBeenCalled();

    await pinned.stop();
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(pinned.state.queue).toEqual([]);

    await pinned.dispose();
    expect(onStop).toHaveBeenCalledTimes(2);

    // A second dispose is a no-op and must not fire again.
    await pinned.dispose();
    expect(onStop).toHaveBeenCalledTimes(2);
  });
});
