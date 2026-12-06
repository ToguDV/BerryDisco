import 'package:dio/dio.dart';

import '../../../api/berry_disco_api.dart' hide UploadSession;
import '../../../api/uploads/models/import_job.dart' as wire;
import '../../../api/uploads/models/upload_session.dart' as wire;
import '../../../core/errors/api_failure.dart';
import '../domain/upload_gateway.dart';

/// [UploadGateway] over the generated client.
///
/// The generated models stop here: nothing above `data/` imports `lib/api`, so a
/// contract change is a compile error in one file instead of a runtime surprise
/// in a queue. Every `DioException` becomes an [ApiFailure], which is what the
/// engine's retry rule is written against.
final class UploadApiGateway implements UploadGateway, AbortableUploadGateway {
  UploadApiGateway(this._api);

  final BerryDiscoApi _api;

  /// One token per gateway, replaced after a cancel: `cancelAll` aborts by
  /// cancelling it, so the bytes in flight stop instead of finishing first.
  CancelToken _inFlight = CancelToken();

  @override
  Future<int?> maxUploadBytes() async {
    final info = await _guard(() => _api.server.getServerInfo());
    return info.limits.maxUploadBytes;
  }

  @override
  Future<UploadSession> open({
    required String filename,
    required int sizeBytes,
    required String idempotencyKey,
    String? sha256,
    String? contentType,
  }) async {
    final session = await _guard(
      () => _api.uploads.initUpload(
        cancelToken: _inFlight,
        idempotencyKey: idempotencyKey,
        body: UploadInit(
          filename: filename,
          sizeBytes: sizeBytes,
          sha256: sha256,
          contentType: contentType,
        ),
      ),
    );
    return _session(session);
  }

  @override
  Future<UploadSession> inspect(String uploadId) async {
    final session = await _guard(
      () => _api.uploads.getUpload(uploadId: uploadId, cancelToken: _inFlight),
    );
    return _session(session);
  }

  @override
  Future<void> putChunk({
    required String uploadId,
    required int index,
    required String contentRange,
    required List<int> bytes,
  }) => _guard(
    () => _api.uploads.uploadChunk(
      uploadId: uploadId,
      index: index,
      contentRange: contentRange,
      body: bytes,
    ),
  );

  @override
  Future<ImportState> complete(
    String uploadId, {
    required String idempotencyKey,
    String? sha256,
  }) async {
    final job = await _guard(
      () => _api.uploads.completeUpload(
        cancelToken: _inFlight,
        uploadId: uploadId,
        idempotencyKey: idempotencyKey,
        body: CompleteUploadRequest(sha256: sha256),
      ),
    );
    return _import(job);
  }

  @override
  Future<ImportState> importState(String importId) async {
    final job = await _guard(
      () => _api.uploads.getImport(importId: importId, cancelToken: _inFlight),
    );
    return _import(job);
  }

  @override
  Future<void> cancel(String uploadId) =>
      _guard(() => _api.uploads.cancelUpload(uploadId: uploadId));

  @override
  void abortInFlight() {
    if (_inFlight.isCancelled) {
      _inFlight = CancelToken();
      return;
    }
    _inFlight.cancel('upload_cancelled');
    _inFlight = CancelToken();
  }

  UploadSession _session(wire.UploadSession session) {
    // A session that is no longer accepting chunks but was not reported as a
    // duplicate cannot be resumed: the engine's `not_found` path re-creates it
    // once (`API.md` §7.1, `DESIGN.md` §5.8).
    if (session.status == UploadSessionStatus.cancelled ||
        session.status == UploadSessionStatus.expired) {
      throw const ServerFailure(
        statusCode: 404,
        code: Error2ErrorCode.notFound,
      );
    }
    return UploadSession(
      uploadId: session.uploadId,
      chunkSizeBytes: session.chunkSizeBytes.value,
      chunkCount: session.chunkCount,
      receivedChunks: session.receivedChunks.toSet(),
      alreadyExists: session.alreadyExists,
      existingTrackId: session.existingTrackId,
    );
  }

  ImportState _import(wire.ImportJob job) => ImportState(
    importId: job.importId,
    // An unknown status from a newer server is treated as still running, which is
    // what keeps a client from failing an import it does not understand (AC-03).
    status: job.status.value,
    progress: job.progress,
    trackId: job.trackId,
    errorCode: job.error?.code.value,
  );

  Future<T> _guard<T>(Future<T> Function() call) async {
    try {
      return await call();
    } on DioException catch (error) {
      throw mapDioException(error);
    }
  }
}
