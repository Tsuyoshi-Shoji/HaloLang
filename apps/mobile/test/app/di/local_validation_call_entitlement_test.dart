import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/app/di/local_validation_call_entitlement.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:mocktail/mocktail.dart';

class _MockApiClient extends Mock implements ApiClient {}

void main() {
  late _MockApiClient api;
  late LocalValidationCallEntitlement entitlement;

  setUp(() {
    api = _MockApiClient();
    entitlement = LocalValidationCallEntitlement(api);
  });

  test('配布用通話は専用経路で明示的に許可された場合だけ利用できる', () async {
    for (final allowed in [false, true]) {
      when(() => api.request('GET', '/v1/calls/access')).thenAnswer(
        (_) async => Response<Object?>(
          requestOptions: RequestOptions(),
          statusCode: 200,
          data: {'allowed': allowed},
        ),
      );
      final result = await ClosedTestCallEntitlement(api).fetchPlan();
      expect(result is Success<Plan>, allowed);
    }
  });

  test('サーバーが許可したとき、通話用の利用権を返す', () async {
    when(() => api.request('GET', '/v1/validation/call-access')).thenAnswer(
      (_) async => Response<Object?>(
        requestOptions: RequestOptions(),
        statusCode: 200,
        data: {'allowed': true},
      ),
    );
    final result = await entitlement.fetchPlan();
    expect(result, isA<Success<Plan>>());
    expect((result as Success<Plan>).value, Plan.premium);
  });

  test('サーバーが拒否したとき、利用権を返さない', () async {
    when(() => api.request('GET', '/v1/validation/call-access')).thenAnswer(
      (_) async => Response<Object?>(
        requestOptions: RequestOptions(),
        statusCode: 403,
        data: {'allowed': true},
      ),
    );
    expect(await entitlement.fetchPlan(), isA<Failure<Plan>>());
  });

  test('認証できないとき、利用権を返さない', () async {
    when(
      () => api.request('GET', '/v1/validation/call-access'),
    ).thenThrow(ApiAuthFailure.unavailable);
    expect(await entitlement.fetchPlan(), isA<Failure<Plan>>());
  });

  test('振り返り専用の許可を確認したとき、チャット用の利用権を返す', () async {
    when(
      () => api.request('GET', '/v1/validation/chat-feedback-access'),
    ).thenAnswer(
      (_) async => Response<Object?>(
        requestOptions: RequestOptions(),
        statusCode: 200,
        data: {'allowed': true},
      ),
    );
    final result = await LocalValidationFeedbackEntitlement(api).fetchPlan();
    expect(result, isA<Success<Plan>>());
    expect((result as Success<Plan>).value, Plan.standard);
  });

  test('振り返り専用の許可がないとき、利用権を返さない', () async {
    when(
      () => api.request('GET', '/v1/validation/chat-feedback-access'),
    ).thenThrow(ApiAuthFailure.unavailable);
    final result = await LocalValidationFeedbackEntitlement(api).fetchPlan();
    expect(result, isA<Failure<Plan>>());
  });
}
