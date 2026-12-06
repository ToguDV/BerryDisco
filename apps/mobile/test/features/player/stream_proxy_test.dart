import 'dart:io';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:berrydisco/core/http/api_providers.dart';
import 'package:berrydisco/features/player/presentation/player_providers.dart';

import '../../support/fake_http_adapter.dart';

/// `docs/api/API.md` §14 items 2 and 8, proven on loopback: the audio plugin never
/// sees the token, `Range` reaches the server, and a `401` mid-session is repaired
/// by the app's own single-flight refresh instead of by the player.
void main() {
  const String origin = 'http://127.0.0.1:8080';

  /// Only the bytes a media player needs, as a partial-content answer.
  ResponseBody partial(Uint8List bytes, {String range = 'bytes 0-3/8'}) =>
      ResponseBody.fromBytes(
        bytes,
        206,
        headers: <String, List<String>>{
          Headers.contentTypeHeader: <String>['audio/flac'],
          Headers.contentLengthHeader: <String>['${bytes.length}'],
          'content-range': <String>[range],
          'accept-ranges': <String>['bytes'],
        },
        statusMessage: 'Partial Content',
      );

  Future<HttpClientResponse> fetch(String url, {String? range}) async {
    final client = HttpClient();
    addTearDown(() => client.close(force: true));
    final request = await client.getUrl(Uri.parse(url));
    if (range != null) request.headers.set(HttpHeaders.rangeHeader, range);
    return request.close();
  }

  test(
    'the engine reads loopback while the token and the Range reach the server',
    () async {
      final requests = <RequestOptions>[];
      final adapter = FakeHttpAdapter((request) async {
        requests.add(request);
        return partial(Uint8List.fromList(<int>[1, 2, 3, 4]));
      });
      final container = testContainer(adapter);
      container.read(dioProvider).options.baseUrl = '$origin/api/v1';
      container.read(tokenGateProvider).setAccessToken('access-1');

      final proxy = container.read(localStreamProxyProvider);
      final url = await proxy.streamUrl('0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11');

      // The URL the player fetches carries neither the token nor the track id.
      expect(url.host, '127.0.0.1');
      expect(url.toString(), isNot(contains('access-1')));
      expect(url.toString(), isNot(contains('0194d3f2')));

      final response = await fetch(url.toString(), range: 'bytes=0-3');
      final body = await response.fold<List<int>>(
        <int>[],
        (all, chunk) => all..addAll(chunk),
      );

      expect(response.statusCode, 206);
      expect(response.headers.value('content-range'), 'bytes 0-3/8');
      expect(response.headers.contentType?.mimeType, 'audio/flac');
      expect(body, <int>[1, 2, 3, 4]);

      final forwarded = requests.single;
      expect(
        forwarded.uri.path,
        '/api/v1/tracks/0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11/stream',
      );
      expect(forwarded.headers['Authorization'], 'Bearer access-1');
      expect(forwarded.headers['Range'], 'bytes=0-3');
    },
  );

  test(
    'a 401 mid-session is refreshed once by the client, not by the player',
    () async {
      var calls = 0;
      final adapter = FakeHttpAdapter((request) async {
        calls++;
        if (request.headers['Authorization'] != 'Bearer access-9') {
          return jsonBody(errorEnvelope('token_expired'), status: 401);
        }
        return partial(Uint8List.fromList(<int>[9, 9]));
      });
      final container = testContainer(adapter);
      container.read(dioProvider).options.baseUrl = '$origin/api/v1';
      final gate = container.read(tokenGateProvider)
        ..setAccessToken('access-1');
      var refreshes = 0;
      gate.attach(() async {
        refreshes++;
        gate.setAccessToken('access-9');
        return 'access-9';
      });

      final proxy = container.read(localStreamProxyProvider);
      final url = await proxy.streamUrl('t1');
      final response = await fetch(url.toString());
      final body = await response.fold<List<int>>(
        <int>[],
        (all, chunk) => all..addAll(chunk),
      );

      expect(response.statusCode, 206);
      expect(body, <int>[9, 9]);
      expect(refreshes, 1);
      expect(
        calls,
        2,
        reason: 'one rejected request and one retry, never a loop',
      );
    },
  );

  test(
    'a refresh that cannot succeed ends the play with 401, not with a hang',
    () async {
      final adapter = FakeHttpAdapter(
        (request) async =>
            jsonBody(errorEnvelope('token_expired'), status: 401),
      );
      final container = testContainer(adapter);
      container.read(dioProvider).options.baseUrl = '$origin/api/v1';
      // A session that cannot rotate is exactly a signed-out session.
      container.read(tokenGateProvider).setAccessToken('access-1');

      final proxy = container.read(localStreamProxyProvider);
      final url = await proxy.streamUrl('t1');
      final response = await fetch(url.toString());
      expect(response.statusCode, 401);
      expect(response.headers.value('content-range'), isNull);
    },
  );

  test('an unknown path on the proxy is a 404 and never an upstream request', () async {
    var calls = 0;
    final adapter = FakeHttpAdapter((request) async {
      calls++;
      return partial(Uint8List.fromList(<int>[]));
    });
    final container = testContainer(adapter);
    container.read(dioProvider).options.baseUrl = '$origin/api/v1';

    final proxy = container.read(localStreamProxyProvider);
    final url = await proxy.streamUrl('t1');
    // Same port, different secret: another app guessing the port gets nothing.
    final guessed = Uri.parse(url.toString().replaceAll('/stream', '/other'));
    final response = await fetch(guessed.toString());

    expect(response.statusCode, 404);
    expect(calls, 0);
  });
}
