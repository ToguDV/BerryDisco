import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import 'core/media/cover_providers.dart';
import 'design/berry_theme.dart';
import 'features/auth/domain/auth_session.dart';
import 'features/auth/presentation/auth_controller.dart';
import 'features/library/presentation/library_providers.dart';
import 'features/player/presentation/player_providers.dart';
import 'features/playlists/presentation/playlists_providers.dart';
import 'features/telemetry/presentation/telemetry_providers.dart';
import 'features/upload/presentation/upload_providers.dart';
import 'router.dart';

/// Root widget.
///
/// It also owns the things that must outlive any screen:
/// * every cache keyed by a server id — browse pages, playlists, collections — is
///   emptied when a session ends, because answering after a sign-out would be a
///   request without a token (ADR-0007), and playback stops for the same reason;
/// * the upload queue, the telemetry timer and the player are watched here, so
///   they start with the app and not with a route.
class BerryDiscoApp extends ConsumerStatefulWidget {
  const BerryDiscoApp({super.key});

  @override
  ConsumerState<BerryDiscoApp> createState() => _BerryDiscoAppState();
}

class _BerryDiscoAppState extends ConsumerState<BerryDiscoApp> {
  AppLifecycleListener? _lifecycle;

  @override
  void initState() {
    super.initState();
    // The one client rule telemetry has: flush before the process may be frozen
    // (`ROADMAP.md` M2: "flushed on app background").
    _lifecycle = AppLifecycleListener(
      onPause: () => unawaited(ref.read(playTelemetryProvider).onBackground()),
      onDetach: () => unawaited(ref.read(playTelemetryProvider).onBackground()),
    );
  }

  @override
  void dispose() {
    _lifecycle?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(authControllerProvider.select((state) => state.phase), (
      previous,
      next,
    ) {
      if (previous == AuthPhase.signedIn && next != AuthPhase.signedIn) {
        ref.invalidate(trackListProvider);
        ref.invalidate(albumListProvider);
        ref.invalidate(artistListProvider);
        ref.invalidate(genreListProvider);
        ref.invalidate(artistAlbumsProvider);
        ref.invalidate(trackDetailProvider);
        ref.invalidate(albumDetailProvider);
        ref.invalidate(artistDetailProvider);
        ref.invalidate(serverDescriptionProvider);
        ref.invalidate(playlistsProvider);
        ref.invalidate(collectionsProvider);
        // Nothing can be streamed without a session: the proxy's every request
        // would answer 401, so the transport goes back to idle instead.
        unawaited(ref.read(playerControllerProvider.notifier).stop());
        // Cover keys are server ids too, and the in-memory layer must not answer
        // for a server the app is no longer signed in to.
        ref.read(coverRepositoryProvider).forget();
      }
    });

    // Started here so the queue resumes on launch, with no screen involved.
    ref.watch(uploadServiceProvider);
    ref.watch(playTelemetryProvider);

    final router = ref.watch(routerProvider);
    return MaterialApp.router(
      title: 'BerryDisco',
      theme: buildBerryTheme(),
      darkTheme: buildBerryTheme(),
      themeMode: ThemeMode.dark,
      routerConfig: router,
      debugShowCheckedModeBanner: false,
    );
  }
}
