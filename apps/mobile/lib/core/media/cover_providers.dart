import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import '../http/api_providers.dart';
import 'cover_cache.dart';
import 'cover_gateway.dart';
import 'cover_reference.dart';
import 'cover_repository.dart';

/// Where cover images live. Overridden in tests with a temporary directory.
final coverCacheDirectoryProvider = Provider<Future<Directory>>((ref) async {
  final support = await getApplicationSupportDirectory();
  return Directory(p.join(support.path, 'covers'));
});

final coverCacheProvider = Provider<CoverCache>(
  (ref) =>
      FileCoverCache(directory: () => ref.watch(coverCacheDirectoryProvider)),
);

final coverGatewayProvider = Provider<CoverGateway>(
  (ref) => ApiCoverGateway(ref.watch(apiProvider)),
);

final coverRepositoryProvider = Provider<CoverRepository>(
  (ref) => CoverRepository(
    gateway: ref.watch(coverGatewayProvider),
    cache: ref.watch(coverCacheProvider),
    now: () => DateTime.now().toUtc(),
  ),
);

/// Cover bytes for one row, cell or header. Null means "render the monogram".
///
/// `autoDispose` because a scrolled-away cell should not hold an image; the disk
/// cache is what makes coming back cheap.
final coverProvider = FutureProvider.autoDispose
    .family<Uint8List?, CoverReference>(
      (ref, reference) => ref.watch(coverRepositoryProvider).cover(reference),
    );
