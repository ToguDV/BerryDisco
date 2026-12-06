import 'dart:async';

import 'package:berrydisco/features/library/domain/entities.dart';
import 'package:berrydisco/features/player/domain/audio_engine.dart';
import 'package:berrydisco/features/telemetry/domain/play_event.dart';

/// An audio engine with no platform channel and no clock.
///
/// `just_audio` needs a device; `PlayerMachine` needs an [AudioEngine]. This is
/// that seam (`docs/qa/TESTING.md` §8: no test opens a socket or a plugin).
final class FakeAudioEngine implements AudioEngine {
  final StreamController<Duration> _positions =
      StreamController<Duration>.broadcast();
  final StreamController<bool> _playing = StreamController<bool>.broadcast();
  final StreamController<AudioProcessing> _processing =
      StreamController<AudioProcessing>.broadcast();

  /// Every URL the machine asked to load, in order.
  final List<String> loadedUrls = <String>[];

  @override
  Duration position = Duration.zero;

  @override
  bool playing = false;

  @override
  AudioProcessing processing = AudioProcessing.idle;

  /// What `load` reports as the container's duration.
  Duration? loadDuration = const Duration(minutes: 4);

  /// When set, `load` throws it.
  Object? loadError;

  int disposeCalls = 0;

  @override
  Stream<Duration> get positionStream => _positions.stream;

  @override
  Stream<bool> get playingStream => _playing.stream;

  @override
  Stream<AudioProcessing> get processingStream => _processing.stream;

  @override
  Future<Duration?> load(String url) async {
    loadedUrls.add(url);
    final error = loadError;
    if (error != null) throw error;
    processing = AudioProcessing.ready;
    _processing.add(AudioProcessing.ready);
    return loadDuration;
  }

  @override
  Future<void> play() async {
    playing = true;
    _playing.add(true);
  }

  @override
  Future<void> pause() async {
    playing = false;
    _playing.add(false);
  }

  @override
  Future<void> seek(Duration target) async {
    position = target;
    _positions.add(target);
  }

  @override
  Future<void> stop() async {
    playing = false;
    processing = AudioProcessing.idle;
    _playing.add(false);
  }

  @override
  Future<void> dispose() async {
    disposeCalls++;
    await _positions.close();
    await _playing.close();
    await _processing.close();
  }

  /// Emits a position tick.
  void emitPosition(Duration value) {
    position = value;
    _positions.add(value);
  }

  /// Emits the end of the current source.
  void emitCompleted() {
    processing = AudioProcessing.completed;
    _processing.add(AudioProcessing.completed);
  }

  /// Emits a buffering transition.
  void emitBuffering() {
    processing = AudioProcessing.buffering;
    _processing.add(AudioProcessing.buffering);
  }
}

/// Captures what the telemetry buffer would post.
final class FakePlayEventSender implements PlayEventSender {
  final List<PlayEvent> sent = <PlayEvent>[];

  @override
  Future<PlayEventBatchResult> send({
    required String deviceId,
    required List<PlayEvent> events,
  }) async {
    sent.addAll(events);
    return PlayEventBatchResult(accepted: events.length, duplicates: 0);
  }
}

/// A library track with a server duration, so the player has metadata to trust.
Track trackFixture({
  required String id,
  String title = 'Xtal',
  int durationMs = 293000,
}) => Track(
  id: id,
  title: title,
  artists: const <ArtistRef>[ArtistRef(id: 'artist-1', name: 'Aphex Twin')],
  albumId: 'album-1',
  albumTitle: 'Selected Ambient Works 85-92',
  albumArtistId: 'artist-1',
  albumArtistName: 'Aphex Twin',
  genreId: 'genre-1',
  genreName: 'Ambient',
  discNo: 1,
  trackNo: 1,
  year: 1992,
  durationMs: durationMs,
  codec: 'flac',
  container: 'flac',
  bitrateKbps: 812,
  lossless: true,
  sampleRateHz: 44100,
  channels: 2,
  fileSizeBytes: 30015488,
  metadataConfidence: 'high',
  playCount: 0,
  lastPlayedAt: null,
  addedAt: DateTime.utc(2026, 10, 1, 9, 15),
  hasCover: true,
);
