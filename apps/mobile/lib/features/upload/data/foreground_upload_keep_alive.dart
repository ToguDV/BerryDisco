import 'package:flutter_foreground_task/flutter_foreground_task.dart';

import '../domain/upload_keep_alive.dart';

/// The Android foreground service that keeps an upload alive with the screen off.
///
/// Why a foreground service and not a second Dart isolate: the transfer loop has
/// to use the same access token and the same single-flight refresh as every other
/// request (`ADR-0004`, `API.md` §14 item 2). A second isolate would own a second
/// copy of the refresh token, and two rotations of one token are *the* reuse
/// signal the server revokes a family for. So the loop stays in the app isolate
/// and this service raises the process priority with an ongoing notification,
/// which is what stops Android from freezing the app when it is not visible.
///
/// Started with no `callback` on purpose: with no task handler there is no
/// background isolate, only the service (the plugin's Android side skips the
/// isolate when the callback handle is null).
final class ForegroundUploadKeepAlive implements UploadKeepAlive {
  ForegroundUploadKeepAlive({this.title = 'BerryDisco'});

  /// Notification title. A name, not a sentence (`design/DESIGN.md` R1).
  final String title;

  static const int serviceId = 4107;
  static const String channelId = 'berrydisco.uploads';
  static const String channelName = 'Uploads';

  bool _initialised = false;
  bool _running = false;

  void _ensureInitialised() {
    if (_initialised) return;
    _initialised = true;
    FlutterForegroundTask.init(
      androidNotificationOptions: AndroidNotificationOptions(
        channelId: channelId,
        channelName: channelName,
        channelDescription: 'Progress of the upload queue.',
        // LOW: the queue is background work; it must not buzz on every chunk.
        channelImportance: NotificationChannelImportance.LOW,
        priority: NotificationPriority.LOW,
        enableVibration: false,
        playSound: false,
        onlyAlertOnce: true,
        showWhen: false,
        showBadge: false,
      ),
      iosNotificationOptions: const IOSNotificationOptions(),
      foregroundTaskOptions: ForegroundTaskOptions(
        // No repeating callback: the engine is in the app isolate and pushes the
        // text with `update`.
        eventAction: ForegroundTaskEventAction.nothing(),
        allowWakeLock: true,
        allowWifiLock: false,
        stopWithTask: true,
      ),
    );
  }

  @override
  Future<void> begin(String text) async {
    _ensureInitialised();
    try {
      if (await FlutterForegroundTask.isRunningService) {
        _running = true;
        await FlutterForegroundTask.updateService(
          notificationTitle: title,
          notificationText: text,
        );
        return;
      }
      await FlutterForegroundTask.startService(
        serviceId: serviceId,
        serviceTypes: const [ForegroundServiceTypes.dataSync],
        notificationTitle: title,
        notificationText: text,
      );
      _running = true;
      await _requestNotificationPermission();
    } on Object {
      // A service that cannot start must not stop the upload: the transfer keeps
      // working while the app is in the foreground, and the queue resumes after a
      // kill regardless.
      _running = false;
    }
  }

  @override
  Future<void> update(String text) async {
    if (!_running) return;
    try {
      await FlutterForegroundTask.updateService(
        notificationTitle: title,
        notificationText: text,
      );
    } on Object {
      // The service was stopped underneath us (user, or the system); the queue is
      // unaffected and the next `begin` restarts it.
      _running = false;
    }
  }

  @override
  Future<void> end() async {
    if (!_running) return;
    _running = false;
    try {
      await FlutterForegroundTask.stopService();
    } on Object {
      // Already stopped.
    }
  }

  /// Android 13+ needs `POST_NOTIFICATIONS` at runtime. Denied is not fatal: the
  /// service still runs, the notification is simply not shown.
  Future<void> _requestNotificationPermission() async {
    try {
      final permission =
          await FlutterForegroundTask.checkNotificationPermission();
      if (permission != NotificationPermission.granted) {
        await FlutterForegroundTask.requestNotificationPermission();
      }
    } on Object {
      // Best effort.
    }
  }
}
