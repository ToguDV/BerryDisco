import 'dart:async';

import 'package:flutter_test/flutter_test.dart';

import 'package:berrydisco/api/server/models/error2_error_code.dart';
import 'package:berrydisco/core/errors/api_failure.dart';
import 'package:berrydisco/features/upload/domain/upload_engine.dart';
import 'package:berrydisco/features/upload/domain/upload_gateway.dart';
import 'package:berrydisco/features/upload/domain/upload_queue.dart';
import 'package:berrydisco/features/upload/domain/upload_task.dart';

import '../../support/fake_upload.dart';

/// "Stop all", at the level the presentation layer calls:
///
/// ```dart
/// final stopped = await engine.cancelAll();
/// ```
///
/// It stops rather than hides: the transfer in flight is aborted, the persisted
/// rows are deleted so a restart cannot resume them, open sessions are
/// discarded and the foreground service ends.
void main() {
  UploadEngine build(
    UploadGateway gateway,
    InMemoryUploadQueue queue,
    RecordingKeepAlive keepAlive, {
    int maxPolls = 20,
  }) => UploadEngine(
    gateway: gateway,
    queue: queue,
    files: FakeFileSource(),
    keepAlive: keepAlive,
    now: FakeClock().call,
    newId: () => '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99',
    sleep: (_) async {},
    maxPolls: maxPolls,
  );

  NewUpload upload(String name) =>
      NewUpload(filePath: '/music/$name', filename: name, sizeBytes: 20);

  test('deletes every pending row and stops the service', () async {
    final queue = InMemoryUploadQueue();
    final keepAlive = RecordingKeepAlive();
    final engine = build(FakeUploadGateway(), queue, keepAlive);

    await engine.enqueue(upload('a.flac'));
    await engine.enqueue(upload('b.flac'));
    expect(queue.rows, hasLength(2));

    final stopped = await engine.cancelAll();

    expect(stopped, 2);
    expect(
      queue.rows,
      isEmpty,
      reason: 'a restart must not resume a stopped batch',
    );
    expect(engine.tasks.value, isEmpty);
    expect(keepAlive.ended, greaterThan(0));

    engine.dispose();
  });

  test('aborts the chunk in flight and writes no row back', () async {
    final gateway = _AbortableGateway();
    final queue = InMemoryUploadQueue();
    final engine = build(gateway, queue, RecordingKeepAlive());

    await engine.enqueue(upload('a.flac'));
    final pumped = engine.pump();
    await gateway.chunkStarted.future;

    final stopped = await engine.cancelAll();
    await pumped;

    expect(stopped, 1);
    expect(gateway.aborted, isTrue);
    expect(queue.rows, isEmpty);

    engine.dispose();
  });

  test('leaves an import that is already queued', () async {
    final gateway = FakeUploadGateway()
      ..importStatuses = ['running', 'running'];
    final queue = InMemoryUploadQueue();
    final engine = build(gateway, queue, RecordingKeepAlive(), maxPolls: 2);

    await engine.enqueue(upload('a.flac'));
    await engine.pump();
    expect(queue.rows.values.single.stage, UploadStage.importing);

    final stopped = await engine.cancelAll();

    // Stopping cannot un-queue a server-side import, so the row is left to
    // finish instead of being counted as stopped.
    expect(stopped, 0);
    expect(queue.rows.values.single.stage, UploadStage.importing);

    engine.dispose();
  });

  test('requeues a rate-limited file instead of failing it', () async {
    final gateway = FakeUploadGateway()
      ..failures['open'] = serverFailure(Error2ErrorCode.rateLimited);
    final queue = InMemoryUploadQueue();
    final engine = build(gateway, queue, RecordingKeepAlive());

    await engine.enqueue(upload('a.flac'));
    await engine.pump();

    final row = queue.rows.values.single;
    expect(row.stage, isNot(UploadStage.failed));
    expect(row.errorCode, isNull);

    engine.dispose();
  });
}

/// A gateway that blocks on the first chunk until the engine aborts it, which
/// is what the Dio `CancelToken` in `UploadApiGateway` does.
final class _AbortableGateway implements UploadGateway, AbortableUploadGateway {
  final Completer<void> chunkStarted = Completer<void>();
  final Completer<void> _aborted = Completer<void>();
  bool aborted = false;

  static const UploadSession _session = UploadSession(
    uploadId: 'session-1',
    chunkSizeBytes: 8,
    chunkCount: 3,
    receivedChunks: <int>{},
    alreadyExists: false,
  );

  @override
  void abortInFlight() {
    aborted = true;
    if (!_aborted.isCompleted) _aborted.complete();
  }

  @override
  Future<int?> maxUploadBytes() async => 1 << 30;

  @override
  Future<UploadSession> open({
    required String filename,
    required int sizeBytes,
    required String idempotencyKey,
    String? sha256,
    String? contentType,
  }) async => _session;

  @override
  Future<UploadSession> inspect(String uploadId) async => _session;

  @override
  Future<void> putChunk({
    required String uploadId,
    required int index,
    required String contentRange,
    required List<int> bytes,
  }) async {
    if (!chunkStarted.isCompleted) chunkStarted.complete();
    await _aborted.future;
    throw const NetworkFailure();
  }

  @override
  Future<ImportState> complete(
    String uploadId, {
    required String idempotencyKey,
    String? sha256,
  }) async =>
      const ImportState(importId: 'import-1', status: 'queued', progress: 0);

  @override
  Future<ImportState> importState(String importId) async =>
      const ImportState(
        importId: 'import-1',
        status: 'succeeded',
        progress: 100,
      );

  @override
  Future<void> cancel(String uploadId) async {}
}
