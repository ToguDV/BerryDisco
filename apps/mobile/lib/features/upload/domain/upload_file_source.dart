/// Byte-level access to the user's file.
///
/// The engine never copies or renames the file (ADR-0005): it reads the window
/// for one chunk, and computes the digest once.
abstract interface class UploadFileSource {
  /// Current size on disk, or null when the file vanished.
  Future<int?> length(String path);

  /// Reads [length] bytes starting at [offset]. A short read means the file
  /// changed underneath the upload, which is a failure, not a retry.
  Future<List<int>> read(
    String path, {
    required int offset,
    required int length,
  });

  /// Lowercase hex SHA-256 of the whole file.
  Future<String> sha256(String path);
}

/// Raised when the file on disk no longer matches the row.
///
/// Kept out of the `ApiFailure` hierarchy on purpose: it is not a server answer,
/// and the row's copy needs a different sentence from "the server failed".
final class UploadSourceFailure implements Exception {
  const UploadSourceFailure(this.message, {this.code = 'file_unreadable'});

  final String message;

  /// Wire-shaped code persisted on the row, so a later screen can render one
  /// string per failure without re-reading the exception.
  final String code;

  @override
  String toString() => 'UploadSourceFailure($code): $message';
}
