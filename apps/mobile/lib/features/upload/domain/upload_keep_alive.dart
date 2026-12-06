import 'upload_task.dart';

/// Keeps the process alive while the queue is working.
///
/// A port so the engine can be tested without a platform channel, and so the
/// choice of mechanism (Android foreground service) stays in `data/`.
abstract interface class UploadKeepAlive {
  /// Starts the ongoing notification. [text] follows `design/DESIGN.md` §5.4:
  /// `Uploading 2 of 4 · 44%`.
  Future<void> begin(String text);

  /// Rewrites the notification's second line as the queue advances.
  Future<void> update(String text);

  /// Stops the service. Idempotent.
  Future<void> end();
}

/// Used where a foreground service does not exist or must not be started
/// (tests, and any future non-Android target).
final class NoopUploadKeepAlive implements UploadKeepAlive {
  const NoopUploadKeepAlive();

  @override
  Future<void> begin(String text) async {}

  @override
  Future<void> update(String text) async {}

  @override
  Future<void> end() async {}
}

/// The notification's second line: how far the batch is, as a number with a unit
/// and nothing else (`design/DESIGN.md` §7).
String uploadNotificationLabel(List<UploadTask> tasks) {
  if (tasks.isEmpty) return 'Idle';
  final finished = tasks.where((task) => task.isTerminal).length;
  if (finished == tasks.length) return 'Uploads finished';

  final position = finished + 1 > tasks.length ? tasks.length : finished + 1;
  var expected = 0;
  var acknowledged = 0;
  for (final task in tasks) {
    expected += task.sizeBytes;
    // A finished file counts as fully transferred; a failed one only for the
    // bytes the server acknowledged, so the number never claims progress that
    // was rejected.
    acknowledged +=
        task.stage == UploadStage.done || task.stage == UploadStage.duplicate
        ? task.sizeBytes
        : task.bytesAcknowledged;
  }
  final percent = expected <= 0 ? 0 : (acknowledged * 100) ~/ expected;
  return 'Uploading $position of ${tasks.length} · $percent%';
}
