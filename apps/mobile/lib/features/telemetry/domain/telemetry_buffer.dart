import 'play_event.dart';

/// The bounded buffer behind playback telemetry.
///
/// Pure: no timer, no clock of its own, no I/O. The rules it encodes are the ones
/// `ROADMAP.md` M2 and ADR-0007 state: flush at ten events or thirty seconds
/// (whichever comes first), keep at most 200 events and seven days, drop the
/// oldest when full, because losing a few plays is acceptable and blocking the
/// player is not.
final class TelemetryBuffer {
  TelemetryBuffer({
    this.batchSize = 10,
    this.flushInterval = const Duration(seconds: 30),
    this.maxEvents = 200,
    this.maxAge = const Duration(days: 7),
  });

  /// `ROADMAP.md` M2: ten events.
  final int batchSize;

  /// `ROADMAP.md` M2: thirty seconds.
  final Duration flushInterval;

  /// ADR-0007: at most 200 events.
  final int maxEvents;

  /// ADR-0007: at most seven days.
  final Duration maxAge;

  final List<BufferedPlayEvent> _events = <BufferedPlayEvent>[];

  /// Events discarded because the buffer was full or too old. A number for a log
  /// line, never for the UI.
  int dropped = 0;

  int get length => _events.length;
  bool get isEmpty => _events.isEmpty;

  /// The oldest buffered event's age, used by the tests and by the flush rule.
  DateTime? get oldestRecordedAt =>
      _events.isEmpty ? null : _events.first.recordedAt;

  /// Adds an event, dropping the oldest when the cap is reached.
  void add(BufferedPlayEvent event) {
    _events.add(event);
    while (_events.length > maxEvents) {
      _events.removeAt(0);
      dropped++;
    }
  }

  /// Discards events older than [maxAge]. Called on every tick, so a phone that
  /// was offline for a week does not post stale plays when it reconnects.
  void pruneExpired(DateTime now) {
    final cutoff = now.subtract(maxAge);
    while (_events.isNotEmpty && _events.first.recordedAt.isBefore(cutoff)) {
      _events.removeAt(0);
      dropped++;
    }
  }

  /// True when the flush rule fires: ten events, or thirty seconds since the
  /// first buffered event.
  bool shouldFlushAt(DateTime now) {
    if (_events.isEmpty) return false;
    if (_events.length >= batchSize) return true;
    final oldest = _events.first.recordedAt;
    return now.difference(oldest) >= flushInterval;
  }

  /// The next batch, oldest first. Never more than [batchSize].
  List<BufferedPlayEvent> batch() =>
      _events.take(batchSize).toList(growable: false);

  /// Removes events the server accepted (or that are permanently rejected).
  void removeIds(Set<String> eventIds) {
    _events.removeWhere((event) => eventIds.contains(event.eventId));
  }

  void clear() => _events.clear();
}
