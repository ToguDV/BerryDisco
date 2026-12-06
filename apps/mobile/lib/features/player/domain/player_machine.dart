import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../../../core/errors/api_failure.dart';
import '../../library/domain/entities.dart';
import '../../telemetry/domain/play_event.dart';
import '../../telemetry/domain/play_telemetry.dart';
import 'audio_engine.dart';
import 'player_state.dart';

/// Resolves the URL the engine fetches for a track.
///
/// In the app it is the local authenticated proxy (`data/stream_proxy.dart`), so
/// this file never learns what a bearer token is. A test replaces it with a
/// literal URL.
typedef StreamUrlFor = Future<String> Function(Track track);

/// The player state machine: queue, transport, position, and the one telemetry
/// call a play produces.
///
/// UI-free and plugin-free on purpose. `just_audio` and `audio_service` are
/// adapters around it (see `data/`), which is what makes the queue rules — next,
/// previous-after-three-seconds, end-of-queue, buffering, failure, one play
/// event per listen — testable without a device or a network.
final class PlayerMachine {
  PlayerMachine({
    required this.engine,
    required this.telemetry,
    required this.streamUrl,
    DateTime Function()? now,
  }) : now = now ?? DateTime.now {
    _subscriptions = <StreamSubscription<void>>[
      engine.positionStream.listen(_onPosition),
      engine.playingStream.listen(_onPlaying),
      engine.processingStream.listen(_onProcessing),
    ];
  }

  final AudioEngine engine;

  /// The only telemetry path in the client (`features/telemetry`). Every play
  /// ends here, and nothing else records a play.
  final PlayTelemetry telemetry;

  final StreamUrlFor streamUrl;

  /// Injected so a session's `msPlayed` is arithmetic, not wall-clock waiting.
  final DateTime Function() now;

  final ValueNotifier<PlayerState> state = ValueNotifier<PlayerState>(
    const PlayerState(),
  );

  late final List<StreamSubscription<void>> _subscriptions;
  _PlaySession? _session;
  bool _completedCurrent = false;
  bool _disposed = false;

  /// Starts [queue] at [startIndex] (`DESIGN.md` §5.6.1: activating a row plays
  /// it and replaces the queue with the current list in its current order).
  Future<void> playQueue(
    List<Track> queue, {
    int startIndex = 0,
    String? context,
  }) async {
    if (queue.isEmpty) return;
    final index = startIndex.clamp(0, queue.length - 1);
    _closeSession();
    state.value = PlayerState(
      queue: List<Track>.unmodifiable(queue),
      index: index,
      phase: PlayerPhase.loading,
      durationMs: queue[index].durationMs,
      context: context,
    );
    await _loadCurrent();
  }

  /// Play/pause. Called by the transport, the notification and the lock screen.
  Future<void> toggle() async {
    final current = state.value;
    if (current.phase == PlayerPhase.failed) return retry();
    if (current.current == null) return;
    if (current.isPlaying) return pause();
    return resume();
  }

  Future<void> resume() async {
    if (state.value.current == null) return;
    if (state.value.phase == PlayerPhase.failed) return retry();
    switch (state.value.phase) {
      case PlayerPhase.idle:
        return;
      case PlayerPhase.loading:
        // The load path starts playback when it settles; asking twice would
        // double-start and double-record the session.
        return;
      default:
        break;
    }
    await engine.play();
    _openSession();
    state.value = state.value.copyWith(
      phase: PlayerPhase.playing,
      clearFailure: true,
    );
  }

  Future<void> pause() async {
    await engine.pause();
    // A pause ends the listen as far as telemetry is concerned: the event is
    // flushed with the milliseconds actually played instead of waiting for a
    // boundary that a process kill may never reach.
    _closeSession();
    if (state.value.current == null) return;
    state.value = state.value.copyWith(phase: PlayerPhase.paused);
  }

  /// Next item. With no next item the queue stops on the last one (linear queue,
  /// no repeat: `PRODUCT_SPEC.md` §6.1).
  Future<void> next() async {
    final current = state.value;
    if (!current.hasNext) {
      await engine.pause();
      _closeSession();
      state.value = state.value.copyWith(
        phase: PlayerPhase.paused,
        positionMs: state.value.durationMs,
      );
      return;
    }
    await _moveTo(current.index + 1);
  }

  /// Previous item, or restart the current one when more than three seconds have
  /// played (`DESIGN.md` §5.6.5).
  Future<void> previous() async {
    final current = state.value;
    if (current.current == null) return;
    if (current.positionMs > _restartThresholdMs || current.index == 0) {
      await seek(Duration.zero);
      return;
    }
    await _moveTo(current.index - 1);
  }

  /// Seeks within the current track, clamped to its length.
  Future<void> seek(Duration position) async {
    final current = state.value;
    if (current.current == null) return;
    final limit = current.durationMs <= 0
        ? position.inMilliseconds
        : current.durationMs;
    final clamped = position.inMilliseconds.clamp(0, limit);
    // Optimistic: the thumb moves now and the engine catches up, which is what
    // `DESIGN.md` §5.6.4 asks for.
    state.value = state.value.copyWith(positionMs: clamped);
    try {
      await engine.seek(Duration(milliseconds: clamped));
    } on Object {
      // A failed seek leaves the reported position where the engine is; the next
      // position tick corrects the thumb and no error surface is created for a
      // gesture the user can simply repeat.
    }
  }

  /// Loads the current item again after a failure.
  Future<void> retry() async {
    if (state.value.current == null) return;
    state.value = state.value.copyWith(
      phase: PlayerPhase.loading,
      clearFailure: true,
      positionMs: 0,
    );
    await _loadCurrent();
  }

  /// Stops playback and empties the queue: the mini player disappears.
  Future<void> stop() async {
    _closeSession();
    await engine.stop();
    if (_disposed) return;
    state.value = const PlayerState();
  }

  Future<void> dispose() async {
    if (_disposed) return;
    _disposed = true;
    _closeSession();
    for (final subscription in _subscriptions) {
      await subscription.cancel();
    }
    await engine.dispose();
  }

  /// Restart threshold for the previous button. A constant of the transport, not
  /// a visual value.
  static const int _restartThresholdMs = 3000;

  Future<void> _moveTo(int index) async {
    final current = state.value;
    if (index < 0 || index >= current.queue.length) return;
    _closeSession();
    final track = current.queue[index];
    state.value = current.copyWith(
      index: index,
      phase: PlayerPhase.loading,
      positionMs: 0,
      durationMs: track.durationMs,
      clearFailure: true,
    );
    await _loadCurrent();
  }

  Future<void> _loadCurrent() async {
    final track = state.value.current;
    if (track == null) return;
    _completedCurrent = false;
    try {
      final url = await streamUrl(track);
      if (_disposed) return;
      final duration = await engine.load(url);
      if (_disposed) return;
      final serverDuration = track.durationMs;
      state.value = state.value.copyWith(
        durationMs: serverDuration > 0
            ? serverDuration
            : (duration?.inMilliseconds ?? 0),
        phase: PlayerPhase.paused,
      );
      await engine.play();
      if (_disposed) return;
      _openSession();
      state.value = state.value.copyWith(phase: PlayerPhase.playing);
    } on ApiFailure catch (failure) {
      _fail(failure.message);
    } on Object {
      _fail('Could not play this file.');
    }
  }

  void _fail(String message) {
    if (_disposed) return;
    _closeSession();
    state.value = state.value.copyWith(
      phase: PlayerPhase.failed,
      failureMessage: message,
      positionMs: 0,
    );
  }

  void _onPosition(Duration position) {
    if (_disposed) return;
    final current = state.value;
    if (current.current == null) return;
    state.value = current.copyWith(positionMs: position.inMilliseconds);
  }

  void _onPlaying(bool playing) {
    if (_disposed) return;
    final current = state.value;
    if (current.current == null) return;
    if (playing) {
      _openSession();
      if (current.phase != PlayerPhase.playing) {
        state.value = current.copyWith(phase: PlayerPhase.playing);
      }
      return;
    }
    _closeSession();
    if (current.phase == PlayerPhase.playing ||
        current.phase == PlayerPhase.buffering) {
      state.value = current.copyWith(phase: PlayerPhase.paused);
    }
  }

  void _onProcessing(AudioProcessing processing) {
    if (_disposed) return;
    final current = state.value;
    switch (processing) {
      case AudioProcessing.completed:
        if (current.current == null || _completedCurrent) return;
        _completedCurrent = true;
        // Reaching the end is the one event that is unambiguously completed.
        _closeSession(completed: true);
        unawaited(next());
      case AudioProcessing.buffering:
        if (current.current == null) return;
        state.value = current.copyWith(phase: PlayerPhase.buffering);
      case AudioProcessing.loading:
        if (current.current == null) return;
        if (current.phase == PlayerPhase.idle) return;
        state.value = current.copyWith(phase: PlayerPhase.loading);
      case AudioProcessing.ready:
      case AudioProcessing.idle:
        if (current.current == null) return;
        final phase = engine.playing ? PlayerPhase.playing : PlayerPhase.paused;
        if (current.phase == PlayerPhase.loading ||
            current.phase == PlayerPhase.buffering) {
          state.value = current.copyWith(phase: phase);
        }
    }
  }

  void _openSession() {
    final track = state.value.current;
    if (track == null) return;
    final session = _session;
    if (session != null && session.trackId == track.id) {
      session.start(now());
      return;
    }
    _closeSession();
    final fresh = _PlaySession(trackId: track.id, startedAt: now())
      ..start(now());
    _session = fresh;
  }

  /// Closes the open listen and records it. A play that reported no milliseconds
  /// records nothing: the contract has no event with `msPlayed: 0` worth sending.
  void _closeSession({bool completed = false}) {
    final session = _session;
    if (session == null) return;
    _session = null;
    final playedMs = session.stop(now());
    if (playedMs <= 0) return;
    telemetry.record(
      PlayEventDraft(
        trackId: session.trackId,
        startedAt: session.startedAt,
        msPlayed: playedMs,
        completed: completed,
      ),
    );
  }
}

/// One listen: which track, when it started, and the milliseconds actually
/// played across pauses.
final class _PlaySession {
  _PlaySession({required this.trackId, required this.startedAt});

  final String trackId;
  final DateTime startedAt;

  int _playedMs = 0;
  DateTime? _runningSince;

  void start(DateTime now) => _runningSince ??= now;

  int stop(DateTime now) {
    final since = _runningSince;
    if (since != null) {
      _playedMs += now.difference(since).inMilliseconds;
      _runningSince = null;
    }
    return _playedMs;
  }
}
