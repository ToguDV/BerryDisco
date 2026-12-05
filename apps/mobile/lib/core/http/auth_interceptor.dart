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
  Future<void> onError(DioException err, ErrorInterceptorHandler handler) async {
    final options = err.requestOptions;
    if (err.response?.statusCode != 401) return handler.next(err);
    if (options.extra[retriedKey] == true) return handler.next(err);
    // A refresh must never trigger a refresh: `POST /auth/refresh` failing is
    // the end of the session, not a retry candidate.
    if (options.path.contains('/auth/')) return handler.next(err);
    if (!_isExpired(err)) return handler.next(err);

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
  bool _isExpired(DioException err) {
    final data = err.response?.data;
    if (data is Map<String, Object?>) {
      final envelope = data['error'];
      if (envelope is Map<String, Object?>) {
        return envelope['code'] == 'token_expired';
      }
    }
    return false;
  }

  /// Exposed so a test can assert the mapping the interceptor relies on.
  static ApiFailure failureFor(DioException error) => mapDioException(error);
}
