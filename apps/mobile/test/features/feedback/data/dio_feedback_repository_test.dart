import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/features/feedback/data/dio_feedback_repository.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';
import 'package:mocktail/mocktail.dart';

class _Api extends Mock implements ApiClient {}

class _Gate implements ExternalAiSendGate {
  _Gate(this.result);

  final Future<bool> Function() result;

  @override
  Future<bool> allowsExternalSend() => result();
}

void main() {
  late _Api api;

  setUp(() {
    api = _Api();
    when(() => api.request(any(), any(), data: any(named: 'data'))).thenAnswer(
      (_) async => Response(
        requestOptions: RequestOptions(path: '/v1/feedback/generate'),
        statusCode: 503,
      ),
    );
  });

  Future<void> generate(
    DioFeedbackRepository repository, {
    bool forCall = false,
  }) => repository.generateFromMessages(
    path: forCall ? '/v1/feedback/daily/call' : '/v1/feedback/generate',
    learningLanguage: LearningLanguage.ko,
    conversationMode: ConversationMode.daily,
    messages: const ['첫 번째', '두 번째', '세 번째'],
    date: forCall ? DateTime(2026, 12, 25) : null,
    forCall: forCall,
  );

  group('外部AI同意の送信前確認', () {
    final denied = <String, Future<bool> Function()>{
      '未同意': () async => false,
      '同意の読み込みで例外': () async => throw StateError('read failed'),
    };
    for (final entry in denied.entries) {
      for (final forCall in [false, true]) {
        test('${entry.key}のとき、${forCall ? '通話' : '会話'}の振り返りを外部へ送らない', () async {
          final repository = DioFeedbackRepository(
            api,
            externalAiGate: _Gate(entry.value),
          );

          await expectLater(
            generate(repository, forCall: forCall),
            throwsA(FeedbackFailure.unavailable),
          );
          verifyNever(
            () => api.request(any(), any(), data: any(named: 'data')),
          );
        });
      }
    }

    test('同意済みのときだけ API へ送る', () async {
      final repository = DioFeedbackRepository(
        api,
        externalAiGate: _Gate(() async => true),
      );

      await expectLater(
        generate(repository),
        throwsA(FeedbackFailure.unavailable),
      );
      verify(
        () => api.request(
          'POST',
          '/v1/feedback/generate',
          data: any(named: 'data'),
        ),
      ).called(1);
    });

    test('素材不足は同意確認より前に端末内で判定する', () async {
      var asked = false;
      final repository = DioFeedbackRepository(
        api,
        externalAiGate: _Gate(() async {
          asked = true;
          return false;
        }),
      );

      await expectLater(
        repository.generateFromMessages(
          path: '/v1/feedback/generate',
          learningLanguage: LearningLanguage.ja,
          conversationMode: ConversationMode.daily,
          messages: const ['一つだけ'],
        ),
        throwsA(FeedbackFailure.insufficientMaterial),
      );
      expect(asked, isFalse);
      verifyNever(() => api.request(any(), any(), data: any(named: 'data')));
    });
  });
}
