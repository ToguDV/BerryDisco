import 'package:material_ui/material_ui.dart';

import '../../../core/config/server_origin.dart';
import '../../../core/errors/api_failure.dart';

/// The single account that owns the server. There is no second user, no role
/// and no organisation (`docs/product/PRODUCT_SPEC.md` §2).
@immutable
final class Account {
  const Account({
    required this.id,
    required this.email,
    required this.displayName,
  });

  final String id;
  final String email;
  final String displayName;

  @override
  bool operator ==(Object other) =>
      other is Account &&
      other.id == id &&
      other.email == email &&
      other.displayName == displayName;

  @override
  int get hashCode => Object.hash(id, email, displayName);
}

/// What the UI is allowed to know about the session.
///
/// Deliberately holds no token: the access token lives in the HTTP layer and the
/// refresh token only in the platform keystore, so a widget cannot log one
/// (`docs/SECURITY.md`, AC-04).
@immutable
final class AuthSession {
  const AuthSession({required this.account, required this.accessExpiresAt});

  final Account account;

  /// When the in-memory access token stops working. Drives nothing visible; the
  /// HTTP layer refreshes on the next 401.
  final DateTime accessExpiresAt;

  @override
  bool operator ==(Object other) =>
      other is AuthSession &&
      other.account == account &&
      other.accessExpiresAt == accessExpiresAt;

  @override
  int get hashCode => Object.hash(account, accessExpiresAt);
}

/// `GET /server/info`, reduced to what a client decides with: identity, contract
/// version and the capability strings it gates on (AC-01, AC-03).
@immutable
final class ServerDescription {
  const ServerDescription({
    required this.name,
    required this.version,
    required this.apiVersion,
    required this.capabilities,
  });

  final String name;

  /// Server semantic version. Never gate behaviour on it.
  final String version;

  /// Contract version served under `/api/v1`.
  final String apiVersion;

  /// Stable capability strings. Unknown strings are kept but never required.
  final List<String> capabilities;

  /// Capability gate: feature-detect, never version-detect.
  bool supports(String capability) => capabilities.contains(capability);
}

/// Where the client is in the connect → login → library journey.
enum AuthPhase {
  /// Reading the keystore and rotating the refresh token at cold start.
  restoring,

  /// No usable session. Which screen depends on whether a server is known.
  signedOut,

  /// A valid access token is in memory.
  signedIn,
}

/// Immutable snapshot rendered by the router and the auth screens.
@immutable
final class AuthState {
  const AuthState({
    required this.phase,
    this.session,
    this.server,
    this.failure,
    this.busy = false,
  });

  const AuthState.restoring() : this(phase: AuthPhase.restoring);

  final AuthPhase phase;

  /// Non-null exactly when [phase] is [AuthPhase.signedIn].
  final AuthSession? session;

  /// The configured origin, kept across sign-out so the user does not retype it.
  final ServerOrigin? server;

  /// Last failure, for the inline error line on the connect or login screen.
  final ApiFailure? failure;

  /// A call is in flight; the primary action shows a busy state.
  final bool busy;

  bool get hasServer => server != null;

  AuthState copyWith({
    AuthPhase? phase,
    AuthSession? session,
    ServerOrigin? server,
    ApiFailure? failure,
    bool? busy,
    bool clearFailure = false,
    bool clearSession = false,
  }) => AuthState(
    phase: phase ?? this.phase,
    session: clearSession ? null : (session ?? this.session),
    server: server ?? this.server,
    failure: clearFailure ? null : (failure ?? this.failure),
    busy: busy ?? this.busy,
  );

  @override
  bool operator ==(Object other) =>
      other is AuthState &&
      other.phase == phase &&
      other.session == session &&
      other.server == server &&
      other.failure == failure &&
      other.busy == busy;

  @override
  int get hashCode => Object.hash(phase, session, server, failure, busy);
}

/// Contract for the auth data layer, so the state machine can be tested against
/// a fake without an HTTP server.
abstract interface class AuthRepository {
  /// Emits when the server invalidated the session, e.g. after a refresh 401.
  Stream<void> get signedOut;

  /// Origin currently in use, if any.
  ServerOrigin? get origin;

  /// Reachability check before credentials are asked for (AC-01, AC-02).
  Future<void> probe(ServerOrigin origin);

  /// Persists the origin and returns the server identity. Unauthenticated.
  Future<void> rememberServer(ServerOrigin origin);

  Future<AuthSession> login({
    required ServerOrigin origin,
    required String email,
    required String password,
  });

  /// Cold-start restore: rotate the stored refresh token into a new pair.
  /// Returns null when there is nothing stored or the token was rejected.
  Future<AuthSession?> restore();

  Future<ServerDescription> serverDescription();

  Future<void> logout({bool allDevices = false});

  /// Signs out locally and forgets the server origin, so the connect screen is
  /// shown again. Used when the user points the client at another instance.
  Future<void> forgetServer();
}
