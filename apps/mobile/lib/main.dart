import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'app.dart';
import 'core/storage/secret_store.dart';
import 'core/storage/storage_providers.dart';

/// Entry point.
///
/// The only override here is the keystore: everything else is built lazily by the
/// container, and `retry` is disabled because Riverpod's default backoff would
/// repeat a request that already came back `invalid_credentials`, which is what
/// AC-05 explicitly forbids.
void main() {
  runApp(
    ProviderScope(
      overrides: [secretStoreProvider.overrideWithValue(SecureKeystoreStore())],
      retry: (retryCount, error) => null,
      child: const BerryDiscoApp(),
    ),
  );
}
