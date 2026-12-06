import 'dart:io';
import 'dart:isolate';

import 'package:crypto/crypto.dart' as crypto;

import '../domain/upload_file_source.dart';

/// Reads the user's file from disk.
///
/// Two things matter for a 500 MB file on a phone: the digest is computed off the
/// UI isolate, and a chunk read opens the file at an offset instead of buffering
/// the whole thing. Nothing is copied, moved or renamed (ADR-0005).
final class IoUploadFileSource implements UploadFileSource {
  const IoUploadFileSource();

  @override
  Future<int?> length(String path) async {
    final file = File(path);
    if (!await file.exists()) return null;
    return file.length();
  }

  @override
  Future<List<int>> read(
    String path, {
    required int offset,
    required int length,
  }) async {
    final file = File(path);
    if (!await file.exists()) {
      throw const UploadSourceFailure(
        'The file is gone.',
        code: 'file_unreadable',
      );
    }
    final handle = await file.open();
    try {
      await handle.setPosition(offset);
      final bytes = await handle.read(length);
      if (bytes.length != length) {
        // The file was truncated while it was being uploaded. Sending a short
        // chunk would store a corrupt window under a correct index.
        throw const UploadSourceFailure(
          'The file shrank.',
          code: 'file_changed',
        );
      }
      return bytes;
    } finally {
      await handle.close();
    }
  }

  @override
  Future<String> sha256(String path) async {
    if (!await File(path).exists()) {
      throw const UploadSourceFailure(
        'The file is gone.',
        code: 'file_unreadable',
      );
    }
    // Off the UI isolate: hashing 500 MB is seconds of CPU, and the queue must not
    // freeze a scroll while it runs.
    return Isolate.run(() async {
      final digest = await crypto.sha256.bind(File(path).openRead()).first;
      return digest.toString();
    });
  }
}
