import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/features/setting/data/dio_privacy_request_gateway.dart';
import 'package:halolang/features/setting/domain/privacy_request_gateway.dart';
import 'package:mocktail/mocktail.dart';

class _Api extends Mock implements ApiClient {}

Response<Object?> _response(int status, Object? body, {String? retryAfter}) =>
    Response<Object?>(
      requestOptions: RequestOptions(path: '/'),
      statusCode: status,
      data: body,
      headers: Headers.fromMap({
        if (retryAfter != null) 'retry-after': [retryAfter],
      }),
    );

void main() {
  late _Api api;
  late DioPrivacyRequestGateway gateway;

  setUp(() {
    api = _Api();
    gateway = DioPrivacyRequestGateway(api);
  });

  test('発行成功時、コードと期限を返す', () async {
    final code = 'x' * 43;
    when(
      () => api.request(
        'POST',
        '/v1/privacy-request-codes',
        data: any(named: 'data'),
      ),
    ).thenAnswer(
      (_) async =>
          _response(201, {'requestCode': code, 'expiresAt': 1800000000}),
    );
    final result = await gateway.issue();
    expect(result, isA<PrivacyRequestSuccess<PrivacyRequestCode>>());
    final success = result as PrivacyRequestSuccess<PrivacyRequestCode>;
    expect(success.value.code, code);
    expect(success.value.expiresAt.millisecondsSinceEpoch, 1800000000000);
  });

  test('発行制限時、再試行までの時間を返す', () async {
    when(
      () => api.request(
        'POST',
        '/v1/privacy-request-codes',
        data: any(named: 'data'),
      ),
    ).thenAnswer((_) async => _response(429, {}, retryAfter: '30'));
    final result = await gateway.issue();
    expect(result, isA<PrivacyRequestError<PrivacyRequestCode>>());
    final failure = result as PrivacyRequestError<PrivacyRequestCode>;
    expect(failure.failure, PrivacyRequestFailure.rateLimited);
    expect(failure.retryAfter, const Duration(seconds: 30));
  });

  test('次のJST日付までの最大再試行時間を受け付ける', () async {
    when(
      () => api.request(
        'POST',
        '/v1/privacy-request-codes',
        data: any(named: 'data'),
      ),
    ).thenAnswer((_) async => _response(429, {}, retryAfter: '86400'));

    final result = await gateway.issue();

    expect(result, isA<PrivacyRequestError<PrivacyRequestCode>>());
    final failure = result as PrivacyRequestError<PrivacyRequestCode>;
    expect(failure.failure, PrivacyRequestFailure.rateLimited);
    expect(failure.retryAfter, const Duration(seconds: 86400));
  });

  for (final retryAfter in ['0', '-1', '86401', 'invalid']) {
    test('契約外のRetry-After値 $retryAfter は待ち時間にしない', () async {
      when(
        () => api.request(
          'POST',
          '/v1/privacy-request-codes',
          data: any(named: 'data'),
        ),
      ).thenAnswer((_) async => _response(429, {}, retryAfter: retryAfter));

      final result = await gateway.issue();

      expect(result, isA<PrivacyRequestError<PrivacyRequestCode>>());
      final failure = result as PrivacyRequestError<PrivacyRequestCode>;
      expect(failure.failure, PrivacyRequestFailure.rateLimited);
      expect(failure.retryAfter, isNull);
    });
  }

  test('発行応答に未知キーが含まれる場合は成功扱いしない', () async {
    when(
      () => api.request(
        'POST',
        '/v1/privacy-request-codes',
        data: any(named: 'data'),
      ),
    ).thenAnswer(
      (_) async => _response(201, {
        'requestCode': 'x' * 43,
        'expiresAt': 1800000000,
        'unexpected': true,
      }),
    );
    final result = await gateway.issue();
    expect(result, isA<PrivacyRequestError<PrivacyRequestCode>>());
    expect(
      (result as PrivacyRequestError<PrivacyRequestCode>).failure,
      PrivacyRequestFailure.unavailable,
    );
  });

  test('確認時、冪等キーと受付番号を要求本文とともに送る', () async {
    when(
      () => api.request(
        'POST',
        '/v1/privacy-request-confirmations',
        idempotencyKey: 'key',
        data: any(named: 'data'),
      ),
    ).thenAnswer((_) async => _response(200, {'status': 'confirmed'}));
    final result = await gateway.confirm(
      caseNumber: 'case',
      requestCode: 'code',
      idempotencyKey: 'key',
    );
    expect(result, isA<PrivacyRequestSuccess<void>>());
    verify(
      () => api.request(
        'POST',
        '/v1/privacy-request-confirmations',
        idempotencyKey: 'key',
        data: {'caseNumber': 'case', 'requestCode': 'code'},
      ),
    ).called(1);
  });

  test('確認応答に未知キーが含まれる場合は成功扱いしない', () async {
    when(
      () => api.request(
        'POST',
        '/v1/privacy-request-confirmations',
        idempotencyKey: 'key',
        data: any(named: 'data'),
      ),
    ).thenAnswer(
      (_) async => _response(200, {'status': 'confirmed', 'unexpected': true}),
    );
    final result = await gateway.confirm(
      caseNumber: 'case',
      requestCode: 'code',
      idempotencyKey: 'key',
    );
    expect(result, isA<PrivacyRequestError<void>>());
    expect(
      (result as PrivacyRequestError<void>).failure,
      PrivacyRequestFailure.unavailable,
    );
  });
}
