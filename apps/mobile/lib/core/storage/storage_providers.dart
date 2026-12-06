import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'secret_store.dart';

/// Replaced at bootstrap with [SecureKeystoreStore]; overridden in tests with
/// [InMemorySecretStore]. There is no default on purpose: a widget must never be
/// able to read a token, and a missing override must fail loudly.
final secretStoreProvider = Provider<SecretStore>(
  (ref) => throw UnimplementedError(
    'secretStoreProvider must be overridden at bootstrap',
  ),
);
