import 'dart:async';

import 'package:uuid/uuid.dart';

import '../../../core/errors/api_failure.dart';
import 'play_event.dart';
import 'telemetry_buffer.dart';

/// Batched playback capture: ten events or thirty seconds, flushed when the app
/// goes to the background, retried with backoff, de-duplicated by the server on
/// `(deviceId, eventId)`.
///
/// Zero UI and zero blocking: [record] is synchronous so a player can call it from
/// a lifecycle callback, and a failed flush never throws at the caller — losing a
/// few events is acceptable, a blocked player is not (`ARCHITECTURE.md` §9).
final class PlayTelemetry {
  PlayTelemetry({
    required this.sender,
    required this.deviceId,
    required this.now,
    String Function()? newEventId,
    TelemetryBuffer? buffer,
    this.retryBackoff = const Duration(seconds: 5),
    this.maxRetryBackoff = const Duration(minutes: 5),
  }) : _newEventId = newEventId ?? (() => const Uuid().v7()),
       _buffer = buffer ?? TelemetryBuffer();

  final PlayEventSender sender;

  /// Resolves the per-install id lazily, at flush time, so recording a play never
  /// waits on the keystore.
  final Future<String> Function() deviceId;

  final DateTime Function() now;

  final String Function() _newEventId;
  final TelemetryBuffer _buffer;

  /// Base of the exponential backoff between failed flushes.
  final Duration retryBackoff;
  final Duration maxRetryBackoff;

  Future<void>? _inFlight;
  DateTime? _retryNotBefore;
  int _failures = 0;

  /// Events waiting for a flush.
  int get buffered => _buffer.length;

  /// True while a batch is on the wire. A second flush joins it instead of
  /// doubling the request (`API.md` §14 item 2, same rule as token refresh).
  bool get flushing => _inFlight != null;

  /// Accepted and duplicate counts of the last successful flush, for a test and
  /// for a log line.
  PlayEventBatchResult? lastResult;

  /// Records a play. Synchronous, because it is called from a player callback.
  void record(PlayEventDraft draft) {
    _buffer.add(
      BufferedPlayEvent(
        eventId: _newEventId(),
        draft: draft,
        recordedAt: now(),
      ),
    );
  }

  /// Periodic tick: expires stale events and flushes if the rule fires.
  ///
  /// Returns the flush future so a test can await it; the app's timer ignores it.
  Future<void> tick() {
    _buffer.pruneExpired(now());
    return flush();
  }

  /// The app went to the background: send what is buffered regardless of the
  /// batch size, because the process may not come back.
  Future<void> onBackground() => flush(force: true);

  /// Sends one batch.
  ///
  /// [force] skips the ten-events/thirty-seconds rule and the retry backoff, which
  /// is what the background callback needs.
  Future<void> flush({bool force = false}) {
    final inFlight = _inFlight;
    if (inFlight != null) return inFlight;
    if (_buffer.isEmpty) return Future<void>.value();
    if (!force) {
      if (!_buffer.shouldFlushAt(now())) return Future<void>.value();
      final retryNotBefore = _retryNotBefore;
      if (retryNotBefore != null && now().isBefore(retryNotBefore)) {
        return Future<void>.value();
      }
    }
    final future = _send();
    _inFlight = future;
    return future.whenComplete(() => _inFlight = null);
  }

  Future<void> _send() async {
    final batch = _buffer.batch();
    if (batch.isEmpty) return;
    final ids = {for (final event in batch) event.eventId};
    try {
      final installId = await deviceId();
      final result = await sender.send(
        deviceId: installId,
        events: [
          for (final event in batch)
            PlayEvent(
              eventId: event.eventId,
              deviceId: installId,
              trackId: event.draft.trackId,
              startedAt: event.draft.startedAt,
              msPlayed: event.draft.msPlayed,
              completed: event.draft.completed,
            ),
        ],
      );
      _buffer.removeIds(ids);
      _failures = 0;
      _retryNotBefore = null;
      lastResult = result;
    } on ApiFailure catch (failure) {
      // A retryable failure keeps the events with their ids, so the retry is the
      // same request the server already deduped. A deterministic rejection
      // (400/422) means this batch will never be accepted: drop it instead of
      // poisoning the buffer forever.
      if (failure.retryable) {
        _failures++;
        _retryNotBefore = now().add(_backoff());
      } else {
        _buffer.removeIds(ids);
        _failures = 0;
        _retryNotBefore = null;
      }
    } on Object {
      // A programming error in the sender must not escape into a player callback.
      _failures++;
      _retryNotBefore = now().add(_backoff());
    }
  }

  Duration _backoff() {
    final shift = _failures > 6 ? 6 : _failures - 1;
    final delay = retryBackoff * (1 << shift);
    return delay > maxRetryBackoff ? maxRetryBackoff : delay;
  }

  /// Stops the timer owner from using a disposed object. The buffer is kept in
  /// memory only, so there is nothing to flush here.
  void dispose() => _buffer.clear();
}
