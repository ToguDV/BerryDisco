import 'package:material_ui/material_ui.dart';

/// The origin of a BerryDisco server, as entered on the connect screen.
///
/// Only scheme, host and port are kept: a user who pastes
/// `https://music.example.tld/api/v1/settings` gets the origin, because the API
/// prefix is the client's business, not the user's (`docs/api/API.md`).
@immutable
final class ServerOrigin {
  const ServerOrigin(this.uri);

  /// Parses user input, returning null when it cannot be a server origin.
  static ServerOrigin? tryParse(String input) {
    final trimmed = input.trim();
    if (trimmed.isEmpty) return null;
    final parsed = Uri.tryParse(trimmed);
    if (parsed == null) return null;
    if (parsed.scheme != 'http' && parsed.scheme != 'https') return null;
    if (parsed.host.isEmpty) return null;
    return ServerOrigin(
      Uri(
        scheme: parsed.scheme,
        host: parsed.host,
        port: parsed.hasPort ? parsed.port : null,
      ),
    );
  }

  /// Scheme, host and optional port. Never carries a path or query.
  final Uri uri;

  /// Origin without a trailing slash, for display and for storage.
  String get origin => uri.origin;

  /// Absolute base URL of the v1 API, as declared by `servers` in the contract.
  String get apiBaseUrl => '${uri.origin}/api/v1';

  @override
  bool operator ==(Object other) =>
      other is ServerOrigin && other.origin == origin;

  @override
  int get hashCode => origin.hashCode;

  @override
  String toString() => origin;
}
