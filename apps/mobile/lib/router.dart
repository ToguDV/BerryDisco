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
import '../features/settings/presentation/settings_screen.dart';
import '../features/upload/presentation/upload_providers.dart';

/// Locations in one place, so a typo is a compile error at the call site.
abstract final class Routes {
  static const String restoring = '/restoring';
  static const String connect = '/connect';
  static const String login = '/login';
  static const String library = '/library';
  static const String search = '/search';
  static const String settings = '/settings';

  static String track(String id) => '/library/tracks/$id';

  static String album(String id) => '/library/albums/$id';

  static String artist(String id) => '/library/artists/$id';

  static String genre(String id, {String? name}) =>
      '/library/genres/$id${name == null ? '' : '?name=${Uri.encodeQueryComponent(name)}'}';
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
      GoRoute(path: Routes.restoring, builder: (context, state) => const RestoringScreen()),
      GoRoute(path: Routes.connect, builder: (context, state) => const ConnectScreen()),
      GoRoute(path: Routes.login, builder: (context, state) => const LoginScreen()),
      ShellRoute(
        builder: (context, state, child) => _TabScaffold(location: state.matchedLocation, child: child),
        routes: [
          GoRoute(path: Routes.library, builder: (context, state) => const LibraryScreen()),
          GoRoute(
            path: Routes.search,
            builder: (context, state) => const SearchPlaceholderScreen(),
          ),
          GoRoute(
            path: Routes.settings,
            builder: (context, state) => const SettingsScreen(),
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
    _subscription = ref.listen(
      authControllerProvider,
      (previous, next) {
        if (previous?.phase != next.phase || previous?.server != next.server) {
          notifyListeners();
        }
      },
    );
  }

  late final ProviderSubscription<AuthState> _subscription;

  @override
  void dispose() {
    _subscription.close();
    super.dispose();
  }
}

/// The four destinations of DESIGN.md §3.2. Playlists arrive in phase 2; Search
/// is a labelled M3 placeholder, never a dead link.
class _TabScaffold extends ConsumerWidget {
  const _TabScaffold({required this.location, required this.child});

  final String location;
  final Widget child;

  int get _index {
    if (location.startsWith(Routes.search)) return 1;
    if (location.startsWith(Routes.settings)) return 2;
    return 0;
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Scaffold(
      // One failure surface for the whole shell: an upload that died in the queue
      // or a retry that keeps failing is drawn once, above whichever route is
      // current, and never by an individual screen.
      body: Column(
        children: [
          BerryFailureBanner(
            onRetry: () => ref.read(uploadServiceProvider.notifier).pump(),
          ),
          Expanded(child: child),
        ],
      ),
      bottomNavigationBar: SizedBox(
        height: BerryLayout.mobileBottomNavHeight,
        child: BottomNavigationBar(
          currentIndex: _index,
          onTap: (index) => context.go(
            switch (index) {
              1 => Routes.search,
              2 => Routes.settings,
              _ => Routes.library,
            },
          ),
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
