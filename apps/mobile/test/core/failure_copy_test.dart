import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:berrydisco/api/server/models/error2_error_code.dart';
import 'package:berrydisco/api/uploads/models/import_error_code.dart';
import 'package:berrydisco/core/errors/api_failure.dart';
import 'package:berrydisco/core/errors/failure_surface.dart';

import '../support/fake_upload.dart';

/// `design/DESIGN.md` §7 (one line, twelve words, one action) applied to every
/// code the client can plausibly receive, plus `lib/core/errors/failure_surface`
/// as the single place those lines are shown.
void main() {
  /// Fails the moment a code is added to the contract and not to the table.
  final codes = Error2ErrorCode.values;

  test('every contract code maps to one line inside the copy budget', () {
    for (final code in codes) {
      final message = ServerFailure(statusCode: 400, code: code).message;
      expect(message, isNotEmpty, reason: '$code has no copy');
      expect(
        message.split(RegExp(r'\s+')).length,
        lessThanOrEqualTo(12),
        reason: '$code copy is over twelve words',
      );
      expect(
        message.endsWith('.'),
        isTrue,
        reason: 'one sentence, one full stop',
      );
    }
  });

  test('each code has its own sentence, so the copy says what happened', () {
    final byMessage = <String, List<Error2ErrorCode>>{};
    for (final code in codes) {
      byMessage
          .putIfAbsent(
            ServerFailure(statusCode: 400, code: code).message,
            () => [],
          )
          .add(code);
    }
    // Two families may legitimately share a line: the three 401s of "the session
    // is over" (the contract makes them indistinguishable to the client, ADR-0004)
    // and the two "the client sent something wrong" codes. Anything else sharing a
    // sentence means a code was added and not described.
    const families = <Set<Error2ErrorCode>>[
      {
        Error2ErrorCode.invalidGrant,
        Error2ErrorCode.tokenExpired,
        Error2ErrorCode.unauthorized,
      },
      {Error2ErrorCode.invalidRequest, Error2ErrorCode.validationFailed},
    ];
    for (final entry in byMessage.entries.where(
      (entry) => entry.value.length > 1,
    )) {
      final group = entry.value.toSet();
      expect(
        families.any((family) => group.difference(family).isEmpty),
        isTrue,
        reason:
            '${entry.key} is shared by codes that are not the same situation',
      );
    }
  });

  test(
    'an unknown code falls back to one generic line, never to a crash (AC-03)',
    () {
      expect(
        const ServerFailure(statusCode: 418, code: null).message,
        'The server returned an unreadable answer.',
      );
      expect(errorCodeFromWire('a_future_code'), isNull);
      expect(
        errorCodeFromWire('payload_too_large'),
        Error2ErrorCode.payloadTooLarge,
      );
    },
  );

  test('every import error code maps to a line', () {
    for (final code in ImportErrorCode.values) {
      expect(
        ApiFailureCopy.ofImport(code),
        isNotEmpty,
        reason: '$code has no copy',
      );
      expect(
        ApiFailureCopy.ofImport(code).split(RegExp(r'\s+')).length,
        lessThanOrEqualTo(12),
      );
      // Same vocabulary as the envelope, so one table serves both paths.
      expect(ApiFailureCopy.ofImport(code), importFailure(code).message);
    }
    expect(
      ApiFailureCopy.ofImport(ImportErrorCode.unsupportedCodec),
      'That codec cannot be imported.',
    );
    expect(
      ApiFailureCopy.ofImport(ImportErrorCode.duplicateTrack),
      'Already in your library.',
    );
    expect(
      ApiFailureCopy.ofImport(ImportErrorCode.importFailed),
      'Import failed.',
    );
  });

  test('a reason that changes the action beats the code copy', () {
    ServerFailure withReason(String reason, {Error2ErrorCode? code}) =>
        ServerFailure(
          statusCode: 409,
          code: code ?? Error2ErrorCode.conflict,
          details: {'reason': reason},
        );

    expect(
      withReason('chunk_already_stored').message,
      'That upload was corrupted. Upload it again.',
    );
    expect(
      withReason('upload_already_completed').message,
      'That upload already finished.',
    );
    expect(
      withReason('idempotency_key_payload_mismatch').message,
      'That upload clashes with an earlier one.',
    );
    expect(
      withReason('cursor_query_mismatch').message,
      'The list changed. Reload it.',
    );
    // An unknown reason is not a special case: the code's copy still applies.
    expect(
      withReason('a_future_reason').message,
      const ServerFailure(
        statusCode: 409,
        code: Error2ErrorCode.conflict,
      ).message,
    );
  });

  test('the two client-side upload failures have their own lines', () {
    expect(
      UploadCopy.forLocalCode(UploadCopy.fileChangedCode),
      'That file changed. Add it again.',
    );
    expect(
      UploadCopy.forLocalCode(UploadCopy.fileUnreadableCode),
      'That file cannot be read.',
    );
    expect(UploadCopy.forLocalCode('a_future_local_code'), isNull);
  });

  group('failure surface', () {
    test('shows the newest failure once and dismisses on request', () {
      final container = ProviderContainer(retry: (_, _) => null);
      addTearDown(container.dispose);
      final surface = container.read(failureSurfaceProvider.notifier);
      expect(container.read(failureSurfaceProvider), isNull);

      surface.show(const NetworkFailure(host: 'a.tld'));
      expect(
        container.read(failureSurfaceProvider)?.message,
        'Server unreachable. Retry.',
      );

      // The same failure again is not re-announced: an upload retrying every
      // second would otherwise repaint the banner every second.
      final again = serverFailure(Error2ErrorCode.internalError);
      surface.show(again);
      surface.show(serverFailure(Error2ErrorCode.internalError));
      expect(container.read(failureSurfaceProvider), same(again));

      surface.dismiss();
      expect(container.read(failureSurfaceProvider), isNull);
    });

    test('a retry is offered only for the failures a retry can fix', () {
      expect(
        serverFailure(Error2ErrorCode.serviceUnavailable).retryable,
        isTrue,
      );
      expect(serverFailure(Error2ErrorCode.rateLimited).retryable, isTrue);
      expect(serverFailure(Error2ErrorCode.internalError).retryable, isTrue);
      expect(const NetworkFailure().retryable, isTrue);
      expect(
        serverFailure(Error2ErrorCode.unsupportedCodec).retryable,
        isFalse,
      );
      expect(serverFailure(Error2ErrorCode.payloadTooLarge).retryable, isFalse);
      expect(
        serverFailure(Error2ErrorCode.validationFailed).retryable,
        isFalse,
      );
    });
  });
}
