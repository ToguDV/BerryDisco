import 'dart:async';

import 'package:audio_service/audio_service.dart';

import '../../library/domain/entities.dart';
import '../domain/player_machine.dart';
import '../domain/player_state.dart';
import 'stream_proxy.dart';

/// The media session: the notification, the lock screen, headset buttons and
/// Android Auto.
///
/// It is a *sink and a source* around [PlayerMachine], never a second player: an
/// incoming command (`play()` from the notification, `skipToNext()` from a
/// headset) is forwarded to the machine, and the machine's state is published
/// back as `playbackState`/`mediaItem`. One queue, one position, one owner.
///
/// The artwork is the loopback cover URL, because the notification's bitmap is
/// fetched by the plugin and cannot carry the bearer header
/// (`data/stream_proxy.dart`).
final class BerryAudioHandler extends BaseAudioHandler
    with QueueHandler, SeekHandler {
  PlayerMachine? _machine;
  LocalStreamProxy? _proxy;

  /// Tracks the last published shape, so a position tick does not rebuild the
  /// notification fifty times a second.
  String? _publishedKey;
  DateTime _publishedAt = DateTime.fromMillisecondsSinceEpoch(0);

  /// Position-only updates are throttled to this. One second is the notification's
  /// own resolution.
  static const Duration _positionThrottle = Duration(seconds: 1);

  String? _artTrackId;
  Uri? _artUri;

  /// Connects the session to the player. Called once, from the player provider.
  void attach({
    required PlayerMachine machine,
    required LocalStreamProxy proxy,
  }) {
    if (identical(_machine, machine)) return;
    _machine?.state.removeListener(_onStateChanged);
    _machine = machine;
    _proxy = proxy;
    machine.state.addListener(_onStateChanged);
    _onStateChanged();
  }

  void _onStateChanged() => unawaited(_publish());

  @override
  Future<void> play() async => _machine?.resume();

  @override
  Future<void> pause() async => _machine?.pause();

  @override
  Future<void> seek(Duration position) async => _machine?.seek(position);

  @override
  Future<void> skipToNext() async => _machine?.next();

  @override
  Future<void> skipToPrevious() async => _machine?.previous();

  /// A headset button: the contract's play/pause.
  @override
  Future<void> click([MediaButton button = MediaButton.media]) async =>
      _machine?.toggle();

  @override
  Future<void> stop() async {
    await _machine?.stop();
    await super.stop();
  }

  Future<void> _publish() async {
    final machine = _machine;
    if (machine == null) return;
    final state = machine.state.value;
    final track = state.current;
    final key =
        '${track?.id}|${state.phase.name}|${state.queue.length}|${state.index}';
    final positionOnly = key == _publishedKey;
    final now = DateTime.now();
    if (positionOnly && now.difference(_publishedAt) < _positionThrottle) {
      return;
    }
    _publishedKey = key;
    _publishedAt = now;

    if (track == null) {
      mediaItem.add(null);
      queue.add(const <MediaItem>[]);
      playbackState.add(
        PlaybackState(
          processingState: AudioProcessingState.idle,
          playing: false,
          controls: const <MediaControl>[],
          systemActions: const <MediaAction>{},
        ),
      );
      return;
    }

    mediaItem.add(_item(track, await _artFor(track)));
    queue.add(<MediaItem>[for (final item in state.queue) _item(item, null)]);
    playbackState.add(
      PlaybackState(
        controls: <MediaControl>[
          MediaControl.skipToPrevious,
          state.isPlaying ? MediaControl.pause : MediaControl.play,
          MediaControl.skipToNext,
        ],
        androidCompactActionIndices: const <int>[0, 1, 2],
        systemActions: const <MediaAction>{MediaAction.seek},
        processingState: _processing(state),
        playing: state.isPlaying,
        updatePosition: Duration(milliseconds: state.positionMs),
        bufferedPosition: Duration(milliseconds: state.positionMs),
        queueIndex: state.index,
        errorCode: state.hasFailed ? 1 : null,
        errorMessage: state.failureMessage,
      ),
    );
  }

  Future<Uri?> _artFor(Track track) async {
    final proxy = _proxy;
    if (proxy == null) return null;
    if (!track.hasCover) return null;
    if (_artTrackId == track.id) return _artUri;
    _artTrackId = track.id;
    _artUri = await proxy.coverUrl(track.id);
    return _artUri;
  }

  static MediaItem _item(Track track, Uri? artUri) => MediaItem(
    id: track.id,
    album: track.albumTitle,
    title: track.title,
    artist: track.artistLine,
    duration: Duration(milliseconds: track.durationMs),
    artUri: artUri,
  );

  static AudioProcessingState _processing(PlayerState state) {
    if (state.hasFailed) return AudioProcessingState.error;
    return switch (state.phase) {
      PlayerPhase.idle => AudioProcessingState.idle,
      PlayerPhase.loading => AudioProcessingState.loading,
      PlayerPhase.buffering => AudioProcessingState.buffering,
      PlayerPhase.playing || PlayerPhase.paused => AudioProcessingState.ready,
      PlayerPhase.failed => AudioProcessingState.error,
    };
  }
}
