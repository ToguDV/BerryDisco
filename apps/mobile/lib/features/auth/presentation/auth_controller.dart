import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../api/server/models/error2_error_code.dart';
import '../../../core/config/server_origin.dart';
import '../../../core/errors/api_failure.dart';
import '../../auth/data/auth_api_repository.dart';
import '../domain/auth_session.dart';

/// Copy for input the client rejects before any request is made.
abstract final class AuthCopy {
  static const String invalidServer = 'That address is not a server URL.';
  static const String missingCredentials = 'Email and password are required.';
}

/// Drives connect → login → library and the reverse.
///
/// The whole state machine is here, so a widget never decides what a failure
/// means: it renders [AuthState] and calls one method.
final class AuthController extends Notifier<AuthState> {
  StreamSubscription<void>? _signedOut;
  Completer<void>? _restored;

  @override
  AuthState build() {
    final repository = ref.watch(authRepositoryProvider);
    _restored = Completer<void>();
    _signedOut = repository.signedOut.listen((_) => _onServerEndedSession());
    ref.onDispose(() {
      unawaited(_signedOut?.cancel() ?? Future<void>.value());
    });
    unawaited(_restore(repository));
    return const AuthState.restoring();
  }

  /// Completes when the cold-start restore finishes. Tests await this instead of
  /// sleeping.
  Future<void> get restored => _restored?.future ?? Future<void>.value();

  Future<void> _restore(AuthRepository repository) async {
    try {
      final session = await repository.restore();
      if (!ref.mounted) return;
      state = session == null
          ? AuthState(phase: AuthPhase.signedOut, server: repository.origin)
          : AuthState(
              phase: AuthPhase.signedIn,
              session: session,
              server: repository.origin,
            );
    } on ApiFailure catch (failure) {
      if (!ref.mounted) return;
      // AC-06: a rejected refresh lands on the login screen with the reason,
      // never on a half-authenticated library.
      state = AuthState(
        phase: AuthPhase.signedOut,
        server: repository.origin,
        failure: failure,
      );
    } finally {
      if (!(_restored?.isCompleted ?? true)) _restored?.complete();
    }
  }

  /// Verifies a server address and remembers it. Stores nothing when the check
  /// fails (AC-02).
  Future<void> connect(String address) async {
    final repository = ref.read(authRepositoryProvider);
    final origin = ServerOrigin.tryParse(address);
    if (origin == null) {
      state = state.copyWith(
        failure: const InputFailure(AuthCopy.invalidServer),
        busy: false,
      );
      return;
    }
    state = state.copyWith(busy: true, clearFailure: true);
    try {
      await repository.probe(origin);
      if (!ref.mounted) return;
      state = AuthState(
        phase: AuthPhase.signedOut,
        server: origin,
        busy: false,
      );
    } on ApiFailure catch (failure) {
      if (!ref.mounted) return;
      state = state.copyWith(busy: false, failure: failure);
    }
  }

  /// Logs in against the remembered server.
  Future<void> signIn({required String email, required String password}) async {
    final repository = ref.read(authRepositoryProvider);
    final origin = state.server;
    if (origin == null) {
      state = state.copyWith(
        failure: const InputFailure(AuthCopy.invalidServer),
      );
      return;
    }
    if (email.trim().isEmpty || password.isEmpty) {
      state = state.copyWith(
        failure: const InputFailure(AuthCopy.missingCredentials),
        busy: false,
      );
      return;
    }
    state = state.copyWith(busy: true, clearFailure: true);
    try {
      final session = await repository.login(
        origin: origin,
        email: email.trim(),
        password: password,
      );
      if (!ref.mounted) return;
      state = AuthState(
        phase: AuthPhase.signedIn,
        session: session,
        server: origin,
        busy: false,
      );
    } on ApiFailure catch (failure) {
      if (!ref.mounted) return;
      state = state.copyWith(busy: false, failure: failure);
    }
  }

  /// Signs out. `allDevices: true` revokes every refresh token of the account
  /// (`POST /auth/logout`), which is how a lost phone is signed out elsewhere.
  Future<void> signOut({bool allDevices = false}) async {
    final repository = ref.read(authRepositoryProvider);
    state = state.copyWith(busy: true, clearFailure: true);
    await repository.logout(allDevices: allDevices);
    if (!ref.mounted) return;
    state = AuthState(
      phase: AuthPhase.signedOut,
      server: repository.origin ?? state.server,
    );
  }

  /// Points the client at another server: local sign-out plus a forgotten origin.
  Future<void> changeServer() async {
    final repository = ref.read(authRepositoryProvider);
    state = state.copyWith(busy: true, clearFailure: true);
    await repository.forgetServer();
    if (!ref.mounted) return;
    state = const AuthState(phase: AuthPhase.signedOut);
  }

  /// The server invalidated the session (refresh 401); the repository already
  /// wiped the tokens.
  void _onServerEndedSession() {
    if (!ref.mounted || state.phase != AuthPhase.signedIn) return;
    state = AuthState(
      phase: AuthPhase.signedOut,
      server: state.server,
      failure: const ServerFailure(
        statusCode: 401,
        code: Error2ErrorCode.invalidGrant,
      ),
    );
  }
}

final authControllerProvider = NotifierProvider<AuthController, AuthState>(
  AuthController.new,
);
