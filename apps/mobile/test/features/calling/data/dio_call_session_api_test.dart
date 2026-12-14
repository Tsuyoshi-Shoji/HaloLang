import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/features/calling/data/dio_call_session_api.dart';
import 'package:halolang/features/calling/domain/call_session_api.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:mocktail/mocktail.dart';

void main() {
  group('DioCallSessionApi', () {
    late _MockApiClient api;
    late DioCallSessionApi sessions;

    setUp(() {
      api = _MockApiClient();
      sessions = DioCallSessionApi(api);
    });

    test('認証付きでSDP offerを送り、期限付きsession answerを受け取る', () async {
      final expiresAt = DateTime.now()
          .toUtc()
          .add(const Duration(minutes: 5))
          .toIso8601String();
      when(
        () => api.request(
          'POST',
          '/v1/calls/sessions',
          data: any(named: 'data'),
          idempotencyKey: any(named: 'idempotencyKey'),
        ),
      ).thenAnswer(
        (_) async => _response(201, {
          'sessionId': 'call_123',
          'answerSdp': 'v=0\r\nanswer',
          'expiresAt': expiresAt,
        }),
      );

      final session = await sessions.create(
        request: const RealtimeCallRequest(
          learningLanguage: LearningLanguage.zh,
          conversationMode: ConversationMode.business,
          voiceType: CallVoiceType.female,
        ),
        offerSdp: 'v=0\r\noffer',
      );

      expect(session.id, 'call_123');
      expect(session.answerSdp, 'v=0\r\nanswer');
      expect(session.expiresAt, DateTime.parse(expiresAt).toUtc());
      final captured = verify(
        () => api.request(
          'POST',
          '/v1/calls/sessions',
          data: captureAny(named: 'data'),
          idempotencyKey: captureAny(named: 'idempotencyKey'),
        ),
      ).captured;
      expect(captured.first, {
        'learningLanguage': 'zh-Hans',
        'conversationMode': 'business',
        'voiceType': 'female',
        'offerSdp': 'v=0\r\noffer',
      });
      expect(captured.last, isA<String>());
    });

    test('非終了状態の応答を停止確認として扱わない', () async {
      when(
        () => api.request(
          'POST',
          '/v1/calls/sessions/call_123/end',
          data: any(named: 'data'),
          idempotencyKey: any(named: 'idempotencyKey'),
        ),
      ).thenAnswer((_) async => _response(202, {'state': 'ending'}));

      await expectLater(
        sessions.end('call_123'),
        throwsA(
          isA<RealtimeCallException>().having(
            (error) => error.kind,
            'kind',
            RealtimeCallFailureKind.stopUnconfirmed,
          ),
        ),
      );
    });

    test('終了理由が安全性検知の場合に識別する', () async {
      when(
        () => api.request(
          'GET',
          '/v1/calls/sessions/call_123',
          data: any(named: 'data'),
          idempotencyKey: any(named: 'idempotencyKey'),
        ),
      ).thenAnswer(
        (_) async =>
            _response(200, {'state': 'ended', 'endReason': 'moderation'}),
      );

      final status = await sessions.getStatus('call_123');

      expect(status.isEnded, isTrue);
      expect(status.endReason, CallSessionEndReason.moderation);
    });

    test('不正なsession IDをAPIへ送らない', () async {
      await expectLater(
        sessions.end('call/123'),
        throwsA(isA<RealtimeCallException>()),
      );
      verifyNever(
        () => api.request(
          any(),
          any(),
          data: any(named: 'data'),
          idempotencyKey: any(named: 'idempotencyKey'),
        ),
      );
    });
  });
}

class _MockApiClient extends Mock implements ApiClient {}

Response<Object?> _response(int statusCode, Object? data) => Response<Object?>(
  requestOptions: RequestOptions(path: '/'),
  statusCode: statusCode,
  data: data,
);
