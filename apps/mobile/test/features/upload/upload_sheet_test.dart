import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'package:berrydisco/core/media/codec_allow_list.dart';
import 'package:berrydisco/core/media/codec_providers.dart';
import 'package:berrydisco/design/berry_theme.dart';
import 'package:berrydisco/features/upload/domain/audio_picker.dart';
import 'package:berrydisco/features/upload/domain/upload_queue.dart';
import 'package:berrydisco/features/upload/domain/upload_task.dart';
import 'package:berrydisco/features/upload/presentation/upload_providers.dart';
import 'package:berrydisco/features/upload/presentation/upload_sheet.dart';

/// The upload surface consumes `UploadSnapshot` and nothing else: one row per
/// queue row, the shared copy for a failure, and the service's own cancel/retry.
void main() {
  UploadTask task({
    required int id,
    required UploadStage stage,
    String filename = 'Xtal.flac',
    int sizeBytes = 30015488,
    int acknowledged = 0,
    String? errorCode,
  }) => UploadTask(
    localId: id,
    filePath: '/tmp/$filename',
    filename: filename,
    sizeBytes: sizeBytes,
    openKey: 'open-$id',
    stage: stage,
    createdAt: DateTime.utc(2026, 12, 5, 12),
    updatedAt: DateTime.utc(2026, 12, 5, 12),
    bytesAcknowledged: acknowledged,
    errorCode: errorCode,
  );

  late FakeUploadService service;
  late FakeAudioPicker picker;
  late ProviderContainer container;

  Widget host(Widget child) => UncontrolledProviderScope(
    container: container,
    child: MaterialApp(
      theme: buildBerryTheme(),
      home: Scaffold(body: child),
    ),
  );

  setUp(() {
    service = FakeUploadService(const UploadSnapshot());
    picker = FakeAudioPicker();
    container = ProviderContainer(
      overrides: [
        uploadServiceProvider.overrideWith(() => service),
        audioPickerProvider.overrideWithValue(picker),
        // The real provider reads `GET /server/info`; here the server's answer is a literal.
        codecAllowListProvider.overrideWithValue(
          CodecAllowList(fallbackAllowedCodecs),
        ),
      ],
      retry: (retryCount, error) => null,
    );
    addTearDown(container.dispose);
  });

  testWidgets('an empty queue offers the picker and says nothing else', (
    tester,
  ) async {
    await tester.pumpWidget(host(const UploadSheet()));
    await tester.pump();

    expect(find.text('No uploads'), findsOneWidget);
    expect(find.text('Choose files'), findsNWidgets(2));
  });

  testWidgets('a per-file row shows the stage the queue persisted', (
    tester,
  ) async {
    service = FakeUploadService(
      UploadSnapshot(
        working: true,
        tasks: <UploadTask>[
          task(id: 1, stage: UploadStage.uploading, acknowledged: 12582912),
          task(
            id: 2,
            stage: UploadStage.duplicate,
            filename: 'Ageispolis.flac',
          ),
          task(id: 3, stage: UploadStage.done, filename: 'Ptolemy.flac'),
          task(
            id: 4,
            stage: UploadStage.importing,
            filename: 'Heliosphan.flac',
          ),
        ],
      ),
    );
    await tester.pumpWidget(host(const UploadSheet()));
    await tester.pump();

    // 12 582 912 of 30 015 488 bytes acknowledged: the percentage comes from
    // acknowledged chunks, not from bytes written to a socket (API.md §14.7).
    expect(find.text('Uploading 42 %'), findsOneWidget);
    expect(find.text('Already in library'), findsOneWidget);
    expect(find.text('Added'), findsOneWidget);
    expect(find.text('Importing'), findsOneWidget);
    expect(find.text('28.6 MB'), findsNWidgets(4));
  });

  testWidgets('a queue with nothing stoppable offers no stop control', (
    tester,
  ) async {
    service = FakeUploadService(
      UploadSnapshot(
        tasks: <UploadTask>[
          // Importing is left alone by `cancelAll`, so it is not offered as stoppable.
          task(id: 1, stage: UploadStage.importing),
          task(id: 2, stage: UploadStage.done, filename: 'Ptolemy.flac'),
        ],
      ),
    );
    await tester.pumpWidget(host(const UploadSheet()));
    await tester.pump();

    expect(find.textContaining('Stop'), findsNothing);
  });

  testWidgets('one tap stops the queue by count and leaves a single line', (
    tester,
  ) async {
    service = FakeUploadService(
      UploadSnapshot(
        working: true,
        tasks: <UploadTask>[
          task(id: 1, stage: UploadStage.queued),
          task(id: 2, stage: UploadStage.hashing, filename: 'Ageispolis.flac'),
          task(id: 3, stage: UploadStage.uploading, filename: 'Ptolemy.flac'),
          task(
            id: 4,
            stage: UploadStage.importing,
            filename: 'Heliosphan.flac',
          ),
        ],
      ),
    );
    await tester.pumpWidget(host(const UploadSheet()));
    await tester.pump();

    // Three rows are stoppable; the importing one is not, and the label says so.
    expect(find.text('Stop 3 uploads'), findsOneWidget);

    await tester.tap(find.text('Stop 3 uploads'));
    await tester.pump();

    expect(service.cancelAlls, 1);
    expect(find.text('Stop 3 uploads'), findsNothing);
    expect(find.text('Stopped 3 uploads'), findsOneWidget);
    // One line, not a report: no per-file row and no second sentence survive the tap.
    expect(find.byTooltip('Cancel'), findsNothing);
    expect(find.text('Checking'), findsNothing);
    // The queue is empty, so the sheet is back to its own empty state under the receipt.
    expect(find.text('No uploads'), findsOneWidget);
  });

  testWidgets('a stopped single file is counted in the singular', (
    tester,
  ) async {
    service = FakeUploadService(
      UploadSnapshot(
        working: true,
        tasks: <UploadTask>[task(id: 1, stage: UploadStage.uploading)],
      ),
    );
    await tester.pumpWidget(host(const UploadSheet()));
    await tester.pump();

    expect(find.text('Stop 1 upload'), findsOneWidget);

    await tester.tap(find.text('Stop 1 upload'));
    await tester.pump();

    expect(find.text('Stopped 1 upload'), findsOneWidget);
  });

  testWidgets('a failed row uses the shared copy and offers retry', (
    tester,
  ) async {
    service = FakeUploadService(
      UploadSnapshot(
        tasks: <UploadTask>[
          task(
            id: 9,
            stage: UploadStage.failed,
            errorCode: 'unsupported_codec',
          ),
          task(id: 10, stage: UploadStage.failed, errorCode: 'file_changed'),
        ],
      ),
    );
    await tester.pumpWidget(host(const UploadSheet()));
    await tester.pump();

    expect(find.text('That codec cannot be imported.'), findsOneWidget);
    expect(find.text('That file changed. Add it again.'), findsOneWidget);

    await tester.tap(find.byTooltip('Retry').first);
    await tester.pump();
    expect(service.retried, <int>[9]);
  });

  testWidgets('an open row can be cancelled, a finished one cannot', (
    tester,
  ) async {
    service = FakeUploadService(
      UploadSnapshot(
        working: true,
        tasks: <UploadTask>[
          task(id: 1, stage: UploadStage.hashing),
          task(id: 2, stage: UploadStage.done, filename: 'Ptolemy.flac'),
        ],
      ),
    );
    await tester.pumpWidget(host(const UploadSheet()));
    await tester.pump();

    expect(find.text('Checking'), findsOneWidget);
    expect(find.byTooltip('Cancel'), findsOneWidget);

    await tester.tap(find.byTooltip('Cancel'));
    await tester.pump();
    expect(service.cancelled, <int>[1]);
  });

  testWidgets('choosing files hands them to the service, not to the engine', (
    tester,
  ) async {
    picker.files = <NewUpload>[
      const NewUpload(
        filePath: '/tmp/a.flac',
        filename: 'a.flac',
        sizeBytes: 10,
      ),
      const NewUpload(filePath: '/tmp/b.mp3', filename: 'b.mp3', sizeBytes: 20),
    ];
    await tester.pumpWidget(host(const UploadSheet()));
    await tester.pump();

    await tester.tap(find.text('Choose files').first);
    await tester.pump();
    await tester.pump();

    expect(picker.calls, 1);
    expect(service.enqueued.single, hasLength(2));
    expect(service.enqueued.single.first.filename, 'a.flac');
  });

  testWidgets('a pick with refused files shows one count line, no row each', (
    tester,
  ) async {
    picker.files = <NewUpload>[
      const NewUpload(
        filePath: '/tmp/a.flac',
        filename: 'a.flac',
        sizeBytes: 10,
      ),
      const NewUpload(filePath: '/tmp/x.wma', filename: 'x.wma', sizeBytes: 10),
      const NewUpload(filePath: '/tmp/y.ape', filename: 'y.ape', sizeBytes: 10),
      const NewUpload(filePath: '/tmp/z.dsf', filename: 'z.dsf', sizeBytes: 10),
      // Not audio: ignored, never counted and never announced.
      const NewUpload(
        filePath: '/tmp/cover.jpg',
        filename: 'cover.jpg',
        sizeBytes: 10,
      ),
    ];
    await tester.pumpWidget(host(const UploadSheet()));
    await tester.pump();

    await tester.tap(find.text('Choose files').first);
    await tester.pump();
    await tester.pump();

    expect(find.text('3 files skipped'), findsOneWidget);
    expect(service.enqueued.single, hasLength(1));
    expect(service.enqueued.single.single.filename, 'a.flac');
  });

  testWidgets('a pick with nothing supported queues nothing and says so once', (
    tester,
  ) async {
    picker.files = <NewUpload>[
      const NewUpload(filePath: '/tmp/x.wma', filename: 'x.wma', sizeBytes: 10),
      const NewUpload(filePath: '/tmp/y.ape', filename: 'y.ape', sizeBytes: 10),
    ];
    await tester.pumpWidget(host(const UploadSheet()));
    await tester.pump();

    await tester.tap(find.text('Choose files').first);
    await tester.pump();
    await tester.pump();

    expect(find.text('2 files skipped'), findsOneWidget);
    // No session is opened for a file the server would refuse.
    expect(service.enqueued, isEmpty);
    expect(find.text('That codec cannot be imported.'), findsNothing);
  });
}

/// A service that answers with a fixed snapshot.
///
/// It overrides `build`, so no engine, no SQLite and no session is created: the
/// sheet is a function of `UploadSnapshot` and the commands it forwards.
final class FakeUploadService extends UploadService {
  FakeUploadService(this.snapshot);

  final UploadSnapshot snapshot;

  int cancelAlls = 0;

  final List<int> cancelled = <int>[];
  final List<int> retried = <int>[];
  final List<List<NewUpload>> enqueued = <List<NewUpload>>[];

  @override
  UploadSnapshot build() => snapshot;

  /// The engine deletes the rows it stopped; the fake does the same, so the sheet can
  /// be shown to fall back to one settled line instead of a report.
  @override
  Future<int> cancelAll() async {
    cancelAlls++;
    final stopped = snapshot.stoppable;
    state = const UploadSnapshot();
    return stopped;
  }

  @override
  Future<void> cancel(int localId) async => cancelled.add(localId);

  @override
  Future<void> retry(int localId) async => retried.add(localId);

  @override
  Future<void> enqueue(List<NewUpload> files) async => enqueued.add(files);

  @override
  Future<void> pump() async {}
}

/// A picker with no dialog behind it.
final class FakeAudioPicker implements AudioPicker {
  List<NewUpload> files = const <NewUpload>[];
  int calls = 0;

  @override
  Future<List<NewUpload>> pickAudioFiles() async {
    calls++;
    return files;
  }
}
