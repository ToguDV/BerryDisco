import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/errors/api_failure.dart';
import '../../../core/errors/failure_surface.dart';
import '../../../core/http/api_providers.dart';
import '../../library/domain/entities.dart';
import '../../telemetry/presentation/telemetry_providers.dart';
import '../data/berry_audio_handler.dart';
import '../data/just_audio_engine.dart';
import '../data/stream_proxy.dart';
import '../domain/audio_engine.dart';
import '../domain/player_machine.dart';
import '../domain/player_state.dart';

/// The media session, created by `AudioService.init` in `main.dart` and injected
/// here.
///
/// Null outside a device: `flutter test` never calls `AudioService.init`, so a
/// test that does not care about the notification gets the player without one,
/// and one that does overrides this with a fake.
final audioHandlerProvider = Provider<BerryAudioHandler?>((ref) => null);

/// The loopback proxy the audio engine reads from (`data/stream_proxy.dart`).
final localStreamProxyProvider = Provider<LocalStreamProxy>((ref) {
  final proxy = LocalStreamProxy(dio: ref.watch(dioProvider));
  ref.onDispose(() => unawaited(proxy.close()));
  return proxy;
});

/// The audio device. Overridden in tests with a fake engine: no platform channel,
/// no network, and a queue state machine that can be driven deterministically.
final audioEngineProvider = Provider<AudioEngine>((ref) => JustAudioEngine());

/// The player state machine, created once and kept for the life of the process.
///
/// It is a `Provider`, not a screen's state, which is what makes the queue survive
/// navigation and a rebuild: the widget tree asks this object for the current
/// snapshot, it never owns one.
final playerMachineProvider = Provider<PlayerMachine>((ref) {
  final proxy = ref.watch(localStreamProxyProvider);
  final machine = PlayerMachine(
    engine: ref.watch(audioEngineProvider),
    telemetry: ref.watch(playTelemetryProvider),
    streamUrl: (track) async => (await proxy.streamUrl(track.id)).toString(),
  );
  ref.onDispose(() => unawaited(machine.dispose()));
  return machine;
});

/// What the UI watches: the machine's snapshot, plus the commands a widget may
/// issue. A thin adapter on purpose — every rule lives in `PlayerMachine`, so a
/// test asserts the rules without a widget.
final class PlayerController extends Notifier<PlayerState> {
  PlayerMachine get _machine => ref.read(playerMachineProvider);

  @override
  PlayerState build() {
    final machine = ref.watch(playerMachineProvider);
    void onChanged() => state = machine.state.value;
    machine.state.addListener(onChanged);
    ref.onDispose(() => machine.state.removeListener(onChanged));

    // One wire to the media session: commands flow in, snapshots flow out.
    ref
        .watch(audioHandlerProvider)
        ?.attach(machine: machine, proxy: ref.watch(localStreamProxyProvider));
    return machine.state.value;
  }

  /// Plays [queue] from [startIndex]. [context] names what the queue came from
  /// ("Playing from X", DESIGN.md §5.6.3).
  Future<void> playQueue(
    List<Track> queue, {
    int startIndex = 0,
    String? context,
  }) async {
    await _machine.playQueue(queue, startIndex: startIndex, context: context);
  }

  Future<void> toggle() => _machine.toggle();

  Future<void> next() => _machine.next();

  Future<void> previous() => _machine.previous();

  Future<void> seek(Duration position) => _machine.seek(position);

  Future<void> retry() => _machine.retry();

  /// Stops playback and empties the queue; a failure while stopping lands on the
  /// one app-wide failure surface instead of a second dialog.
  Future<void> stop() async {
    try {
      await _machine.stop();
    } on ApiFailure catch (failure) {
      ref.read(failureSurfaceProvider.notifier).show(failure);
    }
  }
}

final playerControllerProvider =
    NotifierProvider<PlayerController, PlayerState>(PlayerController.new);
