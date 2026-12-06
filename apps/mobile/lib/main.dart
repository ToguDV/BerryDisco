import 'package:audio_service/audio_service.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import 'app.dart';
import 'core/storage/secret_store.dart';
import 'core/storage/storage_providers.dart';
import 'features/player/data/berry_audio_handler.dart';
import 'features/player/presentation/player_providers.dart';

/// Entry point.
///
/// Two things happen before the first frame:
/// * `AudioService.init` registers the media session, so the notification and the
///   lock screen exist before the first play and the handler is a single instance
///   for the process (`features/player/data/berry_audio_handler.dart`);
/// * the keystore is overridden, because it is the only thing that must not be
///   built lazily behind an async boundary.
///
/// `retry` is disabled because Riverpod's default backoff would repeat a request
/// that already came back `invalid_credentials`, which AC-05 explicitly forbids.
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final audioHandler = await AudioService.init(
    builder: BerryAudioHandler.new,
    config: const AudioServiceConfig(
      androidNotificationChannelId: 'dev.berrydisco.mobile.playback',
      androidNotificationChannelName: 'Playback',
      // A paused player keeps the foreground service: restarting it from the
      // background is not allowed on Android 12+ and would drop the notification
      // on a pause. `androidNotificationOngoing` stays false because the plugin
      // asserts it requires `androidStopForegroundOnPause: true` (audio_service
      // README, Android setup).
      androidStopForegroundOnPause: false,
    ),
  );
  runApp(
    ProviderScope(
      overrides: [
        secretStoreProvider.overrideWithValue(SecureKeystoreStore()),
        audioHandlerProvider.overrideWithValue(audioHandler),
      ],
      retry: (retryCount, error) => null,
      child: const BerryDiscoApp(),
    ),
  );
}
