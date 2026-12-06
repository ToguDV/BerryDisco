import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:berrydisco/api/server/models/error2_error_code.dart';
import 'package:berrydisco/core/config/server_origin.dart';
import 'package:berrydisco/core/errors/api_failure.dart';

void main() {
  group('ServerOrigin.tryParse', () {
    test('keeps scheme, host and port', () {
      expect(
        ServerOrigin.tryParse('https://music.example.tld')?.origin,
        'https://music.example.tld',
      );
      expect(
        ServerOrigin.tryParse('http://192.168.1.10:8080')?.origin,
        'http://192.168.1.10:8080',
      );
    });

    test('drops a pasted API path, query and fragment', () {
      final origin = ServerOrigin.tryParse(
        'https://music.example.tld/api/v1/tracks?limit=5#x',
      );
      expect(origin?.origin, 'https://music.example.tld');
      expect(origin?.apiBaseUrl, 'https://music.example.tld/api/v1');
    });

    test('rejects what is not an http(s) origin', () {
      expect(ServerOrigin.tryParse(''), isNull);
      expect(ServerOrigin.tryParse('   '), isNull);
      expect(ServerOrigin.tryParse('music.example.tld'), isNull);
      expect(ServerOrigin.tryParse('ftp://music.example.tld'), isNull);
      expect(ServerOrigin.tryParse('https://'), isNull);
    });

    test('is equal by origin', () {
      expect(
        ServerOrigin.tryParse('https://a.tld'),
        ServerOrigin.tryParse('https://a.tld/'),
      );
    });
  });

  group('mapDioException', () {
    RequestOptions request() =>
        RequestOptions(path: '/tracks', baseUrl: 'https://a.tld/api/v1');

    test('reads the contract code and request id from the envelope', () {
      final failure = mapDioException(
        DioException(
          requestOptions: request(),
          response: Response<dynamic>(
            requestOptions: request(),
            statusCode: 401,
            data: {
              'error': {
                'code': 'invalid_credentials',
                'message': 'Whatever the server says.',
                'details': {'reason': 'x'},
                'requestId': '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a0a',
              },
            },
          ),
        ),
      );

      expect(failure, isA<ServerFailure>());
      final server = failure as ServerFailure;
      expect(server.statusCode, 401);
      expect(server.code, Error2ErrorCode.invalidCredentials);
      expect(server.requestId, '0194d3f2-8f1a-7c3e-9b6d-2a4f5c8e1a0a');
      expect(server.details, {'reason': 'x'});
    });

    test('never shows the server message; copy comes from the code', () {
      final failure = mapDioException(
        DioException(
          requestOptions: request(),
          response: Response<dynamic>(
            requestOptions: request(),
            statusCode: 401,
            data: {
              'error': {
                'code': 'invalid_credentials',
                'message': 'Whatever.',
                'details': {},
              },
            },
          ),
        ),
      );
      expect(failure.message, 'Email or password is incorrect.');
      expect(failure.message, isNot(contains('Whatever')));
    });

    test(
      'treats an unknown code as an unreadable answer, not a crash (AC-03)',
      () {
        final failure = mapDioException(
          DioException(
            requestOptions: request(),
            response: Response<dynamic>(
              requestOptions: request(),
              statusCode: 418,
              data: {
                'error': {
                  'code': 'a_future_code',
                  'message': 'x',
                  'details': {},
                },
              },
            ),
          ),
        );
        expect(failure.code, isNull);
        expect(failure.message, 'The server returned an unreadable answer.');
      },
    );

    test(
      'maps a transport failure to a retryable network failure naming the host',
      () {
        final failure = mapDioException(
          DioException(
            requestOptions: request(),
            type: DioExceptionType.connectionError,
            message: 'refused',
          ),
        );
        expect(failure, isA<NetworkFailure>());
        expect((failure as NetworkFailure).host, 'a.tld');
        expect(failure.retryable, isTrue);
        expect(failure.message, 'Server unreachable. Retry.');
      },
    );

    test('offers a retry only for failures a retry can fix', () {
      ServerFailure failureFor(Error2ErrorCode code) =>
          ServerFailure(statusCode: 500, code: code);
      expect(failureFor(Error2ErrorCode.serviceUnavailable).retryable, isTrue);
      expect(failureFor(Error2ErrorCode.rateLimited).retryable, isTrue);
      expect(failureFor(Error2ErrorCode.notFound).retryable, isFalse);
      expect(failureFor(Error2ErrorCode.validationFailed).retryable, isFalse);
    });

    test('error copy stays inside the twelve-word budget', () {
      for (final code in Error2ErrorCode.values) {
        final words = failureCodeMessage(code).split(' ').length;
        expect(words, lessThanOrEqualTo(12), reason: '$code copy is too long');
      }
    });
  });
}

String failureCodeMessage(Error2ErrorCode code) =>
    (ServerFailure(statusCode: 400, code: code)).message;
