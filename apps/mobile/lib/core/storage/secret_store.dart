import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Small key/value store for values that must survive a restart.
///
/// Only the Android Keystore-backed implementation ships; the in-memory one
/// exists so tests never touch a platform channel. Secrets (refresh token) and
/// non-secrets (server origin, device id) both live here because the contract
/// forbids plain storage for the token and one store is one place to audit
/// (`docs/SECURITY.md`, AC-04).
abstract interface class SecretStore {
  Future<String?> read(String key);

  Future<void> write(String key, String value);

  Future<void> delete(String key);
}

/// `flutter_secure_storage`: AES-GCM values with a Keystore-wrapped key (API 23+).
/// No token ever reaches `shared_preferences` or a file.
final class SecureKeystoreStore implements SecretStore {
  SecureKeystoreStore([FlutterSecureStorage? storage])
    : _storage = storage ?? const FlutterSecureStorage();

  final FlutterSecureStorage _storage;

  @override
  Future<String?> read(String key) => _storage.read(key: key);

  @override
  Future<void> write(String key, String value) =>
      _storage.write(key: key, value: value);

  @override
  Future<void> delete(String key) => _storage.delete(key: key);
}

/// Test double. Nothing is persisted and nothing is encrypted; it must never be
/// used outside a test.
final class InMemorySecretStore implements SecretStore {
  InMemorySecretStore([Map<String, String>? seed]) : values = {...?seed};

  /// Current contents, for assertions.
  final Map<String, String> values;

  @override
  Future<String?> read(String key) async => values[key];

  @override
  Future<void> write(String key, String value) async => values[key] = value;

  @override
  Future<void> delete(String key) async => values.remove(key);
}
