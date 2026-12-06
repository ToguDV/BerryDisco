import 'package:flutter_test/flutter_test.dart';

import 'package:berrydisco/core/http/api_providers.dart';
import 'package:berrydisco/core/storage/session_keys.dart';
import 'package:berrydisco/features/auth/domain/auth_session.dart';
import 'package:berrydisco/features/auth/presentation/auth_controller.dart';

import '../../support/fake_http_adapter.dart';

/// AC-05: one expired access token produces exactly one refresh, the request is
/// retried once, and ten concurrent 401s still produce one refresh call.
void main() {
  test(
    'ten concurrent 401s produce one refresh and every call succeeds',
    () async {
      var refreshes = 0;
      final adapter = FakeHttpAdapter((request) async {
        if (isRequest(request, '/auth/login')) {
          return jsonBody(
            authTokensJson(accessToken: 'access-1', refreshToken: 'refresh-1'),
          );
        }
        if (isRequest(request, '/auth/refresh')) {
          refreshes++;
          return jsonBody(
            authTokensJson(accessToken: 'access-9', refreshToken: 'refresh-9'),
          );
        }
        if (isRequest(request, '/tracks')) {
          final authorization = request.headers['Authorization'];
          if (authorization != 'Bearer access-9') {
            return jsonBody(errorEnvelope('token_expired'), status: 401);
          }
          return jsonBody(trackPage(ids: const ['t1']));
        }
        return jsonBody(errorEnvelope('not_found'), status: 404);
      });

      final container = testContainer(
        adapter,
        secrets: {SessionKeys.serverOrigin: testOrigin},
      );
      final controller = container.read(authControllerProvider.notifier);
      await controller.restored;
      await controller.signIn(email: 'owner@example.com', password: 'x');

      final api = container.read(apiProvider);
      final pages = await Future.wait([
        for (var index = 0; index < 10; index++) api.library2.listTracks(),
      ]);

      expect(pages, hasLength(10));
      expect(pages.every((page) => page.items.length == 1), isTrue);
      expect(refreshes, 1, reason: 'single-flight: one refresh for ten 401s');
      // The rotated token replaced the spent one in the keystore.
      expect(
        secretsOf(container).values[SessionKeys.refreshToken],
        'refresh-9',
      );
    },
  );

  test('a 401 that is not token_expired is not retried', () async {
    var refreshes = 0;
    final adapter = FakeHttpAdapter((request) async {
      if (isRequest(request, '/auth/login')) return jsonBody(authTokensJson());
      if (isRequest(request, '/auth/refresh')) {
        refreshes++;
        return jsonBody(errorEnvelope('invalid_grant'), status: 401);
      }
      return jsonBody(errorEnvelope('unauthorized'), status: 401);
    });

    final container = testContainer(
      adapter,
      secrets: {SessionKeys.serverOrigin: testOrigin},
    );
    final controller = container.read(authControllerProvider.notifier);
    await controller.restored;
    await controller.signIn(email: 'owner@example.com', password: 'x');

    await expectLater(
      container.read(apiProvider).library2.listTracks(),
      throwsA(isA<Object>()),
    );
    expect(
      refreshes,
      0,
      reason: 'unauthorized means log in again, not refresh',
    );
  });

  test(
    'a failed refresh ends the session and wipes the token (AC-06)',
    () async {
      final adapter = FakeHttpAdapter((request) async {
        if (isRequest(request, '/auth/login')) {
          return jsonBody(authTokensJson());
        }
        if (isRequest(request, '/auth/refresh')) {
          return jsonBody(errorEnvelope('invalid_grant'), status: 401);
        }
        return jsonBody(errorEnvelope('token_expired'), status: 401);
      });

      final container = testContainer(
        adapter,
        secrets: {SessionKeys.serverOrigin: testOrigin},
      );
      final controller = container.read(authControllerProvider.notifier);
      await controller.restored;
      await controller.signIn(email: 'owner@example.com', password: 'x');
      expect(container.read(authControllerProvider).phase, AuthPhase.signedIn);

      await expectLater(
        container.read(apiProvider).library2.listTracks(),
        throwsA(isA<Object>()),
      );
      // The signed-out stream reached the controller: no half-authenticated state.
      await Future<void>.delayed(Duration.zero);

      final state = container.read(authControllerProvider);
      expect(state.phase, AuthPhase.signedOut);
      expect(state.failure?.message, 'Session ended. Sign in again.');
      expect(container.read(tokenGateProvider).accessToken, isNull);
      expect(
        secretsOf(container).values.containsKey(SessionKeys.refreshToken),
        isFalse,
      );
    },
  );
}
