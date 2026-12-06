import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:berrydisco/core/config/server_origin.dart';
import 'package:berrydisco/core/http/api_providers.dart';
import 'package:berrydisco/core/storage/secret_store.dart';
import 'package:berrydisco/core/storage/storage_providers.dart';
import 'package:berrydisco/core/storage/session_keys.dart';

/// A transport that answers from a function instead of a socket.
///
/// The tests below therefore exercise the real Dio stack: the generated client,
/// the auth interceptor, and the request shapes. Only the bytes are fake
/// (`docs/qa/TESTING.md` §8: widget and unit tests never open a socket).
final class FakeHttpAdapter implements HttpClientAdapter {
  FakeHttpAdapter(this.handler);

  /// Maps a request to a response. Throwing a `DioException` simulates a
  /// transport failure.
  final Future<ResponseBody> Function(RequestOptions request) handler;

  /// Every request the client produced, in order, for shape assertions.
  final List<RequestOptions> requests = <RequestOptions>[];

  int countWhere(bool Function(RequestOptions request) test) =>
      requests.where(test).length;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) {
    requests.add(options);
    return handler(options);
  }

  @override
  void close({bool force = false}) {}
}

/// JSON response body.
ResponseBody jsonBody(
  Object? body, {
  int status = 200,
  Map<String, String>? headers,
}) {
  return ResponseBody.fromString(
    jsonEncode(body),
    status,
    headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
      ...{
        for (final entry in (headers ?? const <String, String>{}).entries)
          entry.key: [entry.value],
      },
    },
  );
}

/// The contract's error envelope.
Map<String, Object?> errorEnvelope(
  String code, {
  Map<String, Object?> details = const {},
}) => {
  'error': {
    'code': code,
    'message': 'Contract message, never shown by the client.',
    'details': details,
    'requestId': '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a0a',
  },
};

/// A page of tracks as `GET /tracks` returns it.
Map<String, Object?> trackPage({
  required List<String> ids,
  String? nextCursor,
  String albumId = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21',
}) => {
  'items': [for (final id in ids) trackJson(id: id, albumId: albumId)],
  'nextCursor': nextCursor,
};

/// One track as `components.schemas.Track` declares it.
Map<String, Object?> trackJson({
  required String id,
  String albumId = '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a21',
  String title = 'Xtal',
  int discNo = 1,
  int trackNo = 1,
  int durationMs = 293000,
}) => {
  'id': id,
  'title': title,
  'albumId': albumId,
  'albumTitle': 'Selected Ambient Works 85-92',
  'albumArtistId': '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31',
  'albumArtistName': 'Aphex Twin',
  'artists': [
    {'id': '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a31', 'name': 'Aphex Twin'},
  ],
  'genreId': '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a41',
  'genreSlug': 'ambient',
  'genreName': 'Ambient',
  'trackNo': trackNo,
  'discNo': discNo,
  'year': 1992,
  'durationMs': durationMs,
  'codec': 'flac',
  'container': 'flac',
  'bitrateKbps': 812,
  'bitrateMode': 'lossless',
  'sampleRateHz': 44100,
  'channels': 2,
  'fileSizeBytes': 30015488,
  'sha256': '4512952205e31d1bd9114a7fddf86ff39ea24522e7492655e800e8b7d652b5c7',
  'metadataConfidence': 'high',
  'playCount': 14,
  'lastPlayedAt': '2026-12-01T20:11:03Z',
  'addedAt': '2026-10-01T09:15:00Z',
  'updatedAt': '2026-10-01T09:15:00Z',
  'hasCover': true,
};

/// One `AuthTokens` payload.
Map<String, Object?> authTokensJson({
  String accessToken = 'access-1',
  String refreshToken = 'refresh-1',
}) => {
  'accessToken': accessToken,
  'tokenType': 'Bearer',
  'expiresIn': 900,
  'refreshToken': refreshToken,
  'refreshExpiresIn': 2592000,
  'user': {
    'id': '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a01',
    'email': 'owner@example.com',
    'displayName': 'Owner',
    'createdAt': '2026-01-04T08:00:00Z',
    'lastLoginAt': '2026-12-05T10:14:52Z',
  },
};

const String testOrigin = 'http://127.0.0.1:8080';

final ServerOrigin testServerOrigin = ServerOrigin.tryParse(testOrigin)!;

/// A container wired to [adapter] and an in-memory keystore.
ProviderContainer testContainer(
  FakeHttpAdapter adapter, {
  Map<String, String>? secrets,
}) {
  final container = ProviderContainer(
    overrides: [
      httpClientAdapterProvider.overrideWithValue(adapter),
      secretStoreProvider.overrideWithValue(InMemorySecretStore(secrets)),
    ],
    retry: (retryCount, error) => null,
  );
  addTearDown(container.dispose);
  return container;
}

/// Reads the keystore the container was built with.
InMemorySecretStore secretsOf(ProviderContainer container) =>
    container.read(secretStoreProvider) as InMemorySecretStore;

/// Seeds the keystore as a previous successful login would have left it.
Map<String, String> storedSession({String refreshToken = 'refresh-1'}) => {
  SessionKeys.serverOrigin: testOrigin,
  SessionKeys.refreshToken: refreshToken,
  SessionKeys.deviceId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a05',
};

/// Matches a request to a path suffix, ignoring the `/api/v1` prefix and query.
bool isRequest(RequestOptions request, String path) =>
    request.uri.path.endsWith(path);
