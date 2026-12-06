import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:sqflite/sqflite.dart';
import 'package:uuid/uuid.dart';

import '../../../core/errors/api_failure.dart';
import '../../../core/errors/failure_surface.dart';
import '../../../core/http/api_providers.dart';
import '../../../core/media/codec_providers.dart';
import '../../auth/domain/auth_session.dart';
import '../../auth/presentation/auth_controller.dart';
import '../data/file_picker_audio_picker.dart';
import '../data/foreground_upload_keep_alive.dart';
import '../data/io_upload_file_source.dart';
import '../data/sqflite_upload_queue.dart';
import '../data/upload_api_gateway.dart';
import '../domain/audio_picker.dart';
import '../domain/upload_engine.dart';
import '../domain/upload_file_source.dart';
import '../domain/upload_gateway.dart';
import '../domain/upload_keep_alive.dart';
import '../domain/upload_queue.dart';
import '../domain/upload_task.dart';

/// The persisted queue.
///
/// Synchronous by design: `sqflite` opens the database lazily on first use, so a
/// widget or a service can hold the store without an `AsyncValue` in the way.
final uploadQueueProvider = Provider<UploadQueueStore>(
  (ref) => SqfliteUploadQueue(
    factory: databaseFactory,
    path: () async => '${await getDatabasesPath()}/berrydisco_uploads.db',
  ),
);

final uploadGatewayProvider = Provider<UploadGateway>(
  (ref) => UploadApiGateway(ref.watch(apiProvider)),
);

final uploadFileSourceProvider = Provider<UploadFileSource>(
  (ref) => const IoUploadFileSource(),
);

/// The device picker. Overridden in tests, so the sheet's states are provable
/// without a platform dialog.
///
/// Its dialog filter is the server's allow-list, read at open time from
/// `codecAllowListProvider` (`core/media/codec_allow_list.dart`), so the extension list has one
/// source and cannot drift from `ALLOWED_CODECS`.
final audioPickerProvider = Provider<AudioPicker>(
  (ref) => FilePickerAudioPicker(
    allowedExtensions: () => ref.read(codecAllowListProvider).extensions,
  ),
);

/// A foreground service on Android, nothing elsewhere. Overridden in tests.
final uploadKeepAliveProvider = Provider<UploadKeepAlive>(
  (ref) => ForegroundUploadKeepAlive(),
);

final uploadEngineProvider = Provider<UploadEngine>((ref) {
  final engine = UploadEngine(
    gateway: ref.watch(uploadGatewayProvider),
    queue: ref.watch(uploadQueueProvider),
    files: ref.watch(uploadFileSourceProvider),
    keepAlive: ref.watch(uploadKeepAliveProvider),
    now: DateTime.now,
    newId: () => const Uuid().v7(),
    // A failed file has no row on screen yet (the upload surface arrives with the
    // player), so its failure lands on the one app-wide failure surface.
    onFailure: (failure) =>
        ref.read(failureSurfaceProvider.notifier).show(failureOf(failure)),
  );
  ref.onDispose(engine.dispose);
  return engine;
});

/// What the app knows about the queue: the rows themselves, plus whether a pass
/// is running.
final class UploadSnapshot {
  const UploadSnapshot({
    this.tasks = const <UploadTask>[],
    this.working = false,
  });

  final List<UploadTask> tasks;
  final bool working;

  int get pending => tasks.where((task) => !task.isTerminal).length;

  int get done => tasks.where((task) => task.stage == UploadStage.done).length;

  int get duplicates =>
      tasks.where((task) => task.stage == UploadStage.duplicate).length;

  int get failed =>
      tasks.where((task) => task.stage == UploadStage.failed).length;

  /// Files a stop would actually stop: not finished, not already importing.
  ///
  /// It is the engine's own rule (`UploadEngine.cancelAll` leaves `importing`
  /// alone, because those bytes are on the server and the import is queued), so
  /// the number on the control and the rows the tap deletes cannot disagree.
  int get stoppable => tasks
      .where((task) => !task.isTerminal && task.stage != UploadStage.importing)
      .length;

  /// Aggregate acknowledged bytes over expected bytes (AC-08: ±2% of the truth).
  double get progress {
    final expected = tasks.fold<int>(0, (sum, task) => sum + task.sizeBytes);
    if (expected <= 0) return 0;
    final acknowledged = tasks.fold<int>(
      0,
      (sum, task) =>
          sum +
          (task.stage == UploadStage.done || task.stage == UploadStage.duplicate
              ? task.sizeBytes
              : task.bytesAcknowledged),
    );
    return (acknowledged / expected).clamp(0.0, 1.0);
  }
}

/// Runs the queue outside any screen.
///
/// It is the app's upload owner the way the auth controller is its session owner:
/// it waits for a session, pumps the queue once it has one, and does nothing
/// while signed out. Navigation, rotation and rebuilds cannot cancel a transfer,
/// because none of them owns one.
class UploadService extends Notifier<UploadSnapshot> {
  bool _pumping = false;

  @override
  UploadSnapshot build() {
    final engine = ref.watch(uploadEngineProvider);

    void onTasks() =>
        state = UploadSnapshot(tasks: engine.tasks.value, working: _pumping);

    engine.tasks.addListener(onTasks);
    ref.onDispose(() => engine.tasks.removeListener(onTasks));

    ref.listen(authControllerProvider.select((auth) => auth.phase), (_, phase) {
      if (phase == AuthPhase.signedIn) unawaited(pump());
    });
    if (ref.read(authControllerProvider).phase == AuthPhase.signedIn) {
      unawaited(pump());
    }
    return UploadSnapshot(tasks: engine.tasks.value);
  }

  /// Works the queue once. Re-entrant calls are ignored, not queued.
  Future<void> pump() async {
    if (_pumping) return;
    _pumping = true;
    state = UploadSnapshot(tasks: state.tasks, working: true);
    try {
      await ref.read(uploadEngineProvider).pump();
    } on ApiFailure catch (failure) {
      ref.read(failureSurfaceProvider.notifier).show(failure);
    } finally {
      _pumping = false;
      state = UploadSnapshot(tasks: state.tasks, working: false);
    }
  }

  /// Adds files to the queue and starts transferring them.
  Future<void> enqueue(List<NewUpload> files) async {
    final engine = ref.read(uploadEngineProvider);
    for (final file in files) {
      await engine.enqueue(file);
    }
    await pump();
  }

  Future<void> cancel(int localId) async {
    await ref.read(uploadEngineProvider).cancel(localId);
    await pump();
  }

  Future<void> retry(int localId) async {
    await ref.read(uploadEngineProvider).retry(localId);
    await pump();
  }

  /// Stops the whole queue: the engine aborts the request in flight, deletes the
  /// persisted rows so a restart does not resume them, discards the open sessions
  /// and stops the foreground service.
  ///
  /// It returns how many rows it stopped and does not pump afterwards, because
  /// there is nothing left to work: the sheet turns that number into one settled
  /// line (`design/DESIGN.md` §1.1 R1).
  Future<int> cancelAll() => ref.read(uploadEngineProvider).cancelAll();
}

final uploadServiceProvider = NotifierProvider<UploadService, UploadSnapshot>(
  UploadService.new,
);
