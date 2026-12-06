import 'package:flutter/foundation.dart';

import '../../../api/server/models/error2_error_code.dart';
import '../../../core/errors/api_failure.dart';
import 'upload_file_source.dart';
import 'upload_gateway.dart';
import 'upload_keep_alive.dart';
import 'upload_queue.dart';
import 'upload_task.dart';

/// The upload state machine.
///
/// It owns the only route from a file on disk to a track on the server:
/// digest → `POST /uploads` → missing chunk `PUT`s → `complete` → poll the
/// import. It has no widget, no `BuildContext` and no timer of its own, so a
/// screen can come and go while it runs, and the queue (SQLite) outlives the
/// process.
///
/// Resume rule, which is the whole point of this class: the persisted row is a
/// hint and `GET /uploads/{id}` is the truth. After a kill the engine asks the
/// server which indexes it stored and sends only the rest, so the bytes already
/// on the server are never sent again (AC-09).
final class UploadEngine {
  UploadEngine({
    required this.gateway,
    required this.queue,
    required this.files,
    required this.now,
    required this.newId,
    this.keepAlive = const NoopUploadKeepAlive(),
    this.onFailure,
    this.maxConcurrent = 2,
    this.attempts = 3,
    this.retryDelay = const Duration(milliseconds: 500),
    this.pollDelays = const <Duration>[
      Duration(seconds: 1),
      Duration(seconds: 5),
    ],
    this.maxPolls = 120,
    this.sleep = _delayed,
  });

  final UploadGateway gateway;
  final UploadQueueStore queue;
  final UploadFileSource files;
  final DateTime Function() now;
  final String Function() newId;
  final UploadKeepAlive keepAlive;

  /// Told about a failure that no screen can show, so the app surfaces it once
  /// (`core/errors/failure_surface.dart`).
  final void Function(Object failure)? onFailure;

  /// AC-08: at least two files in flight. Two, not four: a phone on a home uplink
  /// gains nothing from more sockets carrying the same bytes.
  final int maxConcurrent;

  /// Attempts per network step before the row is failed.
  final int attempts;

  final Duration retryDelay;

  /// `API.md` §7.1: poll every second for the first ten seconds, then every five.
  final List<Duration> pollDelays;
  final int maxPolls;

  /// Injected so a test does not wait.
  final Future<void> Function(Duration) sleep;

  /// The queue as of the last persisted change; what a screen renders.
  final ValueNotifier<List<UploadTask>> tasks = ValueNotifier<List<UploadTask>>(
    const [],
  );

  bool _pumping = false;
  bool _stopped = false;
  bool _disposed = false;

  /// Local ids "Stop all" removed. A coroutine from the cancelled batch may still
  /// be unwinding; it must never write one of these rows back into the queue.
  final Set<int> _stoppedIds = <int>{};
  int? _uploadLimit;
  bool _limitFetched = false;

  /// Local ids that already re-created their session once, so a server that
  /// rejects both the old and the new session fails the row instead of looping
  /// (`DESIGN.md` §5.8).
  final Set<int> _reopened = <int>{};

  /// Adds a file and returns the row (an existing row for the same path wins).
  Future<UploadTask> enqueue(NewUpload upload) async {
    final task = await queue.enqueue(
      upload.contentType == null
          ? NewUpload(
              filePath: upload.filePath,
              filename: upload.filename,
              sizeBytes: upload.sizeBytes,
              contentType: contentTypeForFilename(upload.filename),
            )
          : upload,
      openKey: newId(),
      now: now(),
    );
    _stoppedIds.remove(task.localId);
    await _emit();
    return task;
  }

  /// Drops a row and tells the server to discard its staged chunks.
  Future<void> cancel(int localId) async {
    final all = await queue.all();
    for (final task in all) {
      if (task.localId != localId) continue;
      final uploadId = task.uploadId;
      await queue.remove(localId);
      if (uploadId != null) {
        // Best effort: the session expires on its own after 48 h idle.
        try {
          await gateway.cancel(uploadId);
        } on Object {
          // Nothing to report: the row is already gone locally.
        }
      }
      break;
    }
    await _emit();
  }

  /// "Stop all": the whole folder, not one file at a time.
  ///
  /// It stops rather than hides. The transfer in flight is aborted through the
  /// gateway's cancellation token, the persisted rows are deleted so a restart
  /// does not resume them, every open session is discarded with the documented
  /// `DELETE /uploads/{id}` (`API.md` §7.1), and the foreground service is
  /// stopped. Rows already `importing` are left alone: their bytes are on the
  /// server and the import is queued, so that track will appear whether or not
  /// the phone keeps polling — a finished import stays imported.
  ///
  /// Returns how many rows it stopped, so the sheet can leave one settled line.
  /// The presentation layer calls exactly this:
  ///
  /// ```dart
  /// final stopped = await engine.cancelAll();
  /// ```
  Future<int> cancelAll() async {
    _stopped = true;
    final gateway = this.gateway;
    if (gateway is AbortableUploadGateway) {
      (gateway as AbortableUploadGateway).abortInFlight();
    }

    final all = await queue.all();
    var stopped = 0;
    for (final task in all) {
      if (task.isTerminal) continue;
      if (task.stage == UploadStage.importing) continue;
      stopped++;
      _stoppedIds.add(task.localId);
      final uploadId = task.uploadId;
      await queue.remove(task.localId);
      if (uploadId != null) {
        // Best effort: the session expires on its own after 48 h idle.
        try {
          await gateway.cancel(uploadId);
        } on Object {
          // Nothing to report: the row is already gone locally.
        }
      }
    }
    await keepAlive.end();
    await _emit();
    return stopped;
  }

  /// Puts a failed row back in the queue. The digest is kept: it is the dedupe
  /// key (AC-23).
  Future<void> retry(int localId) async {
    final all = await queue.all();
    for (final task in all) {
      if (task.localId != localId) continue;
      _reopened.remove(localId);
      await queue.reset(task, now: now());
      break;
    }
    await _emit();
  }

  /// Stops after the in-flight chunk, the way a process kill would.
  void stop() => _stopped = true;

  /// Works the queue once. Safe to call repeatedly; a second concurrent call is a
  /// no-op, which is what keeps a screen rebuild from starting a second transfer.
  Future<void> pump() async {
    if (_pumping) return;
    _pumping = true;
    _stopped = false;
    _limitFetched = false;
    try {
      final pending = await queue.pending();
      await _emit();
      if (pending.isEmpty) {
        await keepAlive.end();
        return;
      }
      await keepAlive.begin(uploadNotificationLabel(pending));
      for (var index = 0; index < pending.length; index += maxConcurrent) {
        if (_stopped) return;
        final end = index + maxConcurrent;
        final batch = pending.sublist(
          index,
          end > pending.length ? pending.length : end,
        );
        await Future.wait(batch.map(_runOne));
        await _emit();
      }
    } finally {
      _pumping = false;
      await _emit();
      if (!_stopped) {
        final remaining = await queue.pending();
        if (remaining.isEmpty) await keepAlive.end();
      }
    }
  }

  /// Releases the notifier. Called when the container is disposed.
  void dispose() {
    _disposed = true;
    _stopped = true;
    tasks.dispose();
  }

  // ---------------------------------------------------------------------------
  // One file.
  // ---------------------------------------------------------------------------

  Future<void> _runOne(UploadTask start) async {
    var task = start;
    if (task.isTerminal) return;
    try {
      // The file is the payload: if it moved or changed size, the row's declared
      // size and digest are both wrong and no amount of retrying fixes that.
      final length = await files.length(task.filePath);
      if (length == null) {
        await _fail(
          task,
          UploadCopy.fileUnreadableCode,
          const InputFailure(UploadCopy.fileUnreadable),
        );
        return;
      }
      if (length != task.sizeBytes) {
        await _fail(
          task,
          UploadCopy.fileChangedCode,
          const InputFailure(UploadCopy.fileChanged),
        );
        return;
      }

      final limit = await _uploadLimitBytes();
      if (limit != null && task.sizeBytes > limit) {
        // AC-10: refuse before the first byte, with the code the server would
        // have answered anyway.
        await _fail(task, Error2ErrorCode.payloadTooLarge.value);
        return;
      }

      if (task.sha256 == null) {
        task = await _save(task.copyWith(stage: UploadStage.hashing));
        final digest = await files.sha256(task.filePath);
        if (_stopped) return;
        task = await _save(task.copyWith(sha256: digest));
      }

      if (_stopped) return;
      task = await _session(task);
      if (task.isTerminal) return;

      task = await _sendChunks(task);
      // A kill between the last chunk and `complete` stops here; the next launch
      // re-reads the session and completes it.
      if (task.isTerminal || _stopped) return;

      await _finish(task);
    } on UploadSourceFailure catch (error) {
      if (_stopped) return;
      // The file became unreadable between the length check and a chunk read.
      final failure = InputFailure(
        error.code == UploadCopy.fileChangedCode
            ? UploadCopy.fileChanged
            : UploadCopy.fileUnreadable,
      );
      await _fail(task, error.code, failure);
    } on ApiFailure catch (error) {
      if (_stopped) return;
      await _handleFailure(task, error);
    } on Object {
      if (_stopped) return;
      // An unexpected exception must not take the rest of the batch down.
      await _fail(task, Error2ErrorCode.internalError.value);
    } finally {
      if (!_stopped) _reopened.remove(task.localId);
    }
  }

  /// Opens or reconciles the server session.
  Future<UploadTask> _session(UploadTask task) async {
    final uploadId = task.uploadId;
    if (uploadId == null) {
      final session = await _retry(
        () => gateway.open(
          filename: task.filename,
          sizeBytes: task.sizeBytes,
          idempotencyKey: task.openKey,
          sha256: task.sha256,
          contentType: task.contentType,
        ),
      );
      if (session.alreadyExists) {
        await _markDuplicate(task, session.existingTrackId);
        return task.copyWith(stage: UploadStage.duplicate);
      }
      return _save(
        task.copyWith(
          stage: UploadStage.uploading,
          uploadId: session.uploadId,
          chunkSizeBytes: session.chunkSizeBytes,
          chunkCount: session.chunkCount,
          receivedChunks: session.receivedChunks,
          bytesAcknowledged: _acknowledgedBytes(session, task.sizeBytes),
        ),
      );
    }
    // Resuming: the server's received list replaces the persisted one.
    final session = await _retry(() => gateway.inspect(uploadId));
    if (session.alreadyExists) {
      await _markDuplicate(task, session.existingTrackId);
      return task.copyWith(stage: UploadStage.duplicate);
    }
    return _save(
      task.copyWith(
        stage: UploadStage.uploading,
        chunkSizeBytes: session.chunkSizeBytes,
        chunkCount: session.chunkCount,
        receivedChunks: session.receivedChunks,
        bytesAcknowledged: _acknowledgedBytes(session, task.sizeBytes),
      ),
    );
  }

  /// Sends the indexes the server does not have, ascending, one at a time.
  Future<UploadTask> _sendChunks(UploadTask task) async {
    final uploadId = task.uploadId;
    final chunkSize = task.chunkSizeBytes;
    if (uploadId == null || chunkSize == null || chunkSize <= 0) {
      throw const ServerFailure(
        statusCode: 0,
        code: Error2ErrorCode.internalError,
      );
    }
    var current = task;
    for (final index in current.missingChunks) {
      if (_stopped) return current;
      final offset = index * chunkSize;
      final remaining = current.sizeBytes - offset;
      if (remaining <= 0) break;
      final length = remaining < chunkSize ? remaining : chunkSize;
      final bytes = await files.read(
        current.filePath,
        offset: offset,
        length: length,
      );
      final contentRange =
          'bytes $offset-${offset + bytes.length - 1}/${current.sizeBytes}';
      await _retry(
        () => gateway.putChunk(
          uploadId: uploadId,
          index: index,
          contentRange: contentRange,
          bytes: bytes,
        ),
      );
      if (_stopped) return current;
      current = await queue.saveChunk(
        task: current,
        index: index,
        chunkLength: bytes.length,
        receivedChunks: {...current.receivedChunks, index},
        now: now(),
      );
      await _emit();
    }
    return current;
  }

  /// `complete`, then poll the import to a terminal state.
  Future<void> _finish(UploadTask task) async {
    final uploadId = task.uploadId;
    if (uploadId == null) {
      await _fail(task, Error2ErrorCode.internalError.value);
      return;
    }
    final knownImportId = task.importId;
    late ImportState state;
    late UploadTask current;
    if (knownImportId == null) {
      state = await _complete(task, uploadId);
      current = await _save(
        task.copyWith(
          stage: UploadStage.importing,
          importId: state.importId,
          bytesAcknowledged: task.sizeBytes,
        ),
      );
    } else {
      current = await _save(
        task.copyWith(
          stage: UploadStage.importing,
          importId: knownImportId,
          bytesAcknowledged: task.sizeBytes,
        ),
      );
      state = await _retry(() => gateway.importState(knownImportId));
    }
    if (_stopped) return;

    for (var poll = 0; poll < maxPolls && !state.isTerminal; poll++) {
      await sleep(
        pollDelays[poll < pollDelays.length ? poll : pollDelays.length - 1],
      );
      if (_stopped) return;
      state = await _retry(() => gateway.importState(current.importId!));
      current = await _save(
        current.copyWith(trackId: state.trackId, errorCode: state.errorCode),
      );
      await _emit();
    }

    if (!state.isTerminal) {
      // Still running after the poll budget: leave the row `importing` and let a
      // later pump (or the next launch) pick it up. Not a failure — the worker
      // may simply be busy, and the import id is persisted.
      return;
    }
    if (state.isFailure) {
      await _fail(
        current,
        state.errorCode ?? Error2ErrorCode.importFailed.value,
      );
      return;
    }
    await _save(
      current.copyWith(stage: UploadStage.done, trackId: state.trackId),
    );
  }

  /// `POST /uploads/{id}/complete`, tolerating the replay of an accepted one.
  Future<ImportState> _complete(UploadTask task, String uploadId) async {
    try {
      return await _retry(
        () => gateway.complete(
          uploadId,
          idempotencyKey: task.openKey,
          sha256: task.sha256,
        ),
      );
    } on ServerFailure catch (failure) {
      // A kill between `complete`'s 202 and the local commit leaves a session the
      // server already considers completed; the replay answers 409 with the
      // import id, which is all we need to keep polling (`API.md` §7.1).
      final existing = failure.details['importId'];
      if (failure.code != Error2ErrorCode.conflict || existing is! String) {
        rethrow;
      }
      return ImportState(importId: existing, status: 'running', progress: 0);
    }
  }

  // ---------------------------------------------------------------------------
  // Failures.
  // ---------------------------------------------------------------------------

  Future<void> _handleFailure(UploadTask task, ApiFailure failure) async {
    if (failure is ServerFailure &&
        failure.code == Error2ErrorCode.rateLimited) {
      // Not a failure: the server asked the client to wait. The row keeps its
      // session and the bytes already acknowledged, and goes back to the queue.
      // Failing it here is how a 1,000-file import became 1,000 red rows.
      await _save(task.copyWith(stage: UploadStage.queued, clearError: true));
      return;
    }
    if (failure is ServerFailure) {
      switch (failure.code) {
        case Error2ErrorCode.duplicateTrack:
          final existing = failure.details['existingTrackId'];
          await _markDuplicate(task, existing is String ? existing : null);
          return;
        case Error2ErrorCode.notFound
            when task.uploadId != null && !_reopened.contains(task.localId):
          // The session expired or the server forgot it (48 h idle, or a restart
          // that lost the staging directory). Re-create it exactly once and
          // restart from byte 0, which is honest: the staged bytes are gone.
          _reopened.add(task.localId);
          final reopened = await _save(
            task.copyWith(
              stage: UploadStage.queued,
              clearRemote: true,
              clearError: true,
            ),
          );
          await _runOne(reopened);
          return;
        default:
          break;
      }
    }
    await _fail(task, failure.code?.value ?? _sourceCodeOf(failure), failure);
  }

  Future<void> _fail(
    UploadTask task,
    String code, [
    ApiFailure? failure,
  ]) async {
    await _save(task.copyWith(stage: UploadStage.failed, errorCode: code));
    onFailure?.call(
      failure ?? ServerFailure(statusCode: 0, code: errorCodeFromWire(code)),
    );
  }

  Future<void> _markDuplicate(UploadTask task, String? trackId) async {
    await _save(
      task.copyWith(
        stage: UploadStage.duplicate,
        trackId: trackId,
        bytesAcknowledged: task.sizeBytes,
      ),
    );
  }

  static String _sourceCodeOf(ApiFailure failure) => failure is InputFailure
      ? (failure.message == UploadCopy.fileChanged
            ? UploadCopy.fileChangedCode
            : 'file_unreadable')
      : 'internal_error';

  // ---------------------------------------------------------------------------
  // Plumbing.
  // ---------------------------------------------------------------------------

  /// Runs [call], retrying only what a retry can fix: a 5xx, a 429, or no answer
  /// at all. A deterministic 4xx fails immediately (`API.md` §5, "Client action").
  Future<T> _retry<T>(Future<T> Function() call) async {
    var attempt = 0;
    while (true) {
      try {
        return await call();
      } on ApiFailure catch (failure) {
        attempt++;
        if (!failure.retryable || attempt >= attempts || _stopped) rethrow;
        await sleep(retryDelay * attempt);
      }
    }
  }

  Future<int?> _uploadLimitBytes() async {
    if (_limitFetched) return _uploadLimit;
    _limitFetched = true;
    try {
      _uploadLimit = await gateway.maxUploadBytes();
    } on Object {
      // A server that will not tell us its limits does not block the upload; the
      // server-side 413 still lands on the row.
      _uploadLimit = null;
    }
    return _uploadLimit;
  }

  /// Bytes the server already holds, from the indexes it reports.
  static int _acknowledgedBytes(UploadSession session, int sizeBytes) {
    var total = 0;
    for (final index in session.receivedChunks) {
      final offset = index * session.chunkSizeBytes;
      final remaining = sizeBytes - offset;
      if (remaining <= 0) continue;
      total += remaining < session.chunkSizeBytes
          ? remaining
          : session.chunkSizeBytes;
    }
    return total;
  }

  Future<UploadTask> _save(UploadTask task) async {
    // A cancelled batch is gone. Without this, a coroutine that was waiting on a
    // retry when "Stop all" was pressed would write its row back and the upload
    // would resume by itself.
    if (_stoppedIds.contains(task.localId)) return task;
    return queue.save(task, now: now());
  }

  Future<void> _emit() async {
    if (_disposed) return;
    final all = await queue.all();
    if (_disposed) return;
    tasks.value = all;
    final pending = all
        .where((task) => !task.isTerminal)
        .toList(growable: false);
    if (pending.isEmpty) return;
    await keepAlive.update(uploadNotificationLabel(pending));
  }

  static Future<void> _delayed(Duration duration) =>
      Future<void>.delayed(duration);
}
