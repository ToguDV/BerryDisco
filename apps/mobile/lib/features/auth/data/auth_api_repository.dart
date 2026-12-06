import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';

import '../../../api/berry_disco_api.dart';
import '../../../core/config/api_config.dart';
import '../../../core/config/server_origin.dart';
import '../../../core/errors/api_failure.dart';
import '../../../core/http/api_providers.dart';
import '../../../core/http/token_gate.dart';
import '../../../core/storage/device_identity.dart';
import '../../../core/storage/secret_store.dart';
import '../../../core/storage/session_keys.dart';
import '../../../core/storage/storage_providers.dart';
import '../domain/auth_session.dart';

/// Auth over the contract's `Auth` tag.
///
/// Implements the client rules from `docs/api/API.md` §3: login binds a device id,
/// refresh rotates and is single-flight, any refresh failure wipes local tokens,
/// logout can revoke every device.
final class AuthApiRepository implements AuthRepository {
  AuthApiRepository(
    this._api,
    this._dio,
    this._store,
    this._gate, [
    this._uuid = const Uuid(),
  ]) {
    _gate.attach(refreshAccessToken);
  }

  final BerryDiscoApi _api;
  final Dio _dio;
  final SecretStore _store;
  final TokenGate _gate;
  final Uuid _uuid;

  final StreamController<void> _signedOut = StreamController<void>.broadcast();

  ServerOrigin? _origin;
  String? _refreshToken;
  Future<String?>? _refreshInFlight;

  @override
  Stream<void> get signedOut => _signedOut.stream;

  @override
  ServerOrigin? get origin => _origin;

  @override
  Future<void> probe(ServerOrigin origin) async {
    _useServer(origin);
    try {
      await _api.server.getHealth();
    } on DioException catch (error) {
      throw mapDioException(error);
    } on Object {
      // A reachable host that answers with something other than the contract's
      // health payload is not a BerryDisco server.
      throw const ServerFailure(statusCode: 0, code: null);
    }
    await _store.write(SessionKeys.serverOrigin, origin.origin);
  }

  @override
  Future<void> rememberServer(ServerOrigin origin) async {
    _useServer(origin);
    await _store.write(SessionKeys.serverOrigin, origin.origin);
  }

  @override
  Future<AuthSession> login({
    required ServerOrigin origin,
    required String email,
    required String password,
  }) async {
    _useServer(origin);
    final deviceId = await _deviceId();
    final AuthTokens tokens;
    try {
      tokens = await _api.auth.login(
        body: LoginRequest$Request(
          email: email,
          password: password,
          deviceId: deviceId,
          deviceName: ApiConfig.deviceName,
          platform: LoginRequestPlatform.android,
        ),
      );
    } on DioException catch (error) {
      throw mapDioException(error);
    }
    return _persist(tokens);
  }

  @override
  Future<AuthSession?> restore() async {
    final storedOrigin = await _store.read(SessionKeys.serverOrigin);
    final refreshToken = await _store.read(SessionKeys.refreshToken);
    if (storedOrigin == null) return null;
    final origin = ServerOrigin.tryParse(storedOrigin);
    if (origin == null) {
      await _store.delete(SessionKeys.serverOrigin);
      return null;
    }
    _useServer(origin);
    if (refreshToken == null) return null;
    _refreshToken = refreshToken;
    // Rotation, not reuse: the stored token is spent here and replaced. A
    // rejection means the session is gone (revoked, expired or reused).
    final token = await refreshAccessToken();
    if (token == null) {
      throw const ServerFailure(
        statusCode: 401,
        code: Error2ErrorCode.invalidGrant,
      );
    }
    final user = await _currentUser();
    return AuthSession(
      account: _account(user),
      accessExpiresAt: _accessExpiry(),
    );
  }

  @override
  Future<ServerDescription> serverDescription() async {
    try {
      final info = await _api.server.getServerInfo();
      return ServerDescription(
        name: info.name,
        version: info.version,
        apiVersion: info.apiVersion.value,
        capabilities: List<String>.unmodifiable(info.capabilities),
      );
    } on DioException catch (error) {
      throw mapDioException(error);
    }
  }

  @override
  Future<void> logout({bool allDevices = false}) async {
    final refreshToken =
        _refreshToken ?? await _store.read(SessionKeys.refreshToken);
    // Best effort: the token is deleted locally whichever way the call goes, so a
    // device that lost the network still stops being signed in here.
    try {
      await _api.auth.logout(
        body: LogoutRequest(refreshToken: refreshToken, allDevices: allDevices),
      );
    } on Object {
      // Ignored on purpose; see above.
    }
    await clearSession();
  }

  @override
  Future<void> forgetServer() async {
    await clearSession();
    _origin = null;
    _dio.options.baseUrl = '';
    await _store.delete(SessionKeys.serverOrigin);
  }

  /// Single-flight rotation. Concurrent 401s join this future (AC-05).
  Future<String?> refreshAccessToken() => _refreshInFlight ??= _rotate()
      .whenComplete(() => _refreshInFlight = null);

  Future<String?> _rotate() async {
    final refreshToken =
        _refreshToken ?? await _store.read(SessionKeys.refreshToken);
    if (refreshToken == null) {
      _gate.clear();
      return null;
    }
    try {
      final tokens = await _api.auth.refreshToken(
        body: RefreshRequest(refreshToken: refreshToken),
      );
      await _persist(tokens);
      return tokens.accessToken;
    } on Object {
      // Every refresh failure is final: the contract makes them indistinguishable
      // and a retry with a spent token revokes the whole family (§3.3, AC-06).
      await _revokeLocally();
      return null;
    }
  }

  Future<AuthSession> _persist(AuthTokens tokens) async {
    _refreshToken = tokens.refreshToken;
    await _store.write(SessionKeys.refreshToken, tokens.refreshToken);
    _gate.setAccessToken(tokens.accessToken);
    return AuthSession(
      account: _account(tokens.user),
      accessExpiresAt: _accessExpiry(tokens),
    );
  }

  /// Wipes tokens, keeps the origin, and tells the UI the session is gone.
  Future<void> _revokeLocally() async {
    _gate.clear();
    _refreshToken = null;
    await _store.delete(SessionKeys.refreshToken);
    if (!_signedOut.isClosed) _signedOut.add(null);
  }

  /// Sign-out chosen by the user: same local effect, no signed-out signal needed.
  Future<void> clearSession() async {
    _gate.clear();
    _refreshToken = null;
    await _store.delete(SessionKeys.refreshToken);
  }

  Future<User> _currentUser() async {
    try {
      return await _api.auth.getCurrentUser();
    } on DioException catch (error) {
      throw mapDioException(error);
    }
  }

  /// Shared with the telemetry buffer, so both use one id and one rule for
  /// creating it.
  Future<String> _deviceId() => DeviceIdentity(_store, _uuid).current();

  /// Closes the signed-out stream. Called by the provider on dispose.
  void dispose() => _signedOut.close();

  void _useServer(ServerOrigin origin) {
    _origin = origin;
    _dio.options.baseUrl = origin.apiBaseUrl;
  }

  Account _account(User user) =>
      Account(id: user.id, email: user.email, displayName: user.displayName);

  DateTime _accessExpiry([AuthTokens? tokens]) {
    final seconds = tokens?.expiresIn ?? 0;
    return DateTime.now().toUtc().add(Duration(seconds: seconds));
  }
}

/// The auth data layer. Overridden in tests with a fake [AuthRepository].
final authRepositoryProvider = Provider<AuthRepository>((ref) {
  final repository = AuthApiRepository(
    ref.watch(apiProvider),
    ref.watch(dioProvider),
    ref.watch(secretStoreProvider),
    ref.watch(tokenGateProvider),
  );
  ref.onDispose(repository.dispose);
  return repository;
});
