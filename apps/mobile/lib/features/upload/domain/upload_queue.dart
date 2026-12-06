import 'upload_task.dart';

/// A new file handed to the queue.
final class NewUpload {
  const NewUpload({
    required this.filePath,
    required this.filename,
    required this.sizeBytes,
    this.contentType,
  });

  final String filePath;
  final String filename;
  final int sizeBytes;

  /// Declared MIME type. The engine fills it from the extension, so the rule
  /// lives in one place instead of in every queue implementation.
  final String? contentType;
}

/// The persisted queue.
///
/// SQLite, not memory: the M2 exit criterion is that a 500 MB upload survives a
/// process kill, and an in-memory list cannot (ADR-0007, `ROADMAP.md` M2). Every
/// write here is one statement, because a half-written row is a corrupt resume.
///
/// The persisted chunk list is a *hint*: on resume the engine asks
/// `GET /uploads/{id}` and replaces it with `receivedChunks`, which is the
/// server's authoritative answer.
abstract interface class UploadQueueStore {
  /// Enqueues a file, or returns the existing non-terminal row for the same path
  /// so a double tap cannot upload a file twice.
  Future<UploadTask> enqueue(
    NewUpload upload, {
    required String openKey,
    required DateTime now,
  });

  /// Every row, oldest first, terminal ones included (the future upload screen
  /// shows the batch's history).
  Future<List<UploadTask>> all();

  /// Rows the engine still has work for.
  Future<List<UploadTask>> pending();

  /// Persists a row's state: stage, remote ids, error code.
  Future<UploadTask> save(UploadTask task, {required DateTime now});

  /// Persists an acknowledged chunk together with the derived byte count.
  ///
  /// One UPDATE per acknowledged chunk: the atomicity that matters is that the
  /// index and the byte count move together, so a kill cannot leave a row that
  /// claims a chunk it never stored.
  Future<UploadTask> saveChunk({
    required UploadTask task,
    required int index,
    required int chunkLength,
    required Set<int> receivedChunks,
    required DateTime now,
  });

  /// Puts a failed row back to `queued` and forgets its remote state.
  Future<UploadTask> reset(UploadTask task, {required DateTime now});

  /// Removes a row (the user cancelled the upload).
  Future<void> remove(int localId);
}
