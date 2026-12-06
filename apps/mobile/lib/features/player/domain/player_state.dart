import 'package:material_ui/material_ui.dart';

import '../../library/domain/entities.dart';

/// Where the player is, as one immutable value.
///
/// It is the whole player: the queue, the cursor in it, the transport phase and
/// the two numbers a transport needs. Nothing here is derived from the audio
/// plugin's own types, so a test can assert the state machine without a device
/// (`test/features/player/player_state_machine_test.dart`).
enum PlayerPhase {
  /// Nothing loaded: no queue, no track, no mini player.
  idle,

  /// A track is being prepared (the stream request is in flight).
  loading,

  /// Playing, but the engine has no data to decode yet (DESIGN.md §5.6.8).
  buffering,

  /// Decoding and audible.
  playing,

  /// Loaded, not audible. Also the phase when a queue has played to its end.
  paused,

  /// The track could not be played. [PlayerState.failureMessage] says why.
  failed;

  /// A transport is on screen.
  bool get hasTrack => this != PlayerPhase.idle;
}

/// One immutable snapshot of the player.
@immutable
final class PlayerState {
  const PlayerState({
    this.queue = const <Track>[],
    this.index = 0,
    this.phase = PlayerPhase.idle,
    this.positionMs = 0,
    this.durationMs = 0,
    this.context,
    this.failureMessage,
  });

  /// The queue in play order. Linear in the MVP: it plays in order and stops
  /// (`PRODUCT_SPEC.md` §6.1: shuffle and repeat are M3).
  final List<Track> queue;

  /// Cursor into [queue]. Meaningless when [queue] is empty.
  final int index;

  final PlayerPhase phase;

  /// Elapsed position reported by the engine, milliseconds.
  final int positionMs;

  /// Length of the current track. The server's `durationMs` is authoritative
  /// (DESIGN.md §5.6.2); the engine only fills it in when the server sent none.
  final int durationMs;

  /// What the queue was started from (album, playlist, artist), so the player can
  /// say "Playing from X" (DESIGN.md §5.6.3). Null for an ad-hoc queue.
  final String? context;

  /// One line, at most twelve words, or null. Rendered by the player itself,
  /// because the player is the surface that failed (DESIGN.md §7).
  final String? failureMessage;

  /// The track under the cursor, or null when nothing is loaded.
  Track? get current =>
      index >= 0 && index < queue.length ? queue[index] : null;

  bool get isPlaying => phase == PlayerPhase.playing;

  bool get isLoading =>
      phase == PlayerPhase.loading || phase == PlayerPhase.buffering;

  bool get hasFailed => phase == PlayerPhase.failed;

  /// True when there is a next item to move to.
  bool get hasNext => index + 1 < queue.length;

  /// True when there is something to seek or restart.
  bool get hasPrevious => current != null;

  /// Played fraction of the current track, 0–1.
  double get progress {
    if (durationMs <= 0) return 0;
    return (positionMs / durationMs).clamp(0.0, 1.0);
  }

  PlayerState copyWith({
    List<Track>? queue,
    int? index,
    PlayerPhase? phase,
    int? positionMs,
    int? durationMs,
    String? context,
    bool clearContext = false,
    String? failureMessage,
    bool clearFailure = false,
  }) => PlayerState(
    queue: queue ?? this.queue,
    index: index ?? this.index,
    phase: phase ?? this.phase,
    positionMs: positionMs ?? this.positionMs,
    durationMs: durationMs ?? this.durationMs,
    context: clearContext ? null : (context ?? this.context),
    failureMessage: clearFailure
        ? null
        : (failureMessage ?? this.failureMessage),
  );

  @override
  bool operator ==(Object other) =>
      other is PlayerState &&
      other.index == index &&
      other.phase == phase &&
      other.positionMs == positionMs &&
      other.durationMs == durationMs &&
      other.context == context &&
      other.failureMessage == failureMessage &&
      other.queue.length == queue.length &&
      (other.current?.id ?? '') == (current?.id ?? '');

  @override
  int get hashCode => Object.hash(
    index,
    phase,
    positionMs,
    durationMs,
    context,
    failureMessage,
    queue.length,
    current?.id,
  );
}
