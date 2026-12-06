/// The upload half of the contract, as the engine needs it.
///
/// A port, not a client: the engine is pure logic over these six calls, so the
/// resume and retry rules are tested without a socket
/// (`docs/qa/TESTING.md` §8).
abstract interface class UploadGateway {
  /// `limits.maxUploadBytes` from `GET /server/info`, or null when the server did
  /// not answer. Null disables the local pre-check instead of blocking uploads.
  Future<int?> maxUploadBytes();

  /// `POST /uploads`. [idempotencyKey] is the row's persisted open key, so a
  /// retried open returns the same session rather than a second one.
  Future<UploadSession> open({
    required String filename,
    required int sizeBytes,
    required String idempotencyKey,
    String? sha256,
    String? contentType,
  });

  /// `GET /uploads/{id}`: the authoritative resume list.
  Future<UploadSession> inspect(String uploadId);

  /// `PUT /uploads/{id}/chunks/{index}` with raw bytes and `Content-Range`.
  Future<void> putChunk({
    required String uploadId,
    required int index,
    required String contentRange,
    required List<int> bytes,
  });

  /// `POST /uploads/{id}/complete`.
  Future<ImportState> complete(
    String uploadId, {
    required String idempotencyKey,
    String? sha256,
  });

  /// `GET /imports/{id}`.
  Future<ImportState> importState(String importId);

  /// `DELETE /uploads/{id}`, best effort.
  Future<void> cancel(String uploadId);
}

/// A gateway that can drop the request in flight.
///
/// Separate from [UploadGateway] on purpose: it is a capability, not part of the
/// contract the engine needs, so an existing fake keeps compiling and the engine
/// only uses it when it is there. `UploadApiGateway` implements it with a Dio
/// `CancelToken`, which is what makes "stop all" stop *now* instead of after the
/// current chunk.
abstract interface class AbortableUploadGateway {
  /// Cancels the request in flight, if any. Idempotent; the next transfer starts
  /// with a fresh token.
  void abortInFlight();
}

/// A server upload session, reduced to what resuming needs
/// (`components.schemas.UploadSession`).
final class UploadSession {
  const UploadSession({
    required this.uploadId,
    required this.chunkSizeBytes,
    required this.chunkCount,
    required this.receivedChunks,
    required this.alreadyExists,
    this.existingTrackId,
  });

  final String uploadId;
  final int chunkSizeBytes;
  final int chunkCount;
  final Set<int> receivedChunks;

  /// The digest is already indexed: skip the transfer (`API.md` §7.2).
  final bool alreadyExists;

  final String? existingTrackId;
}

/// An `ImportJob`, reduced to the four facts the queue stores.
final class ImportState {
  const ImportState({
    required this.importId,
    required this.status,
    required this.progress,
    this.trackId,
    this.errorCode,
  });

  final String importId;

  /// `queued`, `running`, `succeeded`, `failed` or `partial`; unknown values from
  /// a newer server arrive as `unknown` and are polled like `running`.
  final String status;

  /// 0–100, as the contract sends it.
  final int progress;

  final String? trackId;

  /// `ImportError.code` of a `failed` job, as the wire value.
  final String? errorCode;

  bool get isTerminal =>
      status == 'succeeded' || status == 'failed' || status == 'partial';

  bool get isFailure => status == 'failed';
}
