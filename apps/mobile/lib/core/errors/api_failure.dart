import 'package:dio/dio.dart';

import '../../api/server/models/error2_error_code.dart';
import 'failure_copy.dart';

// One import path for the failure type and its copy, so a screen cannot render a
// failure without the mapping being in scope.
export 'failure_copy.dart';

/// A failed call, expressed in the contract's vocabulary.
///
/// Screens never parse a `DioException` and never write an error string: they
/// render [ApiFailureCopy.message] for the failure they were given, so a code
/// that changes meaning changes meaning in one file (`docs/api/API.md` §3).
sealed class ApiFailure implements Exception {
  const ApiFailure();

  /// One line, at most twelve words (`design/DESIGN.md` §7).
  String get message;

  /// Whether offering a retry action is honest.
  bool get retryable;

  /// The stable contract code, when the server supplied one.
  Error2ErrorCode? get code;
}

/// The server answered with the contract's error envelope.
final class ServerFailure extends ApiFailure {
  const ServerFailure({
    required this.statusCode,
    required this.code,
    this.requestId,
    this.details = const {},
  });

  /// HTTP status, kept for logs and the technical-code disclosure.
  final int statusCode;

  @override
  final Error2ErrorCode? code;

  /// `X-Request-Id`, for a bug report. Never displayed as the message.
  final String? requestId;

  /// `error.details`; shape depends on [code] and is never assumed.
  final Map<String, Object?> details;

  @override
  bool get retryable => switch (code) {
    Error2ErrorCode.serviceUnavailable || Error2ErrorCode.internalError => true,
    Error2ErrorCode.rateLimited => true,
    Error2ErrorCode.invalidRequest || Error2ErrorCode.validationFailed => false,
    _ => false,
  };

  @override
  String get message => ApiFailureCopy.of(this);
}

/// No HTTP response: DNS, TLS, connection refused, timeout.
final class NetworkFailure extends ApiFailure {
  const NetworkFailure({this.host});

  /// Host that was tried, so the copy can name it (AC-02).
  final String? host;

  @override
  Error2ErrorCode? get code => null;

  @override
  bool get retryable => true;

  @override
  String get message => ApiFailureCopy.of(this);
}

/// Rejected by the client before a request was made: a malformed address, an
/// empty field. Lives in the same hierarchy so a screen renders one error type.
final class InputFailure extends ApiFailure {
  const InputFailure(this.message);

  @override
  final String message;

  @override
  bool get retryable => false;

  @override
  Error2ErrorCode? get code => null;
}

/// Maps a `DioException` to an [ApiFailure]. Pure: no logging of request data,
/// so a token cannot leak through an error report.
ApiFailure mapDioException(DioException error) {
  final response = error.response;
  if (response == null) {
    return NetworkFailure(host: error.requestOptions.uri.host);
  }
  final body = response.data;
  var details = const <String, Object?>{};
  String? requestId;
  Error2ErrorCode? code;
  if (body is Map<String, Object?>) {
    final envelope = body['error'];
    if (envelope is Map<String, Object?>) {
      final rawCode = envelope['code'];
      if (rawCode is String) {
        // An unknown code is not a crash: v1 clients ignore codes they do not
        // know and fall back to the status (`PRODUCT_SPEC.md` AC-03).
        code = _tryParseCode(rawCode);
      }
      final rawRequestId = envelope['requestId'];
      if (rawRequestId is String) requestId = rawRequestId;
      final rawDetails = envelope['details'];
      if (rawDetails is Map<String, Object?>) details = rawDetails;
    }
  }
  if (code == null) {
    final headers = response.headers;
    final header = headers.value('x-request-id');
    requestId ??= header;
  }
  return ServerFailure(
    statusCode: response.statusCode ?? 0,
    code: code,
    requestId: requestId,
    details: details,
  );
}

/// Parses a stable wire code, or null when this client does not know it.
///
/// An unknown code is not a crash: v1 clients ignore codes they do not know and
/// fall back to the HTTP status (`PRODUCT_SPEC.md` AC-03).
Error2ErrorCode? errorCodeFromWire(String wire) {
  try {
    return Error2ErrorCode.fromJson(wire);
  } on FormatException {
    return null;
  }
}

Error2ErrorCode? _tryParseCode(String wire) => errorCodeFromWire(wire);

/// Narrows any thrown object to a renderable failure. A non-[ApiFailure] leaking
/// out of `data/` is a bug, and it still must not crash a screen.
ApiFailure failureOf(Object error) => error is ApiFailure
    ? error
    : const ServerFailure(statusCode: 0, code: null);
