import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:berrydisco/core/errors/api_failure.dart';
import 'package:berrydisco/features/library/domain/entities.dart';
import 'package:berrydisco/features/player/domain/player_machine.dart';
import 'package:berrydisco/features/player/domain/player_state.dart';
import 'package:berrydisco/features/player/presentation/player_providers.dart';
import 'package:berrydisco/features/telemetry/domain/play_telemetry.dart';
import 'package:berrydisco/features/telemetry/presentation/telemetry_providers.dart';

import '../../support/fake_player.dart';

/// The queue rules of `DESIGN.md` §5.6 and the telemetry contract, with a fake
/// audio engine: no device, no socket, no plugin.
void main() {
  late FakeAudioEngine engine;
  late FakePlayEventSender sender;
  late PlayTelemetry telemetry;
  late DateTime clock;
  late PlayerMachine machine;

  setUp(() {
    engine = FakeAudioEngine();
    sender = FakePlayEventSender();
    clock = DateTime.utc(2026, 12, 5, 12);
    telemetry = PlayTelemetry(
      sender: sender,
      deviceId: () async => 'device-1',
      now: () => clock,
      newEventId: () =>
          'event-${sender.sent.length}-${clock.microsecondsSinceEpoch}',
    );
    machine = PlayerMachine(
      engine: engine,
      telemetry: telemetry,
      streamUrl: (track) async => 'http://127.0.0.1:9/${track.id}',
      now: () => clock,
    );
  });

  tearDown(() async {
    await machine.dispose();
  });

  /// Lets the machine's stream listeners run before the assertions.
  Future<void> settle() => Future<void>.delayed(Duration.zero);

  test(
    'playing a queue loads the row, plays it and trusts the server duration',
    () async {
      await machine.playQueue(
        <Track>[
          trackFixture(id: 't1', durationMs: 293000),
          trackFixture(id: 't2'),
        ],
        startIndex: 0,
        context: 'Selected Ambient Works 85-92',
      );
      await settle();

      expect(engine.loadedUrls, hasLength(1));
      expect(engine.loadedUrls.single, endsWith('/t1'));
      expect(machine.state.value.phase, PlayerPhase.playing);
      expect(machine.state.value.current?.id, 't1');
      expect(machine.state.value.context, 'Selected Ambient Works 85-92');
      // The engine reported four minutes; the server said 293 000 ms.
      expect(machine.state.value.durationMs, 293000);
    },
  );

  test(
    'a listen is recorded once, with the milliseconds actually played',
    () async {
      await machine.playQueue(<Track>[trackFixture(id: 't1')]);
      await settle();

      clock = clock.add(const Duration(seconds: 42));
      await machine.pause();
      await telemetry.flush(force: true);

      expect(sender.sent, hasLength(1));
      expect(sender.sent.single.trackId, 't1');
      expect(sender.sent.single.msPlayed, 42000);
      expect(sender.sent.single.completed, isFalse);

      // Pausing twice does not record a second, empty play.
      await machine.pause();
      await telemetry.flush(force: true);
      expect(sender.sent, hasLength(1));
    },
  );

  test(
    'reaching the end of a track advances and records a completed play',
    () async {
      await machine.playQueue(<Track>[
        trackFixture(id: 't1'),
        trackFixture(id: 't2'),
      ]);
      await settle();

      clock = clock.add(const Duration(minutes: 4));
      engine.emitCompleted();
      await settle();
      await settle();
      await telemetry.flush(force: true);

      expect(sender.sent.single.completed, isTrue);
      expect(sender.sent.single.msPlayed, 240000);
      expect(machine.state.value.current?.id, 't2');
      expect(engine.loadedUrls.last, endsWith('/t2'));
    },
  );

  test('the queue is linear: next on the last item stops at its end', () async {
    await machine.playQueue(<Track>[
      trackFixture(id: 't1'),
      trackFixture(id: 't2', durationMs: 1000),
    ], startIndex: 1);
    await settle();

    await machine.next();
    await settle();

    expect(machine.state.value.current?.id, 't2');
    expect(machine.state.value.phase, PlayerPhase.paused);
    expect(machine.state.value.positionMs, machine.state.value.durationMs);
    expect(
      engine.loadedUrls,
      hasLength(1),
      reason: 'no wrap-around in the MVP',
    );
  });

  test(
    'previous restarts after three seconds and steps back before it',
    () async {
      await machine.playQueue(<Track>[
        trackFixture(id: 't1'),
        trackFixture(id: 't2'),
      ], startIndex: 1);
      await settle();

      // Under the threshold: go back one item.
      engine.emitPosition(const Duration(seconds: 2));
      await settle();
      await machine.previous();
      await settle();
      expect(machine.state.value.current?.id, 't1');

      // Over the threshold: restart the same item instead.
      engine.emitPosition(const Duration(seconds: 9));
      await settle();
      await machine.previous();
      await settle();
      expect(machine.state.value.current?.id, 't1');
      expect(machine.state.value.positionMs, 0);
    },
  );

  test('seeking is clamped to the track', () async {
    await machine.playQueue(<Track>[trackFixture(id: 't1', durationMs: 10000)]);
    await settle();

    await machine.seek(const Duration(seconds: 45));
    expect(machine.state.value.positionMs, 10000);

    await machine.seek(const Duration(seconds: -5));
    expect(machine.state.value.positionMs, 0);
  });

  test(
    'buffering is its own phase, and a failed load offers a retry',
    () async {
      engine.loadError = const NetworkFailure(host: '127.0.0.1');
      await machine.playQueue(<Track>[trackFixture(id: 't1')]);
      await settle();

      expect(machine.state.value.phase, PlayerPhase.failed);
      expect(machine.state.value.failureMessage, 'Server unreachable. Retry.');

      engine.loadError = null;
      await machine.retry();
      await settle();

      expect(machine.state.value.phase, PlayerPhase.playing);
      expect(machine.state.value.failureMessage, isNull);
    },
  );

  test('the player is one object per process: a rebuild does not restart it', () async {
    final localEngine = FakeAudioEngine();
    final localTelemetry = PlayTelemetry(
      sender: FakePlayEventSender(),
      deviceId: () async => 'device-1',
      now: () => clock,
    );
    final container = ProviderContainer(
      overrides: [
        audioEngineProvider.overrideWithValue(localEngine),
        playTelemetryProvider.overrideWithValue(localTelemetry),
      ],
    );
    addTearDown(container.dispose);

    final notifier = container.read(playerControllerProvider.notifier);
    await notifier.playQueue(<Track>[trackFixture(id: 't1')]);
    await settle();

    // Re-reading is what a rebuild does; the machine and its queue must not be
    // rebuilt or reloaded.
    final again = container.read(playerControllerProvider.notifier);
    final state = container.read(playerControllerProvider);

    expect(identical(notifier, again), isTrue);
    expect(state.current?.id, 't1');
    expect(state.phase, PlayerPhase.playing);
    expect(localEngine.loadedUrls, hasLength(1));
    expect(container.read(playerMachineProvider).state.value.current?.id, 't1');
  });
}
