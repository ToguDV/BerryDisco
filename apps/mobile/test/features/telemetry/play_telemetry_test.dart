import 'package:flutter_test/flutter_test.dart';

import 'package:berrydisco/api/server/models/error2_error_code.dart';
import 'package:berrydisco/core/errors/api_failure.dart';
import 'package:berrydisco/features/telemetry/domain/play_event.dart';
import 'package:berrydisco/features/telemetry/domain/play_telemetry.dart';
import 'package:berrydisco/features/telemetry/domain/telemetry_buffer.dart';

import '../../support/fake_upload.dart';

/// The sender, scripted: every batch it still has to answer, and every batch it
/// did answer.
final class FakePlayEventSender implements PlayEventSender {
  FakePlayEventSender({this.failure});

  ApiFailure? failure;

  final List<List<PlayEvent>> batches = <List<PlayEvent>>[];
  int devices = 0;
  String? lastDeviceId;

  @override
  Future<PlayEventBatchResult> send({
    required String deviceId,
    required List<PlayEvent> events,
  }) async {
    devices++;
    lastDeviceId = deviceId;
    final scripted = failure;
    if (scripted != null) throw scripted;
    batches.add(events);
    return PlayEventBatchResult(accepted: events.length, duplicates: 0);
  }
}

/// A deterministic event id, so a retry can be compared with the first attempt.
String Function() idSequence() {
  var next = 0;
  return () => 'event-${next++}';
}

void main() {
  late FakeClock clock;
  late FakePlayEventSender sender;

  PlayTelemetry build() {
    return PlayTelemetry(
      sender: sender,
      deviceId: () async => '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a05',
      now: clock.call,
      newEventId: idSequence(),
    );
  }

  PlayEventDraft draft({String trackId = 'track-1', int msPlayed = 30000}) =>
      PlayEventDraft(
        trackId: trackId,
        startedAt: clock().subtract(Duration(milliseconds: msPlayed)),
        msPlayed: msPlayed,
        completed: false,
      );

  setUp(() {
    clock = FakeClock(DateTime.utc(2026, 12, 5, 10));
    sender = FakePlayEventSender();
  });

  group('telemetry batching', () {
    test('ten events flush without waiting for the interval', () async {
      final telemetry = build();
      for (var index = 0; index < 10; index++) {
        telemetry.record(draft());
      }
      expect(telemetry.buffered, 10);

      await telemetry.tick();

      expect(sender.batches, hasLength(1));
      expect(sender.batches.single, hasLength(10));
      expect(telemetry.buffered, 0);
      expect(sender.lastDeviceId, '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a05');
    });

    test('three events wait 29 seconds and flush on the thirtieth', () async {
      final telemetry = build();
      for (var index = 0; index < 3; index++) {
        telemetry.record(draft());
      }

      clock.advance(const Duration(seconds: 29));
      await telemetry.tick();
      expect(
        sender.batches,
        isEmpty,
        reason: 'under the interval and under the batch size',
      );

      clock.advance(const Duration(seconds: 1));
      await telemetry.tick();
      expect(sender.batches, hasLength(1));
      expect(sender.batches.single, hasLength(3));
    });

    test(
      'going to the background flushes a single event immediately',
      () async {
        final telemetry = build();
        telemetry.record(draft());

        // A tick would not flush yet; the lifecycle callback must.
        await telemetry.tick();
        expect(sender.batches, isEmpty);

        await telemetry.onBackground();
        expect(sender.batches.single, hasLength(1));
        expect(telemetry.buffered, 0);
      },
    );

    test('an empty buffer sends nothing', () async {
      final telemetry = build();
      await telemetry.onBackground();
      await telemetry.tick();
      expect(sender.devices, 0);
    });

    test(
      'a batch carries the contract fields, in the order they were played',
      () async {
        final telemetry = build();
        telemetry.record(draft(trackId: 'track-a'));
        telemetry.record(draft(trackId: 'track-b', msPlayed: 60000));
        clock.advance(const Duration(seconds: 30));
        await telemetry.tick();

        final batch = sender.batches.single;
        expect(batch.map((event) => event.trackId), ['track-a', 'track-b']);
        expect(batch.first.eventId, 'event-0');
        expect(batch.first.deviceId, '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a05');
        expect(batch.last.msPlayed, 60000);
        expect(batch.last.startedAt.isUtc, isTrue);
      },
    );

    test('a retryable failure keeps the events with their ids', () async {
      final telemetry = build();
      sender.failure = serverFailure(Error2ErrorCode.serviceUnavailable);
      for (var index = 0; index < 10; index++) {
        telemetry.record(draft());
      }

      await telemetry.tick();
      expect(telemetry.buffered, 10, reason: 'nothing is lost on a 503');
      final firstAttempt = sender.devices;

      // Inside the backoff window: no second request yet.
      await telemetry.tick();
      expect(sender.devices, firstAttempt);

      sender.failure = null;
      clock.advance(const Duration(seconds: 6));
      await telemetry.tick();
      expect(sender.batches, hasLength(1));
      expect(
        sender.batches.single.map((event) => event.eventId),
        [for (var index = 0; index < 10; index++) 'event-$index'],
        reason: 'the retry reuses the ids the server dedupes on (deviceId, eventId)',
      );
      expect(telemetry.buffered, 0);
    });

    test('a deterministic rejection drops the batch instead of poisoning the buffer', () async {
      final telemetry = build();
      sender.failure = const ServerFailure(
        statusCode: 422,
        code: Error2ErrorCode.validationFailed,
      );
      for (var index = 0; index < 10; index++) {
        telemetry.record(draft());
      }

      await telemetry.tick();
      expect(telemetry.buffered, 0, reason: 'a 422 will never be accepted');

      sender.failure = null;
      telemetry.record(draft());
      clock.advance(const Duration(seconds: 30));
      await telemetry.tick();
      expect(sender.batches, hasLength(1));
      expect(sender.batches.single, hasLength(1));
    });

    test('the buffer caps at 200 events and drops the oldest', () async {
      final telemetry = build();
      for (var index = 0; index < 205; index++) {
        telemetry.record(draft(trackId: 'track-$index'));
      }
      expect(telemetry.buffered, 200);

      for (var index = 0; index < 20; index++) {
        await telemetry.tick();
      }
      final ids = <String>[
        for (final batch in sender.batches)
          for (final event in batch) event.trackId,
      ];
      expect(ids, hasLength(200));
      expect(ids.first, 'track-5', reason: 'the five oldest were discarded');
    });

    test('events older than seven days are not posted', () async {
      final telemetry = build();
      telemetry.record(draft(trackId: 'stale'));
      clock.advance(const Duration(days: 7, seconds: 1));

      await telemetry.tick();

      expect(sender.devices, 0, reason: 'pruned before the flush decision');
      expect(telemetry.buffered, 0);
    });

    test('a flush in flight is joined, not duplicated', () async {
      final telemetry = build();
      for (var index = 0; index < 10; index++) {
        telemetry.record(draft());
      }

      final first = telemetry.flush();
      final second = telemetry.flush();
      await Future.wait([first, second]);

      expect(sender.devices, 1);
      expect(sender.batches.single, hasLength(10));
    });
  });

  group('telemetry buffer rules', () {
    test('shouldFlushAt is the ten-events or thirty-seconds rule', () {
      final buffer = TelemetryBuffer();
      final start = DateTime.utc(2026, 12, 5, 10);
      for (var index = 0; index < 9; index++) {
        buffer.add(
          BufferedPlayEvent(
            eventId: 'event-$index',
            draft: PlayEventDraft(
              trackId: 'track',
              startedAt: start,
              msPlayed: 1,
              completed: false,
            ),
            recordedAt: start,
          ),
        );
      }
      expect(
        buffer.shouldFlushAt(start.add(const Duration(seconds: 29))),
        isFalse,
      );
      expect(
        buffer.shouldFlushAt(start.add(const Duration(seconds: 30))),
        isTrue,
      );

      buffer.add(
        BufferedPlayEvent(
          eventId: 'event-9',
          draft: PlayEventDraft(
            trackId: 'track',
            startedAt: start,
            msPlayed: 1,
            completed: false,
          ),
          recordedAt: start.add(const Duration(seconds: 5)),
        ),
      );
      expect(
        buffer.shouldFlushAt(start.add(const Duration(seconds: 5))),
        isTrue,
      );
      expect(buffer.batch(), hasLength(10));
    });
  });
}
