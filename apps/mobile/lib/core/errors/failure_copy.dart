import '../../api/uploads/models/import_error_code.dart';
import '../../api/server/models/error2_error_code.dart';
import 'api_failure.dart';

/// Copy for the failures this client can produce, chosen by the contract's
/// stable `code` rather than by its HTTP status (`docs/api/API.md` §5).
///
/// This is the one place an error string is written. A screen renders
/// [ApiFailureCopy.of] and never composes a sentence, which is what keeps the
/// twelve-word budget of `design/DESIGN.md` §7 from drifting screen by screen.
abstract final class ApiFailureCopy {
  /// Copy for a failure.
  static String of(ApiFailure failure) => switch (failure) {
    NetworkFailure() => 'Server unreachable. Retry.',
    InputFailure(:final message) => message,
    ServerFailure(:final code, :final details) =>
      _forReason(details['reason']) ?? _forCode(code),
  };

  /// Copy for an `ImportJob.error.code`. An import failure uses the same four
  /// codes as an error envelope, so it resolves through the same table instead of
  /// growing a second set of sentences that drifts (`components.schemas.ImportError`).
  static String ofImport(ImportErrorCode code) => importFailure(code).message;

  /// `error.details.reason` earns its own line only where it changes what the
  /// user should do next. Every other reason falls back to its code.
  static String? _forReason(Object? reason) => switch (reason) {
    // The server has this session's chunk stored with different bytes: the
    // staged file cannot be trusted, so the only useful action is a re-upload.
    'chunk_already_stored' => 'That upload was corrupted. Upload it again.',
    'upload_already_completed' => 'That upload already finished.',
    'idempotency_key_payload_mismatch' =>
      'That upload clashes with an earlier one.',
    'cursor_query_mismatch' => 'The list changed. Reload it.',
    // `no_cover` is not an error surface: the row keeps its placeholder
    // (`docs/api/API.md` §8) and no request is retried.
    'no_cover' => 'This track has no cover art.',
    _ => null,
  };

  static String _forCode(Error2ErrorCode? code) => switch (code) {
    Error2ErrorCode.invalidCredentials => 'Email or password is incorrect.',
    Error2ErrorCode.invalidGrant ||
    Error2ErrorCode.tokenExpired ||
    Error2ErrorCode.unauthorized => 'Session ended. Sign in again.',
    Error2ErrorCode.forbidden => 'That action is not allowed.',
    Error2ErrorCode.notFound => 'That item is no longer in your library.',
    Error2ErrorCode.conflict => 'That change conflicts with the server.',
    Error2ErrorCode.duplicateTrack => 'Already in your library.',
    Error2ErrorCode.payloadTooLarge =>
      'That file is larger than the server allows.',
    Error2ErrorCode.unsupportedCodec => 'That codec cannot be imported.',
    Error2ErrorCode.rateLimited => 'Too many attempts. Try again later.',
    Error2ErrorCode.serviceUnavailable => 'Server unavailable. Retry.',
    Error2ErrorCode.internalError => 'The server failed. Retry.',
    Error2ErrorCode.importFailed => 'Import failed.',
    Error2ErrorCode.invalidRequest ||
    Error2ErrorCode.validationFailed => 'The request was rejected.',
    null => 'The server returned an unreadable answer.',
  };
}

/// An `ImportJob.error` as the failure type the UI already renders
/// (`components.schemas.ImportError.code` covers four of the contract's codes).
ServerFailure importFailure(ImportErrorCode code) => ServerFailure(
  statusCode: 422,
  code: switch (code) {
    ImportErrorCode.unsupportedCodec => Error2ErrorCode.unsupportedCodec,
    ImportErrorCode.importFailed => Error2ErrorCode.importFailed,
    ImportErrorCode.duplicateTrack => Error2ErrorCode.duplicateTrack,
    ImportErrorCode.internalError => Error2ErrorCode.internalError,
  },
);

/// Copy for the two failures the *client* produces while uploading, where the
/// server never answers: the file moved, or its bytes no longer match the row.
abstract final class UploadCopy {
  /// Wire-shaped code persisted on the row (not a contract code: the contract has
  /// no vocabulary for "the local file changed").
  static const String fileChangedCode = 'file_changed';

  static const String fileUnreadableCode = 'file_unreadable';

  static const String fileChanged = 'That file changed. Add it again.';

  static const String fileUnreadable = 'That file cannot be read.';

  /// A persisted local code, rendered like a contract code.
  static String? forLocalCode(String? code) => switch (code) {
    fileChangedCode => fileChanged,
    fileUnreadableCode => fileUnreadable,
    _ => null,
  };
}
