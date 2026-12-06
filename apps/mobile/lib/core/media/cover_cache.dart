import 'dart:io';
import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import 'cover_reference.dart';

/// Cover bytes as they were cached.
@immutable
final class CachedCover {
  const CachedCover({required this.bytes, required this.storedAt});

  final Uint8List bytes;
  final DateTime storedAt;
}

/// The on-disk cover cache.
///
/// A cache, not a source of truth: every entry is keyed by a server id and is
/// dropped when the server says the artwork is gone (`ADR-0007`). Offline, a
/// stale entry is better than a monogram, so the repository serves it and the
/// placeholder is only for "never fetched" and "no cover".
abstract interface class CoverCache {
  Future<CachedCover?> read(CoverReference reference);

  Future<void> write(
    CoverReference reference,
    Uint8List bytes, {
    required DateTime now,
  });

  Future<void> remove(CoverReference reference);

  Future<void> clear();
}

/// One image per reference under a directory of the app's own.
final class FileCoverCache implements CoverCache {
  FileCoverCache({required this.directory});

  /// Resolved lazily so a provider can be synchronous.
  final Future<Directory> Function() directory;

  Future<Directory> _dir() async {
    final dir = await directory();
    if (!await dir.exists()) await dir.create(recursive: true);
    return dir;
  }

  File _file(Directory dir, CoverReference reference) =>
      File('${dir.path}/${reference.kind.name}_${reference.id}.img');

  @override
  Future<CachedCover?> read(CoverReference reference) async {
    try {
      final file = _file(await _dir(), reference);
      if (!await file.exists()) return null;
      final bytes = await file.readAsBytes();
      if (bytes.isEmpty) return null;
      final stat = await file.stat();
      return CachedCover(bytes: bytes, storedAt: stat.modified.toUtc());
    } on FileSystemException {
      return null;
    }
  }

  @override
  Future<void> write(
    CoverReference reference,
    Uint8List bytes, {
    required DateTime now,
  }) async {
    try {
      final file = _file(await _dir(), reference);
      // Write beside the target and rename: a half-written image is a broken
      // image, and the cache must never hand out one of those.
      final temporary = File('${file.path}.tmp');
      await temporary.writeAsBytes(bytes, flush: true);
      await temporary.rename(file.path);
    } on FileSystemException {
      // A cache that cannot be written is still a working app.
    }
  }

  @override
  Future<void> remove(CoverReference reference) async {
    try {
      final file = _file(await _dir(), reference);
      if (await file.exists()) await file.delete();
    } on FileSystemException {
      // Already gone.
    }
  }

  @override
  Future<void> clear() async {
    try {
      final dir = await _dir();
      await for (final entity in dir.list()) {
        if (entity is File) await entity.delete();
      }
    } on FileSystemException {
      // Nothing to clear.
    }
  }
}
