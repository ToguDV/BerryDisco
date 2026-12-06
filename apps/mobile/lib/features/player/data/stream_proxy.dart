import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:dio/dio.dart';

/// The authenticated stream, served to the audio engine from loopback.
///
/// **Why a proxy.** `docs/api/API.md` §8 requires a bearer header on
/// `GET /tracks/{trackId}/stream`, and the audio plugin (`just_audio` on
/// ExoPlayer) would have to be handed that header itself: a token captured at
/// `setUrl` time that nothing can refresh. Eight minutes into a track the access
/// token expires, the engine's source answers 401 and the listener hears it.
///
/// This class keeps the token where it already lives. The engine fetches
/// `http://127.0.0.1:<port>/<secret>/stream`, a URL with no credentials and no
/// track id in it; every upstream request goes through the app's own `Dio`, so it
/// carries the bearer header, takes part in the single-flight refresh
/// (`core/http/auth_interceptor.dart`) and inherits the one 401 policy: refresh
/// once, retry once. A `401` that survives that policy is relayed to the engine,
/// which is what becomes the player's failure line.
///
/// **Range.** The engine's `Range` header is forwarded verbatim and the server's
/// answer (`200`, `206` with `Content-Range`, `416`) is returned unchanged, so
/// seeking stays the server's range logic instead of a second implementation here
/// (`API.md` §14 item 8).
///
/// **Covers.** `MediaItem.artUri` in the media notification is fetched by the
/// plugin, not by this app, so it cannot carry a bearer header either. The same
/// proxy serves `GET /tracks/{trackId}/cover` under `/<secret>/cover`.
///
/// **Scope of exposure.** The server binds `InternetAddress.loopbackIPv4` only,
/// and the path segment is 24 random bytes per source rather than the track id, so
/// another app on the device cannot enumerate the library by guessing ports
/// (`ARCHITECTURE.md` §8.2).
final class LocalStreamProxy {
  LocalStreamProxy({required this.dio, Random? random})
    : _random = random ?? Random.secure();

  /// The app's one transport. Never a second `Dio`: a second one would own a
  /// second token path, which is the mistake this class exists to avoid.
  final Dio dio;

  final Random _random;

  Future<HttpServer>? _binding;
  HttpServer? _server;

  /// Secret path segment to the route it serves, in insertion order so the oldest
  /// entry can be evicted instead of growing for the whole session.
  final Map<String, _Route> _routes = <String, _Route>{};

  /// How many sources stay addressable at once: the current queue's neighbourhood,
  /// not the whole library.
  static const int _maxRoutes = 32;

  /// Headers a media player needs and a JSON client ignores.
  static const List<String> _forwarded = <String>[
    Headers.contentTypeHeader,
    Headers.contentLengthHeader,
    'content-range',
    'accept-ranges',
    'etag',
    'cache-control',
    'last-modified',
    'content-disposition',
  ];

  /// Loopback URL the engine may fetch for [trackId]'s audio.
  Future<Uri> streamUrl(String trackId) =>
      _register(_Route(trackId: trackId, path: 'stream', upstream: '/stream'));

  /// Loopback URL for the track's cover, for the media notification.
  Future<Uri> coverUrl(String trackId) =>
      _register(_Route(trackId: trackId, path: 'cover', upstream: '/cover'));

  /// Stops serving. In-flight responses end when their engine closes them.
  Future<void> close() async {
    _routes.clear();
    final server = _server;
    _server = null;
    _binding = null;
    await server?.close(force: true);
  }

  Future<Uri> _register(_Route route) async {
    final server = await _bind();
    final secret = _secret();
    _routes[secret] = route;
    while (_routes.length > _maxRoutes) {
      _routes.remove(_routes.keys.first);
    }
    return Uri(
      scheme: 'http',
      host: server.address.address,
      port: server.port,
      pathSegments: <String>[secret, route.path],
    );
  }

  Future<HttpServer> _bind() {
    final pending = _binding;
    if (pending != null) return pending;
    final binding = HttpServer.bind(InternetAddress.loopbackIPv4, 0).then((
      server,
    ) {
      _server = server;
      server.listen(
        (request) => unawaited(_handle(request)),
        onError: (Object _) {},
        cancelOnError: false,
      );
      return server;
    });
    _binding = binding;
    return binding;
  }

  String _secret() {
    final bytes = List<int>.generate(24, (_) => _random.nextInt(256));
    return base64UrlEncode(bytes).replaceAll(RegExp('[=-]'), '');
  }

  Future<void> _handle(HttpRequest request) async {
    final response = request.response;
    try {
      final segments = request.uri.pathSegments;
      final route = segments.length == 2 ? _routes[segments.first] : null;
      if (route == null || route.path != segments[1]) {
        response.statusCode = HttpStatus.notFound;
        await response.close();
        return;
      }
      if (request.method != 'GET' && request.method != 'HEAD') {
        response.statusCode = HttpStatus.methodNotAllowed;
        await response.close();
        return;
      }
      await _pump(request, route);
    } on Object {
      // A player that abandons a seek closes the socket under us. Nothing to
      // report: the engine asks again with a new range.
      await _closeQuietly(response);
    }
  }

  Future<void> _pump(HttpRequest request, _Route route) async {
    final response = request.response;
    final range = request.headers.value(HttpHeaders.rangeHeader);
    final Response<ResponseBody> upstream;
    try {
      upstream = await dio.request<ResponseBody>(
        '/tracks/${Uri.encodeComponent(route.trackId)}${route.upstream}',
        options: Options(
          method: request.method,
          responseType: ResponseType.stream,
          // A `401` must reach the interceptor as an error so the single refresh
          // path can run. Every other status is a legitimate answer (206, 304,
          // 416) and is relayed.
          validateStatus: (status) =>
              status != null && status != HttpStatus.unauthorized,
          // A paused player reads nothing for minutes; the JSON receive timeout
          // would kill a stream that is behaving.
          receiveTimeout: Duration.zero,
          headers: <String, Object?>{
            HttpHeaders.rangeHeader: ?range,
            HttpHeaders.acceptHeader: '*/*',
          },
        ),
      );
    } on DioException {
      // Refresh failed or the server is gone. The engine turns this into the
      // player's failure line; there is no second retry here.
      response.statusCode = HttpStatus.unauthorized;
      await _closeQuietly(response);
      return;
    }

    final body = upstream.data;
    response.statusCode = upstream.statusCode ?? HttpStatus.ok;
    for (final name in _forwarded) {
      final value = upstream.headers.value(name);
      if (value != null) response.headers.set(name, value);
    }
    if (request.method == 'HEAD' || body == null) {
      await _closeQuietly(response);
      return;
    }
    try {
      await response.addStream(body.stream);
      await response.close();
    } on Object {
      // Client closed mid-stream: cancelling the sink cancels the upstream
      // subscription, so the server's file read stops too.
      await _closeQuietly(response);
    }
  }

  Future<void> _closeQuietly(HttpResponse response) async {
    try {
      await response.close();
    } on Object {
      // Already closed by the peer.
    }
  }
}

/// One loopback source: which track, which suffix, which contract route.
final class _Route {
  const _Route({
    required this.trackId,
    required this.path,
    required this.upstream,
  });

  final String trackId;

  /// Path segment the engine fetches (`stream`, `cover`).
  final String path;

  /// Suffix on the contract's track route (`/stream`, `/cover`).
  final String upstream;
}
