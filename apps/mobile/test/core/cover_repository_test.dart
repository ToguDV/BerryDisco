import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:berrydisco/api/berry_disco_api.dart';
import 'package:berrydisco/core/errors/api_failure.dart';
import 'package:berrydisco/core/http/auth_interceptor.dart';
import 'package:berrydisco/core/http/token_gate.dart';
import 'package:berrydisco/core/media/cover_cache.dart';
import 'package:berrydisco/core/media/cover_gateway.dart';
import 'package:berrydisco/core/media/cover_reference.dart';
import 'package:berrydisco/core/media/cover_repository.dart';

import '../support/fake_http_adapter.dart';
import '../support/fake_upload.dart';

/// The authenticated cover pipeline, over the real Dio stack.
///
/// Two things are being proven, because phase 1 shipped a plain monogram for both:
/// the bytes come through the bearer-authenticated client (never an
/// unauthenticated `Image.network`), and a fetched image is reused from disk
/// instead of being re-downloaded on every rebuild.
void main() {
  late Directory temporary;
  late FakeClock clock;

  setUp(() async {
    temporary = await Directory.systemTemp.createTemp('berrydisco_covers');
    clock = FakeClock();
  });

  tearDown(() async {
    if (await temporary.exists()) await temporary.delete(recursive: true);
  });

  CoverRepository build(
    FakeHttpAdapter adapter, {
    Directory? directory,
    Duration maxAge = const Duration(days: 7),
    TokenGate? gate,
  }) {
    final dio = Dio(BaseOptions(baseUrl: '$testOrigin/api/v1'))
      ..httpClientAdapter = adapter;
    dio.interceptors.add(
      AuthInterceptor(
        dio: dio,
        tokens: gate ?? (TokenGate()..setAccessToken('access-1')),
      ),
    );
    return CoverRepository(
      gateway: ApiCoverGateway(BerryDiscoApi(dio)),
      cache: FileCoverCache(directory: () async => directory ?? temporary),
      now: clock.call,
      maxAge: maxAge,
    );
  }

  ResponseBody imageBody(List<int> bytes) => ResponseBody.fromBytes(
    bytes,
    200,
    headers: {
      Headers.contentTypeHeader: ['image/jpeg'],
      Headers.contentLengthHeader: ['${bytes.length}'],
    },
  );

  final image = List<int>.generate(16, (index) => index * 2);

  test('fetches a track cover through the authenticated client and caches it on disk', () async {
    final adapter = FakeHttpAdapter((request) async {
      if (isRequest(request, '/tracks/track-1/cover')) return imageBody(image);
      return jsonBody(errorEnvelope('not_found'), status: 404);
    });
    final repository = build(adapter);

    final bytes = await repository.cover(const CoverReference.track('track-1'));

    expect(bytes, image);
    final cover = adapter.requests.single;
    expect(cover.uri.path, '/api/v1/tracks/track-1/cover');
    expect(
      cover.headers['Authorization'],
      'Bearer access-1',
      reason: 'the token comes from the interceptor, never from a URL',
    );

    final files = temporary.listSync().whereType<File>().toList();
    expect(files, hasLength(1), reason: 'one image, keyed by server id');
    expect(files.single.lengthSync(), image.length);
  });

  test('a second read is served from the cache, not the network', () async {
    final adapter = FakeHttpAdapter((request) async => imageBody(image));
    final first = build(adapter);
    await first.cover(const CoverReference.track('track-1'));
    final requestsAfterFirst = adapter.requests.length;

    // A new repository with an empty memory layer: the disk cache is what makes
    // this free.
    final second = build(adapter);
    final bytes = await second.cover(const CoverReference.track('track-1'));

    expect(bytes, image);
    expect(adapter.requests.length, requestsAfterFirst);
  });

  test(
    'a stale entry is refetched, and a failed refetch still serves it',
    () async {
      final adapter = FakeHttpAdapter((request) async => imageBody(image));
      final repository = build(adapter, maxAge: Duration.zero);
      await repository.cover(const CoverReference.track('track-1'));
      expect(adapter.requests, hasLength(1));

      // Stale: the next read revalidates. Offline, the old bytes are better than a
      // monogram, so they come back from the catch block.
      final offline = CoverRepository(
        gateway: _FailingGateway(),
        cache: FileCoverCache(directory: () async => temporary),
        now: clock.call,
        maxAge: Duration.zero,
      );
      final stale = await offline.cover(const CoverReference.track('track-1'));
      expect(stale, image);
    },
  );

  test(
    'no cover art is a placeholder, cached as an answer and never retried',
    () async {
      final adapter = FakeHttpAdapter(
        (request) async => jsonBody(
          errorEnvelope('not_found', details: {'reason': 'no_cover'}),
          status: 404,
        ),
      );
      final repository = build(adapter);

      expect(
        await repository.cover(const CoverReference.track('track-1')),
        isNull,
      );
      expect(
        await repository.cover(const CoverReference.track('track-1')),
        isNull,
      );
      expect(
        adapter.requests,
        hasLength(1),
        reason: 'API.md §8: render a placeholder, never retry',
      );
    },
  );

  test(
    'an album cover is reached through a track that reports artwork',
    () async {
      final adapter = FakeHttpAdapter((request) async {
        if (isRequest(request, '/tracks')) {
          // The first track of the album has no artwork of its own; the second one
          // carries the album's. `hasCover` is what the client filters on.
          final plain = trackJson(id: 'track-plain', albumId: 'album-1')
            ..['hasCover'] = false;
          return jsonBody({
            'items': [plain, trackJson(id: 'track-1', albumId: 'album-1')],
            'nextCursor': null,
          });
        }
        if (isRequest(request, '/tracks/track-plain/cover')) {
          return jsonBody(
            errorEnvelope('not_found', details: {'reason': 'no_cover'}),
            status: 404,
          );
        }
        return imageBody(image);
      });
      final repository = build(adapter);

      final bytes = await repository.cover(
        const CoverReference.album('album-1'),
      );

      expect(bytes, image);
      final tracksRequest = adapter.requests.firstWhere(
        (request) => isRequest(request, '/tracks'),
      );
      expect(tracksRequest.uri.queryParameters['albumId'], 'album-1');
      final coverRequest = adapter.requests.last;
      expect(
        coverRequest.uri.path,
        endsWith('/tracks/track-1/cover'),
        reason: 'the track that has art',
      );

      // The album resolution is remembered for the session: a grid rebuild does not
      // ask "which track holds this album's art" again.
      final requestsAfterFirst = adapter.requests.length;
      await repository.cover(const CoverReference.album('album-1'));
      expect(adapter.requests.length, requestsAfterFirst);
    },
  );

  test(
    'an unreadable answer leaves the placeholder instead of throwing',
    () async {
      final adapter = FakeHttpAdapter(
        (request) async =>
            jsonBody(errorEnvelope('internal_error'), status: 500),
      );
      final repository = build(adapter);

      expect(
        await repository.cover(const CoverReference.track('track-1')),
        isNull,
      );
    },
  );

  test('the cache never hands out a half-written image', () async {
    final cache = FileCoverCache(directory: () async => temporary);
    await cache.write(
      const CoverReference.track('track-1'),
      imageBytes(4),
      now: clock(),
    );
    final partially = File('${temporary.path}/track_track-1.img.tmp');
    await partially.writeAsBytes([1, 2]);

    final cached = await cache.read(const CoverReference.track('track-1'));

    expect(cached, isNotNull);
    expect(
      cached!.bytes,
      hasLength(4),
      reason: 'only the renamed file is an entry',
    );
    expect(
      await partially.exists(),
      isTrue,
      reason: 'the temporary is not the entry',
    );
    expect(
      temporary.listSync().whereType<File>().map(
        (file) => file.uri.pathSegments.last,
      ),
      contains('track_track-1.img'),
    );
  });
}

/// A gateway that answers like an offline device.
final class _FailingGateway implements CoverGateway {
  @override
  Future<String?> coverTrackOfAlbum(String albumId) async => null;

  @override
  Future<List<int>?> trackCover(String trackId) async =>
      throw const NetworkFailure(host: '127.0.0.1');
}
