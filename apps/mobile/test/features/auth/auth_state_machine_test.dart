import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:berrydisco/core/http/api_providers.dart';
import 'package:berrydisco/core/storage/session_keys.dart';
import 'package:berrydisco/features/auth/domain/auth_session.dart';
import 'package:berrydisco/features/auth/presentation/auth_controller.dart';

import '../../support/fake_http_adapter.dart';

void main() {
  group('cold start', () {
    test('with no stored origin lands on connect and stores nothing', () async {
      final adapter = FakeHttpAdapter(
        (request) async => jsonBody({'unexpected': true}),
      );
      final container = testContainer(adapter);

      final controller = container.read(authControllerProvider.notifier);
      await controller.restored;

      expect(container.read(authControllerProvider).phase, AuthPhase.signedOut);
      expect(container.read(authControllerProvider).hasServer, isFalse);
      expect(adapter.requests, isEmpty);
      expect(secretsOf(container).values, isEmpty);
    });

    test(
      'with a stored refresh token rotates it and restores the session',
      () async {
        final adapter = FakeHttpAdapter((request) async {
          if (isRequest(request, '/auth/refresh')) {
            return jsonBody(
              authTokensJson(
                accessToken: 'access-2',
                refreshToken: 'refresh-2',
              ),
            );
          }
          if (isRequest(request, '/auth/me')) {
            return jsonBody({
              'id': '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a01',
              'email': 'owner@example.com',
              'displayName': 'Owner',
              'createdAt': '2026-01-04T08:00:00Z',
            });
          }
          return jsonBody(errorEnvelope('not_found'), status: 404);
        });
        final container = testContainer(adapter, secrets: storedSession());

        await container.read(authControllerProvider.notifier).restored;

        final state = container.read(authControllerProvider);
        expect(state.phase, AuthPhase.signedIn);
        expect(state.session?.account.displayName, 'Owner');
        // The rotated token replaced the stored one: rotation, never reuse.
        expect(
          secretsOf(container).values[SessionKeys.refreshToken],
          'refresh-2',
        );
        // The access token is in memory only (AC-04).
        expect(secretsOf(container).values.values, isNot(contains('access-2')));
        expect(container.read(tokenGateProvider).accessToken, 'access-2');
      },
    );

    test(
      'a rejected refresh wipes the token and shows the login screen (AC-06)',
      () async {
        final adapter = FakeHttpAdapter(
          (request) async =>
              jsonBody(errorEnvelope('invalid_grant'), status: 401),
        );
        final container = testContainer(adapter, secrets: storedSession());

        await container.read(authControllerProvider.notifier).restored;

        final state = container.read(authControllerProvider);
        expect(state.phase, AuthPhase.signedOut);
        expect(
          state.hasServer,
          isTrue,
          reason: 'the origin is kept, the token is not',
        );
        expect(state.failure?.message, 'Session ended. Sign in again.');
        expect(
          secretsOf(container).values.containsKey(SessionKeys.refreshToken),
          isFalse,
        );
        expect(container.read(tokenGateProvider).accessToken, isNull);
      },
    );
  });

  group('connect and login', () {
    test(
      'probe stores the origin only after the health check passes',
      () async {
        final adapter = FakeHttpAdapter((request) async {
          if (isRequest(request, '/health')) {
            return jsonBody({
              'status': 'ok',
              'version': '0.1.0',
              'uptimeSec': 12,
              'time': '2026-12-05T10:00:00Z',
            });
          }
          return jsonBody(errorEnvelope('not_found'), status: 404);
        });
        final container = testContainer(adapter);
        await container.read(authControllerProvider.notifier).restored;

        await container
            .read(authControllerProvider.notifier)
            .connect(testOrigin);

        final state = container.read(authControllerProvider);
        expect(state.phase, AuthPhase.signedOut);
        expect(state.server?.origin, testOrigin);
        expect(
          secretsOf(container).values[SessionKeys.serverOrigin],
          testOrigin,
        );
        // The health endpoint sits under the contract's server prefix.
        expect(adapter.requests.single.uri.path, '/api/v1/health');
      },
    );

    test(
      'an unreachable host fails, stores nothing and offers a retry (AC-02)',
      () async {
        final adapter = FakeHttpAdapter(
          (request) async => throw DioException.connectionError(
            requestOptions: request,
            reason: 'refused',
          ),
        );
        final container = testContainer(adapter);
        await container.read(authControllerProvider.notifier).restored;

        await container
            .read(authControllerProvider.notifier)
            .connect('http://10.0.0.9:9');

        final state = container.read(authControllerProvider);
        expect(state.failure?.message, 'Server unreachable. Retry.');
        expect(state.failure?.retryable, isTrue);
        expect(state.busy, isFalse);
        expect(secretsOf(container).values, isEmpty);
      },
    );

    test('a malformed address never reaches the network', () async {
      final adapter = FakeHttpAdapter((request) async => jsonBody({}));
      final container = testContainer(adapter);
      await container.read(authControllerProvider.notifier).restored;

      await container
          .read(authControllerProvider.notifier)
          .connect('music.example.tld');

      expect(
        container.read(authControllerProvider).failure?.message,
        AuthCopy.invalidServer,
      );
      expect(adapter.requests, isEmpty);
    });

    test('login sends the contract body with a persisted device id', () async {
      final adapter = FakeHttpAdapter((request) async {
        if (isRequest(request, '/auth/login')) {
          return jsonBody(authTokensJson());
        }
        return jsonBody(errorEnvelope('not_found'), status: 404);
      });
      final container = testContainer(
        adapter,
        secrets: {SessionKeys.serverOrigin: testOrigin},
      );
      await container.read(authControllerProvider.notifier).restored;

      await container
          .read(authControllerProvider.notifier)
          .signIn(email: 'owner@example.com', password: 'correct-horse');

      final state = container.read(authControllerProvider);
      expect(state.phase, AuthPhase.signedIn);

      final login = adapter.requests.singleWhere(
        (r) => isRequest(r, '/auth/login'),
      );
      expect(login.uri.path, '/api/v1/auth/login');
      // The generated client encodes the body itself; decode it to assert the
      // exact contract fields.
      final body = jsonDecode(login.data! as String) as Map<String, Object?>;
      expect(body['email'], 'owner@example.com');
      expect(body['password'], 'correct-horse');
      expect(body['platform'], 'android');
      expect(
        body.containsKey('userId'),
        isFalse,
        reason: 'single user, no user id',
      );
      expect(
        body['deviceId'],
        secretsOf(container).values[SessionKeys.deviceId],
        reason: 'deviceId is generated once and reused across logins',
      );
    });

    test('invalid credentials keep the origin and show one line', () async {
      final adapter = FakeHttpAdapter(
        (request) async =>
            jsonBody(errorEnvelope('invalid_credentials'), status: 401),
      );
      final container = testContainer(
        adapter,
        secrets: {SessionKeys.serverOrigin: testOrigin},
      );
      await container.read(authControllerProvider.notifier).restored;

      await container
          .read(authControllerProvider.notifier)
          .signIn(email: 'owner@example.com', password: 'wrong');

      final state = container.read(authControllerProvider);
      expect(state.phase, AuthPhase.signedOut);
      expect(state.failure?.message, 'Email or password is incorrect.');
      expect(state.hasServer, isTrue);
    });

    test(
      'sign out revokes every device when asked, and keeps the origin',
      () async {
        final adapter = FakeHttpAdapter((request) async {
          if (isRequest(request, '/auth/login')) {
            return jsonBody(authTokensJson());
          }
          if (isRequest(request, '/auth/logout')) {
            return ResponseBody.fromString('', 204);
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

        await controller.signOut(allDevices: true);

        final logout = adapter.requests.singleWhere(
          (r) => isRequest(r, '/auth/logout'),
        );
        final body = jsonDecode(logout.data! as String) as Map<String, Object?>;
        expect(body['allDevices'], isTrue);
        expect(body['refreshToken'], 'refresh-1');
        expect(
          container.read(authControllerProvider).phase,
          AuthPhase.signedOut,
        );
        expect(
          container.read(authControllerProvider).server?.origin,
          testOrigin,
        );
        expect(
          secretsOf(container).values.containsKey(SessionKeys.refreshToken),
          isFalse,
        );
      },
    );

    test(
      'changing the server forgets the origin and clears the token',
      () async {
        final container = testContainer(
          FakeHttpAdapter((request) async => ResponseBody.fromString('', 204)),
          secrets: storedSession(),
        );
        final controller = container.read(authControllerProvider.notifier);
        await controller.restored;

        await controller.changeServer();

        final state = container.read(authControllerProvider);
        expect(state.phase, AuthPhase.signedOut);
        expect(state.hasServer, isFalse);
        expect(
          secretsOf(container).values.containsKey(SessionKeys.serverOrigin),
          isFalse,
        );
        expect(
          secretsOf(container).values.containsKey(SessionKeys.refreshToken),
          isFalse,
        );
      },
    );
  });
}
