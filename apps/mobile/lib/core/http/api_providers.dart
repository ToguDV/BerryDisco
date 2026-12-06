import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/berry_disco_api.dart';
import '../config/api_config.dart';
import 'auth_interceptor.dart';
import 'token_gate.dart';

/// Test seam: a fake transport for the whole client. Null in the app, where Dio's
/// default `IOHttpClientAdapter` is used.
final httpClientAdapterProvider = Provider<HttpClientAdapter?>((ref) => null);

/// The token holder every request goes through. Created before the transport so
/// the interceptor can be constructed synchronously.
final tokenGateProvider = Provider<TokenGate>((ref) => TokenGate());

/// The one HTTP client of the app.
///
/// `baseUrl` is empty until a server origin is known: the connect screen sets it
/// on a successful probe, and session restore sets it from storage.
final dioProvider = Provider<Dio>((ref) {
  final dio = Dio(
    BaseOptions(
      connectTimeout: ApiConfig.connectTimeout,
      receiveTimeout: ApiConfig.receiveTimeout,
      sendTimeout: ApiConfig.sendTimeout,
      headers: {
        'User-Agent': ApiConfig.userAgent,
        'Accept': 'application/json',
      },
      // The contract's error envelope is read by the interceptor and the error
      // mapper, never by a widget.
      responseType: ResponseType.json,
    ),
  );
  final adapter = ref.watch(httpClientAdapterProvider);
  if (adapter != null) dio.httpClientAdapter = adapter;
  dio.interceptors.add(
    AuthInterceptor(dio: dio, tokens: ref.watch(tokenGateProvider)),
  );
  ref.onDispose(dio.close);
  return dio;
});

/// Generated client over the contract (ADR-0016). Never edited by hand.
final apiProvider = Provider<BerryDiscoApi>(
  (ref) => BerryDiscoApi(ref.watch(dioProvider)),
);
