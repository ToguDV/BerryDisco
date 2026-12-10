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
});
