import 'package:dio/dio.dart';

import '../../../api/berry_disco_api.dart';
import '../../../api/playback/models/playback_event.dart' as wire;
import '../../../core/errors/api_failure.dart';
import '../domain/play_event.dart';

/// `POST /playback/events` over the generated client.
///
/// One request per batch, no UI, and the same `ApiFailure` normalisation as the
/// rest of the data layer so the buffer can decide retry-versus-drop from the
/// contract's code and not from an HTTP status.
final class PlayEventApiSender implements PlayEventSender {
  PlayEventApiSender(this._api);

  final BerryDiscoApi _api;

  @override
  Future<PlayEventBatchResult> send({
    required String deviceId,
    required List<PlayEvent> events,
  }) async {
    try {
      final result = await _api.playback.recordPlaybackEvent(
        body: PlaybackEventBatch(
          events: [
            for (final event in events)
              wire.PlaybackEvent(
                eventId: event.eventId,
                deviceId: deviceId,
                trackId: event.trackId,
                startedAt: event.startedAt,
                msPlayed: event.msPlayed,
                completed: event.completed,
                source: PlaybackEventSource.android,
              ),
          ],
        ),
      );
      return PlayEventBatchResult(
        accepted: result.accepted,
        duplicates: result.duplicates,
      );
    } on DioException catch (error) {
      throw mapDioException(error);
    }
  }
}
