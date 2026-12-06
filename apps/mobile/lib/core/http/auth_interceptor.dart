import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';

import '../errors/api_failure.dart';
import 'token_gate.dart';

/// Attaches the bearer token and performs the contract's one-shot recovery:
/// a 401 carrying `token_expired` refreshes once and retries the original
/// request exactly once (`docs/api/API.md` §3.6, AC-05).
///
/// Any other 401 is passed through: it means log in again, and the auth layer
/// decides that, not the transport.
final class AuthInterceptor extends Interceptor {
  AuthInterceptor({required this.dio, required this.tokens});

  /// Used to replay the original request after a successful refresh.
  final Dio dio;

  final TokenGate tokens;

  /// Marks a request that already took part in one refresh-and-retry cycle.
  static const String retriedKey = 'berry.discovery.retried';

  static const String _authorization = 'Authorization';

  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    final token = tokens.accessToken;
    if (token != null && !options.headers.containsKey(_authorization)) {
      options.headers[_authorization] = 'Bearer $token';
    }
    handler.next(options);
  }

  @override
  Future<void> onError(
    DioException err,
    ErrorInterceptorHandler handler,
  ) async {
    final options = err.requestOptions;
    if (err.response?.statusCode != 401) return handler.next(err);
    if (options.extra[retriedKey] == true) return handler.next(err);
    // A refresh must never trigger a refresh: `POST /auth/refresh` failing is
    // the end of the session, not a retry candidate.
    if (options.path.contains('/auth/')) return handler.next(err);
    if (!await _isExpired(err)) return handler.next(err);

    final token = await tokens.rotate();
    if (token == null) return handler.next(err);

    final retry = options
      ..extra[retriedKey] = true
      ..headers[_authorization] = 'Bearer $token';
    try {
      final response = await dio.fetch<dynamic>(retry);
      handler.resolve(response);
    } on DioException catch (error) {
      handler.next(error);
    }
  }

  /// `token_expired` is the only 401 the contract defines as retryable. A body
  /// without a readable code is not assumed to be one.
  ///
  /// The body arrives in two shapes because this client uses both response modes:
  /// a decoded map for JSON requests, and a [ResponseBody] for streamed ones — the
  /// audio proxy streams (`features/player/data/stream_proxy.dart`), and its 401 is
  /// an ordinary contract error envelope. Reading a few kilobytes of an error body
  /// is what keeps one 401 policy for both.
  Future<bool> _isExpired(DioException err) async {
    final data = err.response?.data;
    if (data is Map<String, Object?>) return _isExpiredCode(data);
    if (data is ResponseBody) {
      final body = await _readText(data.stream);
      if (body == null) return false;
      try {
        final decoded = jsonDecode(body);
        if (decoded is Map<String, Object?>) return _isExpiredCode(decoded);
      } on FormatException {
        return false;
      }
    }
    return false;
  }

  static bool _isExpiredCode(Map<String, Object?> body) {
    final envelope = body['error'];
    if (envelope is Map<String, Object?>) {
      return envelope['code'] == 'token_expired';
    }
    return false;
  }

  /// Reads at most [maxErrorBodyBytes] of an error body. A 401 envelope is a few
  /// hundred bytes; anything larger is not the contract's answer and is ignored
  /// rather than buffered.
  static Future<String?> _readText(Stream<Uint8List> stream) async {
    const int maxErrorBodyBytes = 4096;
    final bytes = <int>[];
    try {
      await for (final chunk in stream) {
        bytes.addAll(chunk);
        if (bytes.length >= maxErrorBodyBytes) break;
      }
    } on Object {
      return null;
    }
    if (bytes.isEmpty) return null;
    return utf8.decode(bytes, allowMalformed: true);
  }

  /// Exposed so a test can assert the mapping the interceptor relies on.
  static ApiFailure failureFor(DioException error) => mapDioException(error);
}
