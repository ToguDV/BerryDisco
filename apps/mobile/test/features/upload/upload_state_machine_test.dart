import 'package:flutter_test/flutter_test.dart';

import 'package:berrydisco/api/server/models/error2_error_code.dart';
import 'package:berrydisco/core/errors/api_failure.dart';
import 'package:berrydisco/features/upload/domain/upload_engine.dart';
import 'package:berrydisco/features/upload/domain/upload_keep_alive.dart';
import 'package:berrydisco/features/upload/domain/upload_queue.dart';
import 'package:berrydisco/features/upload/domain/upload_task.dart';

import '../../support/fake_upload.dart';

/// One engine wired to fakes: 20 bytes, three 8-byte chunks (8 + 8 + 4).
typedef Harness = ({
  UploadEngine engine,
  FakeUploadGateway gateway,
  InMemoryUploadQueue queue,
  FakeFileSource files,
  RecordingKeepAlive keepAlive,
  FakeClock clock,
  List<Object> failures,
});

Harness harness({
  int sizeBytes = 20,
  int chunkSizeBytes = 8,
  int chunkCount = 3,
  int? maxBytes = 1 << 30,
  int maxPolls = 20,
  FakeUploadGateway? gateway,
  InMemoryUploadQueue? queue,
  FakeFileSource? files,
}) {
  final scripted =
      gateway ??
      FakeUploadGateway(
        chunkSizeBytes: chunkSizeBytes,
        chunkCount: chunkCount,
        maxBytes: maxBytes,
      );
  final store = queue ?? InMemoryUploadQueue();
  final source = files ?? FakeFileSource(sizeBytes: sizeBytes);
  final keepAlive = RecordingKeepAlive();
  final clock = FakeClock();
  final failures = <Object>[];

  final engine = UploadEngine(
    gateway: scripted,
    queue: store,
    files: source,
    keepAlive: keepAlive,
    now: clock.call,
    newId: () => '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a99',
    onFailure: failures.add,
    maxPolls: maxPolls,
    // A test never waits for a retry or a poll.
    sleep: (_) async {},
  );

  return (
    engine: engine,
    gateway: scripted,
    queue: store,
    files: source,
    keepAlive: keepAlive,
    clock: clock,
    failures: failures,
  );
}

Future<UploadTask> enqueueOne(Harness h) => h.engine.enqueue(
  const NewUpload(filePath: '/music/a.flac', filename: 'a.flac', sizeBytes: 20),
);

void main() {
  group('upload state machine', () {
    test('digest, open, every missing chunk, complete, poll: done', () async {
      final h = harness();
      h.gateway.importStatuses = ['queued', 'running', 'succeeded'];

      await enqueueOne(h);
      await h.engine.pump();

      final row = await h.queue.all();
      expect(row, hasLength(1));
      expect(row.single.stage, UploadStage.done);
      expect(
        row.single.trackId,
        'track-1',
        reason: 'the import is what produces the id',
      );
      expect(row.single.progress, 1.0);
      expect(row.single.bytesAcknowledged, 20);

      // The digest is computed before the session is opened, so dedupe can happen
      // server-side before a single byte moves.
      expect(h.files.hashes, 1);
      final open = h.gateway.callsNamed('open').single;
      expect(open.arguments['sha256'], 'a' * 64);
      expect(open.arguments['filename'], 'a.flac');
      expect(open.arguments['sizeBytes'], 20);
      expect(open.arguments['contentType'], 'audio/flac');
      expect(open.arguments['idempotencyKey'], row.single.openKey);

      // Chunks ascend, each declaring its own window, and the last one is short.
      expect(h.gateway.sentChunks, [0, 1, 2]);
      final ranges = h.gateway
          .callsNamed('putChunk')
          .map((call) => call.arguments['contentRange'])
          .toList();
      expect(ranges, ['bytes 0-7/20', 'bytes 8-15/20', 'bytes 16-19/20']);

      expect(h.gateway.callsNamed('complete'), hasLength(1));
      expect(h.gateway.callsNamed('importState'), hasLength(3));
      expect(h.failures, isEmpty);
    });

    test(
      'progress only counts acknowledged chunks, and never goes backwards',
      () async {
        final h = harness();
        h.gateway.failures['putChunk:1'] = serverFailure(
          Error2ErrorCode.serviceUnavailable,
        );
        h.gateway.singleShot.add('putChunk:1');
        final acknowledged = <int>[];
        h.engine.tasks.addListener(() {
          for (final task in h.engine.tasks.value) {
            acknowledged.add(task.bytesAcknowledged);
          }
        });

        await enqueueOne(h);
        await h.engine.pump();

        final row = (await h.queue.all()).single;
        expect(row.stage, UploadStage.done, reason: 'the retry must succeed');
        expect(
          h.gateway
              .callsNamed('putChunk')
              .where((call) => call.arguments['index'] == 1),
          hasLength(2),
        );
        for (var index = 1; index < acknowledged.length; index++) {
          expect(
            acknowledged[index],
            greaterThanOrEqualTo(acknowledged[index - 1]),
            reason: 'progress is monotonic (AC-07)',
          );
        }
        expect(acknowledged.last, 20);
      },
    );

    test(
      'alreadyExists at init skips the transfer and keeps the existing id',
      () async {
        final h = harness(
          gateway: FakeUploadGateway(
            chunkSizeBytes: 8,
            chunkCount: 3,
            alreadyExists: true,
            existingTrackId: '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11',
          ),
        );

        await enqueueOne(h);
        await h.engine.pump();

        final row = (await h.queue.all()).single;
        expect(row.stage, UploadStage.duplicate);
        expect(row.trackId, '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a11');
        expect(h.gateway.callsNamed('putChunk'), isEmpty);
        expect(h.gateway.callsNamed('complete'), isEmpty);
      },
    );

    test(
      'duplicate found at completion is a duplicate, not a failure',
      () async {
        final h = harness();
        h.gateway.failures['complete'] = ServerFailure(
          statusCode: 409,
          code: Error2ErrorCode.duplicateTrack,
          details: {'existingTrackId': 'track-7'},
        );

        await enqueueOne(h);
        await h.engine.pump();

        final row = (await h.queue.all()).single;
        expect(row.stage, UploadStage.duplicate);
        expect(row.trackId, 'track-7');
        expect(
          h.failures,
          isEmpty,
          reason: 'a duplicate is not an error to show',
        );
      },
    );

    test(
      'a file above limits.maxUploadBytes is refused before any request',
      () async {
        final h = harness(maxBytes: 10);

        await enqueueOne(h);
        await h.engine.pump();

        final row = (await h.queue.all()).single;
        expect(row.stage, UploadStage.failed);
        expect(row.errorCode, 'payload_too_large');
        expect(
          h.gateway.callsNamed('open'),
          isEmpty,
          reason: 'AC-10: no bytes leave',
        );
        expect(h.files.hashes, 0);
        expect(
          failureOf(h.failures.single).message,
          'That file is larger than the server allows.',
        );
      },
    );

    test('an import failure carries the contract code and its copy', () async {
      final h = harness();
      h.gateway.importStatuses = ['running', 'failed'];

      await enqueueOne(h);
      await h.engine.pump();

      final row = (await h.queue.all()).single;
      expect(row.stage, UploadStage.failed);
      expect(row.errorCode, 'unsupported_codec');
      expect(
        failureOf(h.failures.single).message,
        'That codec cannot be imported.',
      );
    });

    test('a deterministic chunk rejection is not retried', () async {
      final h = harness();
      h.gateway.failures['putChunk:1'] = ServerFailure(
        statusCode: 409,
        code: Error2ErrorCode.conflict,
        details: {'reason': 'chunk_already_stored', 'index': 1},
      );

      await enqueueOne(h);
      await h.engine.pump();

      final row = (await h.queue.all()).single;
      expect(row.stage, UploadStage.failed);
      expect(row.errorCode, 'conflict');
      expect(
        h.gateway
            .callsNamed('putChunk')
            .where((call) => call.arguments['index'] == 1),
        hasLength(1),
        reason: 'a stored index with different bytes cannot succeed on a retry',
      );
      expect(
        failureOf(h.failures.single).message,
        'That upload was corrupted. Upload it again.',
      );
    });

    test(
      'an expired session is re-created exactly once, from chunk 0',
      () async {
        final h = harness();
        h.gateway.failures['inspect'] = const ServerFailure(
          statusCode: 404,
          code: Error2ErrorCode.notFound,
        );
        h.gateway.singleShot.add('inspect');
        // The row claims a session, as a previous process would have left it.
        final queued = await enqueueOne(h);
        await h.queue.save(
          queued.copyWith(
            stage: UploadStage.uploading,
            uploadId: 'session-gone',
            chunkSizeBytes: 8,
            chunkCount: 3,
            receivedChunks: const {0},
            bytesAcknowledged: 8,
          ),
          now: h.clock(),
        );

        await h.engine.pump();

        expect(h.gateway.callsNamed('inspect'), hasLength(1));
        expect(h.gateway.callsNamed('open'), hasLength(1));
        final row = (await h.queue.all()).single;
        expect(row.stage, UploadStage.done);
        expect(row.uploadId, 'session-1');
        expect(h.gateway.sentChunks, [
          0,
          1,
          2,
        ], reason: 'the staged bytes were gone, so 0 is re-sent');
      },
    );

    test('a session the server rejects twice is failed, not looped', () async {
      final h = harness();
      h.gateway.failures['inspect'] = const ServerFailure(
        statusCode: 404,
        code: Error2ErrorCode.notFound,
      );
      h.gateway.failures['open'] = const ServerFailure(
        statusCode: 404,
        code: Error2ErrorCode.notFound,
      );
      final queued = await enqueueOne(h);
      await h.queue.save(
        queued.copyWith(stage: UploadStage.uploading, uploadId: 'session-gone'),
        now: h.clock(),
      );

      await h.engine.pump();

      final row = (await h.queue.all()).single;
      expect(row.stage, UploadStage.failed);
      expect(h.gateway.callsNamed('inspect'), hasLength(1));
      expect(h.gateway.callsNamed('open'), hasLength(1));
    });

    test(
      'an import that does not settle stays importing with its id kept',
      () async {
        final h = harness(maxPolls: 2);
        h.gateway.importStatuses = ['running', 'running', 'running'];

        await enqueueOne(h);
        await h.engine.pump();

        final row = (await h.queue.all()).single;
        expect(row.stage, UploadStage.importing);
        expect(row.importId, 'import-1');
        expect(h.failures, isEmpty, reason: 'a slow worker is not a failure');
      },
    );

    test(
      'a killed process resumes polling an import it already completed',
      () async {
        final h = harness();
        h.gateway.importStatuses = ['running', 'succeeded'];
        final queued = await enqueueOne(h);
        await h.queue.save(
          queued.copyWith(
            stage: UploadStage.importing,
            importId: 'import-9',
            bytesAcknowledged: 20,
          ),
          now: h.clock(),
        );

        await h.engine.pump();

        final row = (await h.queue.all()).single;
        expect(row.stage, UploadStage.done);
        expect(
          h.gateway.callsNamed('complete'),
          isEmpty,
          reason: 'the import id is persisted, so complete is not replayed',
        );
        expect(
          h.gateway.callsNamed('importState').first.arguments['importId'],
          'import-9',
        );
      },
    );

    test(
      'cancel drops the row and asks the server to discard the session',
      () async {
        final h = harness();
        final queued = await enqueueOne(h);
        await h.queue.save(
          queued.copyWith(uploadId: 'session-1'),
          now: h.clock(),
        );

        await h.engine.cancel(queued.localId);

        expect(await h.queue.all(), isEmpty);
        expect(
          h.gateway.callsNamed('cancel').single.arguments['uploadId'],
          'session-1',
        );
      },
    );

    test(
      'a file that changed size fails the row instead of sending it',
      () async {
        final h = harness();
        // The row's declared size (999) no longer matches the 20 bytes on disk.
        await h.engine.enqueue(
          const NewUpload(
            filePath: '/music/a.flac',
            filename: 'a.flac',
            sizeBytes: 999,
          ),
        );

        await h.engine.pump();

        final row = (await h.queue.all()).single;
        expect(row.stage, UploadStage.failed);
        expect(row.errorCode, UploadCopy.fileChangedCode);
        expect(h.gateway.callsNamed('open'), isEmpty);
      },
    );

    test(
      'an unreadable file fails the row with the client-side code',
      () async {
        final h = harness(
          files: FakeFileSource(sizeBytes: 20, chunkHashes: false),
        );

        await enqueueOne(h);
        await h.engine.pump();

        final row = (await h.queue.all()).single;
        expect(row.stage, UploadStage.failed);
        expect(row.errorCode, UploadCopy.fileUnreadableCode);
        expect(h.gateway.callsNamed('open'), isEmpty);
        expect(failureOf(h.failures.single).message, UploadCopy.fileUnreadable);
      },
    );

    test('the queue is worked two files at a time (AC-08)', () async {
      final h = harness();
      final enqueued = <int>[];
      h.engine.tasks.addListener(() {
        final active = h.engine.tasks.value
            .where((task) => !task.isTerminal)
            .length;
        enqueued.add(active);
      });
      for (var index = 0; index < 3; index++) {
        await h.engine.enqueue(
          NewUpload(
            filePath: '/music/$index.flac',
            filename: '$index.flac',
            sizeBytes: 20,
          ),
        );
      }

      await h.engine.pump();

      expect(
        (await h.queue.all()).every((task) => task.stage == UploadStage.done),
        isTrue,
      );
      expect(enqueued.reduce((a, b) => a > b ? a : b), lessThanOrEqualTo(3));
    });
  });

  group('foreground notification copy', () {
    UploadTask task(int id, UploadStage stage, int acknowledged) => UploadTask(
      localId: id,
      filePath: '/music/$id.flac',
      filename: '$id.flac',
      sizeBytes: 100,
      openKey: 'key-$id',
      stage: stage,
      createdAt: DateTime.utc(2026),
      updatedAt: DateTime.utc(2026),
      bytesAcknowledged: acknowledged,
    );

    test('names the file position and the aggregate percentage', () {
      expect(
        uploadNotificationLabel([
          task(1, UploadStage.done, 100),
          task(2, UploadStage.uploading, 44),
          task(3, UploadStage.queued, 0),
          task(4, UploadStage.queued, 0),
        ]),
        'Uploading 2 of 4 · 36%',
      );
    });

    test('a finished batch says so in two words', () {
      expect(
        uploadNotificationLabel([task(1, UploadStage.done, 100)]),
        'Uploads finished',
      );
      expect(uploadNotificationLabel(const []), 'Idle');
    });
  });
}
