import 'package:just_audio/just_audio.dart';

import '../domain/audio_engine.dart';

/// [AudioEngine] over `just_audio` (ExoPlayer on Android).
///
/// The only file in the client that imports the plugin, so the state machine and
/// every test of it stay free of platform channels. The URL it is given is the
/// loopback proxy's (`data/stream_proxy.dart`); no header is passed here, because
/// passing one would freeze the access token at load time.
final class JustAudioEngine implements AudioEngine {
  JustAudioEngine({AudioPlayer? player}) : _player = player ?? AudioPlayer();

  final AudioPlayer _player;

  @override
  Duration get position => _player.position;

  @override
  bool get playing => _player.playing;

  @override
  AudioProcessing get processing => _map(_player.processingState);

  @override
  Stream<Duration> get positionStream => _player.positionStream;

  @override
  Stream<bool> get playingStream => _player.playingStream;

  @override
  Stream<AudioProcessing> get processingStream =>
      _player.processingStateStream.map(_map);

  @override
  Future<Duration?> load(String url) => _player.setUrl(url);

  @override
  Future<void> play() => _player.play();

  @override
  Future<void> pause() => _player.pause();

  @override
  Future<void> seek(Duration position) => _player.seek(position);

  @override
  Future<void> stop() => _player.stop();

  @override
  Future<void> dispose() => _player.dispose();

  static AudioProcessing _map(ProcessingState state) => switch (state) {
    ProcessingState.idle => AudioProcessing.idle,
    ProcessingState.loading => AudioProcessing.loading,
    ProcessingState.buffering => AudioProcessing.buffering,
    ProcessingState.ready => AudioProcessing.ready,
    ProcessingState.completed => AudioProcessing.completed,
  };
}
