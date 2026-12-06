import 'dart:async';
import 'dart:typed_data';

import 'package:berrydisco/api/server/models/error2_error_code.dart';
import 'package:berrydisco/core/errors/api_failure.dart';
import 'package:berrydisco/features/upload/domain/upload_file_source.dart';
import 'package:berrydisco/features/upload/domain/upload_gateway.dart';
import 'package:berrydisco/features/upload/domain/upload_keep_alive.dart';
import 'package:berrydisco/features/upload/domain/upload_queue.dart';
import 'package:berrydisco/features/upload/domain/upload_task.dart';

/// A clock a test moves by hand.
final class FakeClock {
  FakeClock([DateTime? start]) : _now = start ?? DateTime.utc(2026, 12, 5, 10);

  DateTime _now;

  DateTime call() => _now;

  void advance(Duration duration) => _now = _now.add(duration);
}

/// A file whose bytes the test dictates, with no disk access.
final class FakeFileSource implements UploadFileSource {
  FakeFileSource({int sizeBytes = 20, this.chunkHashes = true})
    : bytes = _pattern(sizeBytes);

  final List<int> bytes;

  /// When false, [sha256] throws: the "hashing failed" path.
  final bool chunkHashes;

  int reads = 0;
  int hashes = 0;

  static List<int> _pattern(int size) =>
      List<int>.generate(size, (index) => index % 251);

  @override
  Future<int?> length(String path) async => bytes.length;

  @override
  Future<List<int>> read(
    String path, {
    required int offset,
    required int length,
  }) async {
    reads++;
    if (offset + length > bytes.length) {
      throw const UploadSourceFailure('short read', code: 'file_changed');
    }
    return bytes.sublist(offset, offset + length);
  }

  @override
  Future<String> sha256(String path) async {
    hashes++;
    if (!chunkHashes) {
      throw const UploadSourceFailure('unreadable', code: 'file_unreadable');
    }
    return 'a' * 64;
  }
}

/// One recorded gateway call.
final class GatewayCall {
  const GatewayCall(this.name, [this.arguments = const {}]);

  final String name;
  final Map<String, Object?> arguments;

  @override
  String toString() => '$name$arguments';
}

/// The upload half of the contract, scripted by the test.
///
/// Every call is recorded so a resume test can assert *which indexes* were sent,
/// which is the whole point of the exercise: "resumed" means index 0 was not sent
/// again.
final class FakeUploadGateway implements UploadGateway {
  FakeUploadGateway({
    this.chunkSizeBytes = 8,
    this.chunkCount = 3,
    this.maxBytes = 1 << 30,
    this.serverChunks = const <int>{},
    this.alreadyExists = false,
    this.existingTrackId,
    this.importStatuses = const ['queued', 'running', 'succeeded'],
  });

  int chunkSizeBytes;
  int chunkCount;
  int? maxBytes;
  bool alreadyExists;
  String? existingTrackId;

  /// What `GET /uploads/{id}` reports. The engine must trust this over its row.
  Set<int> serverChunks;

  /// Successive `GET /imports/{id}` answers; the last one repeats.
  List<String> importStatuses;

  final List<GatewayCall> calls = <GatewayCall>[];

  /// Indexes the server acknowledged, in the order it received them.
  final List<int> sentChunks = <int>[];

  /// Thrown by a call whose name is in here, before it does anything.
  final Map<String, ApiFailure> failures = <String, ApiFailure>{};

  /// Failures that clear themselves once thrown, for "the first attempt failed,
  /// the retry worked".
  final Set<String> singleShot = <String>{};

  /// Runs after the named call succeeded: how a test kills the process in the
  /// middle of a transfer.
  final Map<String, void Function()> after = <String, void Function()>{};

  String? uploadId;
  int imports = 0;

  List<GatewayCall> callsNamed(String name) =>
      calls.where((call) => call.name == name).toList(growable: false);

  @override
  Future<int?> maxUploadBytes() async {
    calls.add(const GatewayCall('maxUploadBytes'));
    return maxBytes;
  }

  @override
  Future<UploadSession> open({
    required String filename,
    required int sizeBytes,
    required String idempotencyKey,
    String? sha256,
    String? contentType,
  }) async {
    calls.add(
      GatewayCall('open', {
        'filename': filename,
        'sizeBytes': sizeBytes,
        'idempotencyKey': idempotencyKey,
        'sha256': sha256,
        'contentType': contentType,
      }),
    );
    _maybeFail('open');
    uploadId = alreadyExists ? 'dup-session' : 'session-1';
    final session = UploadSession(
      uploadId: uploadId!,
      chunkSizeBytes: chunkSizeBytes,
      chunkCount: chunkCount,
      receivedChunks: alreadyExists ? const <int>{} : serverChunks,
      alreadyExists: alreadyExists,
      existingTrackId: existingTrackId,
    );
    after['open']?.call();
    return session;
  }

  @override
  Future<UploadSession> inspect(String uploadId) async {
    calls.add(GatewayCall('inspect', {'uploadId': uploadId}));
    _maybeFail('inspect');
    final session = UploadSession(
      uploadId: uploadId,
      chunkSizeBytes: chunkSizeBytes,
      chunkCount: chunkCount,
      receivedChunks: serverChunks,
      alreadyExists: alreadyExists,
      existingTrackId: existingTrackId,
    );
    after['inspect']?.call();
    return session;
  }

  @override
  Future<void> putChunk({
    required String uploadId,
    required int index,
    required String contentRange,
    required List<int> bytes,
  }) async {
    calls.add(
      GatewayCall('putChunk', {
        'index': index,
        'contentRange': contentRange,
        'length': bytes.length,
      }),
    );
    _maybeFail('putChunk');
    _maybeFail('putChunk:$index');
    sentChunks.add(index);
    serverChunks = {...serverChunks, index};
    after['putChunk']?.call();
    after['putChunk:$index']?.call();
  }

  @override
  Future<ImportState> complete(
    String uploadId, {
    required String idempotencyKey,
    String? sha256,
  }) async {
    calls.add(
      GatewayCall('complete', {
        'uploadId': uploadId,
        'idempotencyKey': idempotencyKey,
      }),
    );
    _maybeFail('complete');
    imports++;
    after['complete']?.call();
    return ImportState(
      importId: 'import-$imports',
      status: importStatuses.first,
      progress: 0,
    );
  }

  @override
  Future<ImportState> importState(String importId) async {
    calls.add(GatewayCall('importState', {'importId': importId}));
    _maybeFail('importState');
    final poll = callsNamed('importState').length - 1;
    final status = importStatuses[poll.clamp(0, importStatuses.length - 1)];
    after['importState']?.call();
    return ImportState(
      importId: importId,
      status: status,
      progress: 100,
      trackId: status == 'succeeded' || status == 'partial' ? 'track-1' : null,
      errorCode: status == 'failed' ? 'unsupported_codec' : null,
    );
  }

  @override
  Future<void> cancel(String uploadId) async {
    calls.add(GatewayCall('cancel', {'uploadId': uploadId}));
  }

  void _maybeFail(String name) {
    final failure = failures[name];
    if (failure == null) return;
    if (singleShot.contains(name)) failures.remove(name);
    throw failure;
  }
}

/// Records what the keep-alive was told, so a test can assert the notification
/// text and that the service was stopped when the queue drained.
final class RecordingKeepAlive implements UploadKeepAlive {
  final List<String> begun = <String>[];
  final List<String> updates = <String>[];
  int ended = 0;

  @override
  Future<void> begin(String text) async => begun.add(text);

  @override
  Future<void> update(String text) async => updates.add(text);

  @override
  Future<void> end() async => ended++;
}

/// The queue in memory, for the state-machine tests only; the resume test uses
/// the real SQLite implementation.
final class InMemoryUploadQueue implements UploadQueueStore {
  final Map<int, UploadTask> rows = <int, UploadTask>{};
  int _nextId = 1;

  @override
  Future<UploadTask> enqueue(
    NewUpload upload, {
    required String openKey,
    required DateTime now,
  }) async {
    for (final row in rows.values) {
      if (row.filePath == upload.filePath && !row.isTerminal) return row;
    }
    final task = UploadTask(
      localId: _nextId++,
      filePath: upload.filePath,
      filename: upload.filename,
      sizeBytes: upload.sizeBytes,
      openKey: openKey,
      contentType: upload.contentType,
      stage: UploadStage.queued,
      createdAt: now,
      updatedAt: now,
    );
    rows[task.localId] = task;
    return task;
  }

  @override
  Future<List<UploadTask>> all() async =>
      rows.values.toList(growable: false)
        ..sort((a, b) => a.localId.compareTo(b.localId));

  @override
  Future<List<UploadTask>> pending() async =>
      (await all()).where((task) => !task.isTerminal).toList(growable: false);

  @override
  Future<UploadTask> save(UploadTask task, {required DateTime now}) async {
    final updated = task.copyWith(updatedAt: now);
    rows[task.localId] = updated;
    return updated;
  }

  @override
  Future<UploadTask> saveChunk({
    required UploadTask task,
    required int index,
    required int chunkLength,
    required Set<int> receivedChunks,
    required DateTime now,
  }) async {
    final updated = task.copyWith(
      receivedChunks: receivedChunks,
      bytesAcknowledged: task.bytesAcknowledged + chunkLength,
      stage: UploadStage.uploading,
      updatedAt: now,
    );
    rows[task.localId] = updated;
    return updated;
  }

  @override
  Future<UploadTask> reset(UploadTask task, {required DateTime now}) async {
    final updated = task.copyWith(
      stage: UploadStage.queued,
      clearRemote: true,
      clearError: true,
      clearTrack: true,
      updatedAt: now,
    );
    rows[task.localId] = updated;
    return updated;
  }

  @override
  Future<void> remove(int localId) async => rows.remove(localId);
}

/// Convenience: an envelope-shaped failure for a scripted gateway.
ServerFailure serverFailure(
  Error2ErrorCode code, {
  Map<String, Object?> details = const {},
}) => ServerFailure(statusCode: 500, code: code, details: details);

/// Bytes for the fake adapter's cover answers.
Uint8List imageBytes([int size = 8]) =>
    Uint8List.fromList(List<int>.generate(size, (index) => index));
