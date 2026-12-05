import 'package:uuid/uuid.dart';

import 'secret_store.dart';
import 'session_keys.dart';

/// The single per-install device identity.
///
/// Generated once, kept in the keystore and reused by every caller that the
/// contract keys on it: `LoginRequest.deviceId` and the
/// `(deviceId, eventId)` dedupe pair of `POST /playback/events`
/// (`docs/api/API.md` §10). One implementation of "read it, or create it once"
/// is the difference between one identity and one per feature.
final class DeviceIdentity {
  DeviceIdentity(this._store, [this._uuid = const Uuid()]);

  final SecretStore _store;
  final Uuid _uuid;

  /// The stored id, creating and persisting it on first use.
  Future<String> current() async {
    final stored = await _store.read(SessionKeys.deviceId);
    if (stored != null && stored.isNotEmpty) return stored;
    // UUIDv7 matches the server's id convention; the value itself is opaque.
    final created = _uuid.v7();
    await _store.write(SessionKeys.deviceId, created);
    return created;
  }
}
