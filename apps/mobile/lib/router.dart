import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../design/tokens.g.dart';
import '../design/widgets/berry_failure_banner.dart';
import '../features/auth/domain/auth_session.dart';
import '../features/auth/presentation/auth_controller.dart';
import '../features/auth/presentation/connect_screen.dart';
import '../features/auth/presentation/login_screen.dart';
import '../features/auth/presentation/restoring_screen.dart';
import '../features/library/presentation/album_detail_screen.dart';
import '../features/library/presentation/artist_detail_screen.dart';
import '../features/library/presentation/genre_detail_screen.dart';
import '../features/library/presentation/library_screen.dart';
import '../features/player/presentation/mini_player.dart';
import '../features/player/presentation/now_playing_screen.dart';
import '../features/playlists/presentation/add_tracks_screen.dart';
import '../features/playlists/presentation/playlist_detail_screen.dart';
import '../features/playlists/presentation/playlists_screen.dart';
import '../features/playlists/presentation/smart_rules_screen.dart';
import '../features/settings/presentation/settings_screen.dart';
import '../features/upload/presentation/upload_providers.dart';

/// Locations in one place, so a typo is a compile error at the call site.
abstract final class Routes {
  static const String restoring = '/restoring';
  static const String connect = '/connect';
  static const String login = '/login';
  static const String library = '/library';
  static const String search = '/search';
  static const String playlists = '/playlists';
  static const String settings = '/settings';

  /// Full screen: it hides both bars (`design/DESIGN.md` §3.2), so it is declared
  /// outside the shell.
  static const String nowPlaying = '/player';

  /// Creating a smart playlist starts at the rules form, because the contract
  /// requires rules when `isSmart` is true.
  static const String newSmartPlaylist = '/playlists/new';

  static String track(String id) => '/library/tracks/$id';

  static String album(String id) => '/library/albums/$id';

  static String artist(String id) => '/library/artists/$id';

  static String genre(String id, {String? name}) =>
      '/library/genres/$id${name == null ? '' : '?name=${Uri.encodeQueryComponent(name)}'}';

  static String playlist(String id) => '/playlists/$id';

  static String playlistAdd(String id) => '/playlists/$id/add';

  static String playlistRules(String id) => '/playlists/$id/rules';

  static String collection(String id) => '/collections/$id';
}

/// The router is a provider because its redirect reads the auth state, and its
/// refresh listener is fed by that same state.
final routerProvider = Provider<GoRouter>((ref) {
  final refresh = _AuthRefresh(ref);
  ref.onDispose(refresh.dispose);

  return GoRouter(
    initialLocation: Routes.library,
    refreshListenable: refresh,
    redirect: (context, state) {
      final auth = ref.read(authControllerProvider);
      final location = state.matchedLocation;
      switch (auth.phase) {
        case AuthPhase.restoring:
          return location == Routes.restoring ? null : Routes.restoring;
        case AuthPhase.signedOut:
          final target = auth.hasServer ? Routes.login : Routes.connect;
          return location == target ? null : target;
        case AuthPhase.signedIn:
          if (location == Routes.connect ||
              location == Routes.login ||
              location == Routes.restoring) {
            return Routes.library;
          }
          return null;
      }
    },
    routes: [
      GoRoute(
        path: Routes.restoring,
        builder: (context, state) => const RestoringScreen(),
      ),
      GoRoute(
        path: Routes.connect,
        builder: (context, state) => const ConnectScreen(),
      ),
      GoRoute(
        path: Routes.login,
        builder: (context, state) => const LoginScreen(),
      ),
      // Declared before the shell so both bars are gone: the transport is the
      // whole screen (`DESIGN.md` §3.2, screen 14).
      GoRoute(
        path: Routes.nowPlaying,
        builder: (context, state) => const NowPlayingScreen(),
      ),
      ShellRoute(
        builder: (context, state, child) =>
            _TabScaffold(location: state.matchedLocation, child: child),
        routes: [
          GoRoute(
            path: Routes.library,
            builder: (context, state) => const LibraryScreen(),
          ),
          GoRoute(
            path: Routes.search,
            builder: (context, state) => const SearchPlaceholderScreen(),
          ),
          GoRoute(
            path: Routes.playlists,
            builder: (context, state) => const PlaylistsScreen(),
          ),
          GoRoute(
            path: Routes.settings,
            builder: (context, state) => const SettingsScreen(),
          ),
          // Before `/playlists/:playlistId`, or `new` would be read as an id.
          GoRoute(
            path: Routes.newSmartPlaylist,
            builder: (context, state) => const SmartRulesScreen(),
          ),
          GoRoute(
            path: '/playlists/:playlistId',
            builder: (context, state) => PlaylistDetailScreen(
              playlistId: state.pathParameters['playlistId']!,
            ),
          ),
          GoRoute(
            path: '/playlists/:playlistId/add',
            builder: (context, state) => AddTracksScreen(
              playlistId: state.pathParameters['playlistId']!,
            ),
          ),
          GoRoute(
            path: '/playlists/:playlistId/rules',
            builder: (context, state) => SmartRulesScreen(
              playlistId: state.pathParameters['playlistId'],
            ),
          ),
          GoRoute(
            path: '/collections/:collectionId',
            builder: (context, state) => CollectionDetailScreen(
              collectionId: state.pathParameters['collectionId']!,
            ),
          ),
          GoRoute(
            path: '/library/tracks/:trackId',
            builder: (context, state) =>
                TrackDetailScreen(trackId: state.pathParameters['trackId']!),
          ),
          GoRoute(
            path: '/library/albums/:albumId',
            builder: (context, state) =>
                AlbumDetailScreen(albumId: state.pathParameters['albumId']!),
          ),
          GoRoute(
            path: '/library/artists/:artistId',
            builder: (context, state) =>
                ArtistDetailScreen(artistId: state.pathParameters['artistId']!),
          ),
          GoRoute(
            path: '/library/genres/:genreId',
            builder: (context, state) => GenreDetailScreen(
              genreId: state.pathParameters['genreId']!,
              genreName: state.uri.queryParameters['name'],
            ),
          ),
        ],
      ),
    ],
  );
});

/// Bridges the auth state to `GoRouter.refreshListenable`.
final class _AuthRefresh extends ChangeNotifier {
  _AuthRefresh(Ref ref) {
    _subscription = ref.listen(authControllerProvider, (previous, next) {
      if (previous?.phase != next.phase || previous?.server != next.server) {
        notifyListeners();
      }
    });
  }

  late final ProviderSubscription<AuthState> _subscription;

  @override
  void dispose() {
    _subscription.close();
    super.dispose();
  }
}

/// The four destinations of `DESIGN.md` §3.2, the failure banner, and the mini
/// player that sits above the nav whenever a queue is loaded.
class _TabScaffold extends ConsumerWidget {
  const _TabScaffold({required this.location, required this.child});

  final String location;
  final Widget child;

  int get _index {
    if (location.startsWith(Routes.search)) return 1;
    if (location.startsWith(Routes.playlists) ||
        location.startsWith('/collections')) {
      return 2;
    }
    if (location.startsWith(Routes.settings)) return 3;
    return 0;
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Scaffold(
      body: Column(
        children: [
          // One failure surface for the whole shell: an upload that died in the
          // queue, a rollback, or a retry that keeps failing is drawn once, above
          // whichever route is current, and never by an individual screen.
          BerryFailureBanner(
            onRetry: () => ref.read(uploadServiceProvider.notifier).pump(),
          ),
          Expanded(child: child),
          MiniPlayer(onOpen: () => context.push(Routes.nowPlaying)),
        ],
      ),
      bottomNavigationBar: SizedBox(
        height: BerryLayout.mobileBottomNavHeight,
        child: BottomNavigationBar(
          currentIndex: _index,
          onTap: (index) => context.go(switch (index) {
            1 => Routes.search,
            2 => Routes.playlists,
            3 => Routes.settings,
            _ => Routes.library,
          }),
          items: const [
            BottomNavigationBarItem(
              icon: Icon(Icons.library_music_outlined),
              activeIcon: Icon(Icons.library_music),
              label: 'Library',
            ),
            BottomNavigationBarItem(
              icon: Icon(Icons.search_outlined),
              activeIcon: Icon(Icons.search),
              label: 'Search',
            ),
            BottomNavigationBarItem(
              icon: Icon(Icons.queue_music_outlined),
              activeIcon: Icon(Icons.queue_music),
              label: 'Playlists',
            ),
            BottomNavigationBarItem(
              icon: Icon(Icons.settings_outlined),
              activeIcon: Icon(Icons.settings),
              label: 'Settings',
            ),
          ],
        ),
      ),
    );
  }
}
