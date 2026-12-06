import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:berrydisco/api/server/models/error2_error_code.dart';
import 'package:berrydisco/core/errors/api_failure.dart';

import 'package:berrydisco/features/auth/presentation/auth_controller.dart';
import 'package:berrydisco/features/library/domain/queries.dart';
import 'package:berrydisco/features/library/presentation/library_providers.dart';

import '../../support/fake_http_adapter.dart';

/// The browse state machine: one page, then another, merging by server id, with
/// the request shapes the contract declares.
void main() {
  FakeHttpAdapter signedIn(
    Future<ResponseBody> Function(dynamic request) tracks,
  ) {
    return FakeHttpAdapter((request) async {
      if (isRequest(request, '/auth/refresh')) {
        return jsonBody(authTokensJson());
      }
      if (isRequest(request, '/auth/me')) {
        return jsonBody({
          'id': '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a01',
          'email': 'owner@example.com',
          'displayName': 'Owner',
          'createdAt': '2026-01-04T08:00:00Z',
        });
      }
      if (isRequest(request, '/tracks')) return tracks(request);
      return jsonBody(errorEnvelope('not_found'), status: 404);
    });
  }

  test('loads a page, appends the next one and drops a repeated id', () async {
    final adapter = signedIn((request) async {
      if (request.uri.queryParameters.containsKey('cursor')) {
        // The server may repeat the boundary row; the client must not duplicate it.
        return jsonBody(trackPage(ids: const ['t2', 't3'], nextCursor: null));
      }
      return jsonBody(
        trackPage(ids: const ['t1', 't2'], nextCursor: 'cursor-1'),
      );
    });

    final container = testContainer(adapter, secrets: storedSession());
    await container.read(authControllerProvider.notifier).restored;

    final provider = trackListProvider(const TrackQuery());
    final first = await container.read(provider.future);
    expect(first.items.map((track) => track.id), ['t1', 't2']);
    expect(first.hasMore, isTrue);

    await container.read(provider.notifier).loadMore();

    final merged = container.read(provider).value!;
    expect(merged.items.map((track) => track.id), ['t1', 't2', 't3']);
    expect(merged.items, hasLength(3));
    expect(merged.hasMore, isFalse);
    expect(merged.loadingMore, isFalse);
  });

  test('sends the contract query shape and the 50-row page size', () async {
    final adapter = signedIn(
      (request) async => jsonBody(trackPage(ids: const ['t1'])),
    );
    final container = testContainer(adapter, secrets: storedSession());
    await container.read(authControllerProvider.notifier).restored;

    await container.read(
      trackListProvider(const TrackQuery.album('album-1')).future,
    );

    final request = adapter.requests.last;
    expect(request.uri.path, '/api/v1/tracks');
    expect(request.uri.queryParameters['limit'], '50');
    expect(request.uri.queryParameters['albumId'], 'album-1');
    expect(request.uri.queryParameters.containsKey('sort'), isFalse);
    expect(request.headers['Authorization'], 'Bearer access-1');
  });

  test('an empty library is empty, not an error (AC-16)', () async {
    final adapter = signedIn(
      (request) async => jsonBody(trackPage(ids: const [])),
    );
    final container = testContainer(adapter, secrets: storedSession());
    await container.read(authControllerProvider.notifier).restored;

    final data = await container.read(
      trackListProvider(const TrackQuery()).future,
    );

    expect(data.isEmpty, isTrue);
    expect(data.hasMore, isFalse);
    expect(container.read(trackListProvider(const TrackQuery())).error, isNull);
  });

  test(
    'a failed first page surfaces as an ApiFailure the screen can retry',
    () async {
      final adapter = signedIn(
        (request) async =>
            jsonBody(errorEnvelope('service_unavailable'), status: 503),
      );
      final container = testContainer(adapter, secrets: storedSession());
      await container.read(authControllerProvider.notifier).restored;

      final provider = trackListProvider(const TrackQuery());
      await expectLater(
        container.read(provider.future),
        throwsA(isA<Object>()),
      );

      final state = container.read(provider);
      expect(state.error, isA<ServerFailure>());
      expect(
        (state.error! as ServerFailure).code,
        Error2ErrorCode.serviceUnavailable,
      );
    },
  );

  test('a failed append keeps the loaded rows', () async {
    var calls = 0;
    final adapter = signedIn((request) async {
      calls++;
      if (calls > 1) {
        return jsonBody(errorEnvelope('service_unavailable'), status: 503);
      }
      return jsonBody(trackPage(ids: const ['t1'], nextCursor: 'cursor-1'));
    });
    final container = testContainer(adapter, secrets: storedSession());
    await container.read(authControllerProvider.notifier).restored;

    final provider = trackListProvider(const TrackQuery());
    await container.read(provider.future);
    await container.read(provider.notifier).loadMore();

    final state = container.read(provider).value!;
    expect(state.items.map((track) => track.id), ['t1']);
    expect(state.loadMoreFailure?.message, 'Server unavailable. Retry.');
    expect(state.hasMore, isTrue, reason: 'the cursor is kept for a retry');
  });
}
