import 'package:material_ui/material_ui.dart';

/// One play, as the player reports it.
///
/// The player knows four facts and nothing else: which track, when it started,
/// how long it was actually played, and whether it reached the end. Everything
/// the server needs beyond that (`deviceId`, `eventId`, `source`) is added by the
/// buffer, so a player cannot invent an event id and break dedupe.
@immutable
final class PlayEventDraft {
  const PlayEventDraft({
    required this.trackId,
    required this.startedAt,
    required this.msPlayed,
    required this.completed,
  });

  final String trackId;

  /// Client wall clock, UTC. The server stamps its own receive time as well.
  final DateTime startedAt;

  final int msPlayed;
  final bool completed;
}

/// A draft plus the two fields that make a retry safe.
@immutable
final class BufferedPlayEvent {
  const BufferedPlayEvent({
    required this.eventId,
    required this.draft,
    required this.recordedAt,
  });

  /// Generated once, when the event is recorded. A retried batch reuses it, so
  /// the server's `(deviceId, eventId)` dedupe turns a timeout into a no-op
  /// instead of a double count (`API.md` §10, `Playback`).
  final String eventId;
  final PlayEventDraft draft;

  /// When the client buffered it; drives the 30-second flush rule and the 7-day
  /// expiry (ADR-0007).
  final DateTime recordedAt;
}

/// The buffered event as `components.schemas.PlaybackEvent` declares it.
@immutable
final class PlayEvent {
  const PlayEvent({
    required this.eventId,
    required this.deviceId,
    required this.trackId,
    required this.startedAt,
    required this.msPlayed,
    required this.completed,
  });

  final String eventId;
  final String deviceId;
  final String trackId;
  final DateTime startedAt;
  final int msPlayed;
  final bool completed;
}

/// What `POST /playback/events` answered.
@immutable
final class PlayEventBatchResult {
  const PlayEventBatchResult({
    required this.accepted,
    required this.duplicates,
  });

  final int accepted;
  final int duplicates;
}

/// The one endpoint of the telemetry feature.
abstract interface class PlayEventSender {
  Future<PlayEventBatchResult> send({
    required String deviceId,
    required List<PlayEvent> events,
  });
}
