/// Holds the access token and owns the single-flight refresh rule.
///
/// This is the seam between the transport (core) and the auth feature: the
/// interceptor needs a token synchronously, and the refresh call needs the
/// generated client, which needs the interceptor. The auth repository attaches
/// [rotate] once it is constructed, so core never imports a feature.
///
/// The access token stays in memory only (AC-04). Nothing here logs.
final class TokenGate {
  String? _accessToken;
  Future<String?> Function()? _rotate;

  /// Bearer value to attach, or null when signed out.
  String? get accessToken => _accessToken;

  /// True once a refresh callback exists, i.e. the session layer is wired.
  bool get canRefresh => _rotate != null;

  /// Registers the rotation implementation. Called once by the auth repository.
  void attach(Future<String?> Function() rotate) => _rotate = rotate;

  /// Stores a freshly issued access token.
  void setAccessToken(String token) => _accessToken = token;

  /// Forgets the access token. Used on sign-out, on refresh failure and when the
  /// server says the session is gone.
  void clear() => _accessToken = null;

  /// Rotates the refresh token, joining an in-flight rotation when there is one
  /// (AC-05: ten concurrent 401s produce one refresh call).
  Future<String?> rotate() {
    final rotate = _rotate;
    if (rotate == null) return Future<String?>.value();
    return rotate();
  }
}
