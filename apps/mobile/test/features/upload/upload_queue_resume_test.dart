import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

import 'package:berrydisco/features/upload/data/sqflite_upload_queue.dart';
import 'package:berrydisco/features/upload/domain/upload_engine.dart';
import 'package:berrydisco/features/upload/domain/upload_queue.dart';
import 'package:berrydisco/features/upload/domain/upload_task.dart';

import '../../support/fake_upload.dart';

/// AC-09 and `ROADMAP.md` M2 exit criterion 4: "both clients resume an
/// interrupted 500 MB upload after a process kill".
///
/// A physical device cannot be attached to this host, so the kill is injected
/// instead: the engine is stopped in the middle of a transfer, a *second* engine
/// with a *second* database handle is built over the same file, and the test
/// asserts which chunk indexes the second run sends. The claim being proven is
/// the one that matters — the resume starts at the persisted offset, not at byte 0.
void main() {
  setUpAll(sqfliteFfiInit);

  late Directory temporary;

  setUp(() async {
    temporary = await Directory.systemTemp.createTemp('berrydisco_uploads');
  });

  tearDown(() async {
    if (await temporary.exists()) await temporary.delete(recursive: true);
  });

  SqfliteUploadQueue openQueue() => SqfliteUploadQueue(
    factory: databaseFactoryFfi,
    path: () async => '${temporary.path}/queue.db',
  );

  UploadEngine buildEngine(
    SqfliteUploadQueue queue,
    FakeUploadGateway gateway,
  ) => UploadEngine(
    gateway: gateway,
    queue: queue,
    files: FakeFileSource(sizeBytes: 20),
    now: FakeClock().call,
    newId: () => '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99',
    maxPolls: 5,
    // No waiting: the retry and poll delays are the app's, not the test's.
    sleep: (_) async {},
  );

  test('a kill after two acknowledged chunks resumes at chunk 2, not byte 0', () async {
    final queue = openQueue();
    final first = FakeUploadGateway(chunkSizeBytes: 8, chunkCount: 3);
    late UploadEngine engine;
    engine = buildEngine(queue, first);
    // The kill happens once the second chunk is committed locally: the row now
    // claims chunks 0 and 1 and 16 acknowledged bytes.
    engine.tasks.addListener(() {
      final rows = engine.tasks.value;
      if (rows.isNotEmpty && rows.first.receivedChunks.length == 2) {
        engine.stop();
      }
    });

    await engine.enqueue(
      const NewUpload(
        filePath: '/music/a.flac',
        filename: 'a.flac',
        sizeBytes: 20,
      ),
    );
    await engine.pump();

    final persisted = (await queue.all()).single;
    expect(persisted.stage, UploadStage.uploading);
    expect(persisted.uploadId, 'session-1');
    expect(persisted.receivedChunks, {0, 1});
    expect(persisted.bytesAcknowledged, 16);
    expect(first.sentChunks, [
      0,
      1,
    ], reason: 'the kill stopped the third chunk');
    expect(first.callsNamed('complete'), isEmpty);
    await queue.close();

    // The process died. A new handle, a new engine, the same database file.
    final reopened = openQueue();
    final second = FakeUploadGateway(chunkSizeBytes: 8, chunkCount: 3)
      ..serverChunks = {0, 1};
    final restarted = buildEngine(reopened, second);
    await restarted.pump();

    expect(
      second.callsNamed('inspect').single.arguments['uploadId'],
      'session-1',
      reason: 'the session id is the persisted one, not a fresh POST /uploads',
    );
    final secondRunIndexes = second
        .callsNamed('putChunk')
        .map((call) => call.arguments['index'])
        .toList();
    expect(secondRunIndexes, [2], reason: 'byte 0 is never re-sent (AC-09)');
    expect(
      second.callsNamed('putChunk').single.arguments['contentRange'],
      'bytes 16-19/20',
    );
    expect((await reopened.all()).single.receivedChunks, {0, 1, 2});

    // AC-09: total bytes transferred stay within 1.05× the file size. Summing the
    // chunk lengths is the only honest measure: retransmitting one chunk is what
    // would break the budget.
    int bytesSent(FakeUploadGateway gateway) => gateway
        .callsNamed('putChunk')
        .fold<int>(0, (sum, call) => sum + (call.arguments['length']! as int));
    expect([...first.sentChunks, ...second.sentChunks], [0, 1, 2]);
    expect(bytesSent(first) + bytesSent(second), 20);
    expect(bytesSent(first) + bytesSent(second), lessThanOrEqualTo(20 * 1.05));
    await reopened.close();
  });

  test('the server list wins over a stale local row', () async {
    final queue = openQueue();
    final first = FakeUploadGateway(chunkSizeBytes: 8, chunkCount: 3);
    final engine = buildEngine(queue, first);
    // Killed *inside* the second PUT: the server stored it, the local commit never
    // ran, so the row claims one chunk fewer than the server holds.
    first.after['putChunk:1'] = engine.stop;

    await engine.enqueue(
      const NewUpload(
        filePath: '/music/a.flac',
        filename: 'a.flac',
        sizeBytes: 20,
      ),
    );
    await engine.pump();

    final stale = (await queue.all()).single;
    expect(stale.receivedChunks, {0});
    expect(stale.bytesAcknowledged, 8);
    await queue.close();

    final reopened = openQueue();
    final second = FakeUploadGateway(chunkSizeBytes: 8, chunkCount: 3)
      ..serverChunks = {0, 1};
    await buildEngine(reopened, second).pump();

    expect(
      second
          .callsNamed('putChunk')
          .map((call) => call.arguments['index'])
          .toList(),
      [2],
      reason: 'resume reconciles from GET /uploads/{id}, not from the row (ADR-0007)',
    );
    final resumed = (await reopened.all()).single;
    expect(resumed.stage, UploadStage.done);
    expect(resumed.receivedChunks, {0, 1, 2});
    await reopened.close();
  });

  test('a kill before the first chunk keeps the idempotency key', () async {
    final queue = openQueue();
    final enqueued = await buildEngine(queue, FakeUploadGateway()).enqueue(
      const NewUpload(
        filePath: '/music/a.flac',
        filename: 'a.flac',
        sizeBytes: 20,
      ),
    );
    await queue.close();

    final reopened = openQueue();
    final second = FakeUploadGateway(chunkSizeBytes: 8, chunkCount: 3);
    await buildEngine(reopened, second).pump();

    expect(
      second.callsNamed('open').single.arguments['idempotencyKey'],
      enqueued.openKey,
      reason:
          'a replayed POST /uploads with the same key returns the same session',
    );
    expect(second.callsNamed('open').single.arguments['sha256'], 'a' * 64);
    await reopened.close();
  });

  test(
    'enqueueing the same path twice while it is open reuses the row',
    () async {
      final queue = openQueue();
      final engine = buildEngine(queue, FakeUploadGateway());
      const upload = NewUpload(
        filePath: '/music/a.flac',
        filename: 'a.flac',
        sizeBytes: 20,
      );
      final first = await engine.enqueue(upload);
      final second = await engine.enqueue(upload);

      expect(second.localId, first.localId);
      expect(await queue.all(), hasLength(1));
      await queue.close();
    },
  );

  test('a finished row is not worked again', () async {
    final queue = openQueue();
    final first = FakeUploadGateway(chunkSizeBytes: 8, chunkCount: 3);
    final engine = buildEngine(queue, first);
    await engine.enqueue(
      const NewUpload(
        filePath: '/music/a.flac',
        filename: 'a.flac',
        sizeBytes: 20,
      ),
    );
    await engine.pump();
    expect((await queue.all()).single.stage, UploadStage.done);

    final callsAfterFirstRun = first.calls.length;
    await engine.pump();
    expect(
      first.calls.length,
      callsAfterFirstRun,
      reason: 'terminal rows are skipped',
    );
    await queue.close();
  });

  test('the persisted chunk list and byte count survive a reopen', () async {
    final queue = openQueue();
    final engine = buildEngine(
      queue,
      FakeUploadGateway(chunkSizeBytes: 8, chunkCount: 3),
    );
    final task = await engine.enqueue(
      const NewUpload(
        filePath: '/music/a.flac',
        filename: 'a.flac',
        sizeBytes: 20,
      ),
    );
    await queue.saveChunk(
      task: task,
      index: 0,
      chunkLength: 8,
      receivedChunks: const {0},
      now: DateTime.utc(2026, 12, 5, 10, 1),
    );
    await queue.close();

    final reopened = openQueue();
    final row = (await reopened.all()).single;
    expect(row.receivedChunks, {0});
    expect(row.bytesAcknowledged, 8);
    expect(row.contentType, 'audio/flac');
    expect(
      row.stage,
      UploadStage.uploading,
      reason: 'an acknowledged chunk means a session exists',
    );
    await reopened.close();
  });
}
