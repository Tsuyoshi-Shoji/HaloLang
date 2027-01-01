import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/device/domain/device_attestation.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/core/network/device_token_interceptor.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/features/feedback/data/feedback_consent_interceptor.dart';
import 'package:mocktail/mocktail.dart';

class _Gate extends Mock implements ExternalAiSendGate {}

class _Tokens extends Mock implements AccessTokenProvider {}

class _Adapter implements HttpClientAdapter {
  int requests = 0;
  bool expireFirst = false;

  @override
  void close({bool force = false}) {}

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests++;
    final expired = expireFirst && requests == 1;
    return ResponseBody.fromString(
      expired ? '{"error":{"code":"UNAUTHENTICATED"}}' : '{}',
      expired ? 401 : 200,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }
}

void main() {
  late _Gate gate;
  late _Adapter adapter;
  late ApiClient api;
  late int tokenRequests;
  late int revokeOn;
  late bool allowed;
  final cancelled = throwsA(
    isA<DioException>().having((e) => e.type, 'type', DioExceptionType.cancel),
  );

  setUp(() {
    tokenRequests = 0;
    revokeOn = 0;
    allowed = true;
    gate = _Gate();
    when(gate.allowsExternalSend).thenAnswer((_) async => allowed);
    final tokens = _Tokens();
    when(tokens.accessToken).thenAnswer((_) async {
      tokenRequests++;
      if (tokenRequests == revokeOn) allowed = false;
      return 'test-$tokenRequests';
    });
    adapter = _Adapter();
    final dio = Dio(BaseOptions(baseUrl: 'https://api.example.test'))
      ..httpClientAdapter = adapter;
    dio.interceptors
      ..add(DeviceTokenInterceptor(tokens, dio))
      ..add(FeedbackConsentInterceptor(gate));
    api = ApiClient(dio);
    addTearDown(() => dio.close(force: true));
  });

  for (final path in [
    '/v1/feedback/generate',
    '/v1/feedback/daily/chat',
    '/v1/feedback/daily/call',
  ]) {
    group(path, () {
      test('トークン取得中に撤回されたとき、送信しない', () async {
        revokeOn = 1;
        await expectLater(api.request('POST', path), cancelled);
        expect(adapter.requests, 0);
      });

      test('401 後の再認証中に撤回されたとき、再送しない', () async {
        adapter.expireFirst = true;
        revokeOn = 2;
        await expectLater(api.request('POST', path), cancelled);
        expect(tokenRequests, 2);
        expect(adapter.requests, 1);
      });

      test('同意を読み込めないとき、送信しない', () async {
        when(gate.allowsExternalSend).thenThrow(StateError('read failed'));
        await expectLater(api.request('POST', path), cancelled);
        expect(adapter.requests, 0);
      });

      test('同意が継続しているとき、再認証後も確認して送信する', () async {
        adapter.expireFirst = true;
        final response = await api.request('POST', path);
        expect(response.statusCode, 200);
        verify(gate.allowsExternalSend).called(2);
        expect(adapter.requests, 2);
      });
    });
  }

  test('撤回後の通話照会は妨げない', () async {
    allowed = false;
    final response = await api.request('GET', '/v1/calls/access');
    expect(response.statusCode, 200);
    verifyNever(gate.allowsExternalSend);
  });
}
