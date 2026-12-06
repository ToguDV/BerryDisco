import 'package:material_ui/material_ui.dart';

/// Where one file is in the upload pipeline.
///
/// The names are the ones `design/DESIGN.md` §5.3/§5.4 put on a row and on the
/// foreground notification, minus `cancelled`, which removes the row. They are
/// persisted, so changing one is a migration, not a rename.
enum UploadStage {
  /// Accepted, not started. Survives a restart.
  queued,

  /// Computing `sha256` (`POST /uploads` takes it and dedupe happens before any
  /// byte is transferred).
  hashing,

  /// Session open, chunks in flight.
  uploading,

  /// `POST /uploads/{id}/complete` accepted, `GET /imports/{id}` is being polled.
  importing,

  /// Terminal: the track exists.
  done,

  /// Terminal: the bytes are already in the library (`alreadyExists` or
  /// `duplicate_track`). Kept in the queue so the row can offer a link to it.
  duplicate,

  /// Terminal for this attempt; `retry` puts it back to `queued`.
  failed;

  /// No further work is scheduled for this stage.
  bool get isTerminal =>
      this == UploadStage.done ||
      this == UploadStage.duplicate ||
      this == UploadStage.failed;

  /// Has an upload session or an import job on the server.
  bool get hasRemoteState =>
      this == UploadStage.uploading || this == UploadStage.importing;
}

/// Reads a persisted stage, tolerating a value written by a newer build.
///
/// An unknown stage is treated as `queued`: the work is re-attempted rather than
/// silently abandoned, and the resume path asks the server what it already has
/// anyway (ADR-0007: the server is authoritative).
UploadStage uploadStageFromStorage(String value) {
  for (final stage in UploadStage.values) {
    if (stage.name == value) return stage;
  }
  return UploadStage.queued;
}

/// One file in the persisted queue.
///
/// Every field is a fact the engine needs to resume without the UI: the server's
/// `uploadId`, the chunk size it dictated, the indexes it acknowledged, and the
/// idempotency key of the create. Nothing here is derived from the library.
@immutable
final class UploadTask {
  const UploadTask({
    required this.localId,
    required this.filePath,
    required this.filename,
    required this.sizeBytes,
    required this.openKey,
    required this.stage,
    required this.createdAt,
    required this.updatedAt,
    this.sha256,
    this.contentType,
    this.uploadId,
    this.chunkSizeBytes,
    this.chunkCount,
    this.receivedChunks = const <int>{},
    this.bytesAcknowledged = 0,
    this.importId,
    this.trackId,
    this.errorCode,
  });

  /// SQLite row id. Local only; never sent to the server.
  final int localId;

  /// Absolute path of the user's file. The client never moves or copies it
  /// (ADR-0005): it reads byte windows and leaves the file alone.
  final String filePath;

  /// Base name sent as `UploadInit.filename`.
  final String filename;

  final int sizeBytes;

  /// `Idempotency-Key` of `POST /uploads`, generated once at enqueue so a retried
  /// open returns the same session instead of a second one (`API.md` §4.4).
  final String openKey;

  final UploadStage stage;
  final DateTime createdAt;
  final DateTime updatedAt;

  /// Lowercase hex digest, computed before the first byte is sent.
  final String? sha256;

  /// Declared MIME type; the server verifies the container.
  final String? contentType;

  /// Server session id. Null until `POST /uploads` answered.
  final String? uploadId;

  /// Chunk size the server dictated (8 MiB in the reference configuration).
  final int? chunkSizeBytes;

  final int? chunkCount;

  /// Indexes the server acknowledged. The resume list; never assumed to be
  /// contiguous.
  final Set<int> receivedChunks;

  /// Bytes acknowledged by the server, not bytes written to a socket
  /// (`API.md` §14 item 7).
  final int bytesAcknowledged;

  final String? importId;
  final String? trackId;

  /// Wire value of the failure code, for logs and the technical disclosure.
  final String? errorCode;

  /// Acknowledged bytes over expected bytes, 0–1.
  double get progress {
    if (sizeBytes <= 0) return 1;
    final ratio = bytesAcknowledged / sizeBytes;
    return ratio.clamp(0.0, 1.0);
  }

  /// The indexes that still need a `PUT`, ascending.
  List<int> get missingChunks {
    final total = chunkCount ?? 0;
    return <int>[
      for (var index = 0; index < total; index++)
        if (!receivedChunks.contains(index)) index,
    ];
  }

  bool get isTerminal => stage.isTerminal;

  UploadTask copyWith({
    int? localId,
    UploadStage? stage,
    String? sha256,
    String? contentType,
    String? uploadId,
    int? chunkSizeBytes,
    int? chunkCount,
    Set<int>? receivedChunks,
    int? bytesAcknowledged,
    String? importId,
    String? trackId,
    String? errorCode,
    bool clearRemote = false,
    bool clearError = false,
    bool clearTrack = false,
    DateTime? updatedAt,
  }) => UploadTask(
    localId: localId ?? this.localId,
    filePath: filePath,
    filename: filename,
    sizeBytes: sizeBytes,
    openKey: openKey,
    stage: stage ?? this.stage,
    createdAt: createdAt,
    updatedAt: updatedAt ?? this.updatedAt,
    sha256: sha256 ?? this.sha256,
    contentType: contentType ?? this.contentType,
    uploadId: clearRemote ? null : (uploadId ?? this.uploadId),
    chunkSizeBytes: clearRemote
        ? null
        : (chunkSizeBytes ?? this.chunkSizeBytes),
    chunkCount: clearRemote ? null : (chunkCount ?? this.chunkCount),
    receivedChunks: clearRemote
        ? const <int>{}
        : (receivedChunks ?? this.receivedChunks),
    bytesAcknowledged: clearRemote
        ? 0
        : (bytesAcknowledged ?? this.bytesAcknowledged),
    importId: clearRemote ? null : (importId ?? this.importId),
    trackId: clearTrack ? null : (trackId ?? this.trackId),
    errorCode: clearError ? null : (errorCode ?? this.errorCode),
  );

  @override
  bool operator ==(Object other) =>
      other is UploadTask &&
      other.localId == localId &&
      other.stage == stage &&
      other.bytesAcknowledged == bytesAcknowledged &&
      other.receivedChunks.length == receivedChunks.length &&
      other.importId == importId &&
      other.trackId == trackId &&
      other.errorCode == errorCode;

  @override
  int get hashCode => Object.hash(
    localId,
    stage,
    bytesAcknowledged,
    receivedChunks.length,
    importId,
    trackId,
    errorCode,
  );
}

/// Declared content type from the file extension.
///
/// A hint only: `UploadInit.contentType` is documented as one, and the server
/// verifies the container. An unknown extension returns null rather than a guess.
String? contentTypeForFilename(String filename) {
  final dot = filename.lastIndexOf('.');
  if (dot < 0 || dot == filename.length - 1) return null;
  return switch (filename.substring(dot + 1).toLowerCase()) {
    'flac' => 'audio/flac',
    'mp3' => 'audio/mpeg',
    'm4a' || 'mp4' => 'audio/mp4',
    'aac' => 'audio/aac',
    'ogg' || 'oga' => 'audio/ogg',
    'opus' => 'audio/opus',
    'wav' => 'audio/wav',
    'aiff' || 'aif' => 'audio/aiff',
    _ => null,
  };
}
