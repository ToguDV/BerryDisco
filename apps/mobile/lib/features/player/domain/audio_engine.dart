/// The audio device, behind an interface the state machine can be tested against.
///
/// `just_audio` is a plugin: constructing it in a test would need a platform
/// channel, so `PlayerMachine` talks to this interface instead and the real
/// implementation (`data/just_audio_engine.dart`) is the only file that imports
/// the plugin. Nothing above `data/` sees an ExoPlayer type.
library;

/// Decoder state, mirroring the four states a transport reacts to.
///
/// Deliberately smaller than the plugin's own enum: `idle` and `loading` decide
/// nothing in the UI, and a client that renders the plugin's states ends up with
/// branches for states it never meant to show.
enum AudioProcessing {
  /// Nothing loaded.
  idle,

  /// Preparing a source.
  loading,

  /// Playing but starved of data.
  buffering,

  /// Ready to decode.
  ready,

  /// Reached the end of the current source.
  completed,
}

/// The minimum a queue player needs from an audio engine.
abstract interface class AudioEngine {
  /// Last reported position.
  Duration get position;

  /// Whether the engine is producing audio.
  bool get playing;

  /// Last reported decoder state.
  AudioProcessing get processing;

  Stream<Duration> get positionStream;
  Stream<bool> get playingStream;
  Stream<AudioProcessing> get processingStream;

  /// Loads [url] and returns its duration when the container states one.
  Future<Duration?> load(String url);

  Future<void> play();

  Future<void> pause();

  Future<void> seek(Duration position);

  Future<void> stop();

  Future<void> dispose();
}
