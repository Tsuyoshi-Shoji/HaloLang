import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/features/chat/data/dio_ai_chat_client.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';
import 'package:halolang/features/chat/domain/chat_message.dart';
import 'package:mocktail/mocktail.dart';

class _Gate extends Mock implements ExternalAiSendGate {}

class _CommercialAuthorizer implements ChatRequestAuthorizer {
  @override
  Future<ChatAuthorization> authorize({
    required ChatCancellationSignal cancellation,
  }) async => const ChatAuthorization(accessToken: 'device-token');
}

class _CaptureAdapter implements HttpClientAdapter {
  _CaptureAdapter({this.error, this.stream});

  final StreamController<Uint8List>? stream;

  final ({int status, String code, int? retrySeconds})? error;
  late RequestOptions request;
  Object? payload;
  int sends = 0;

  @override
  void close({bool force = false}) {}

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    request = options;
    sends++;
    payload = jsonDecode(await utf8.decoder.bind(requestStream!).join());
    if (stream case final incoming?) {
      unawaited(cancelFuture?.then((_) => incoming.close()));
      return ResponseBody(incoming.stream, 200);
    }
    if (error case final failure?) {
      return ResponseBody.fromString(
        jsonEncode({
          'error': {'code': failure.code},
        }),
        failure.status,
        headers: {
          if (failure.retrySeconds case final seconds?)
            'retry-after': ['$seconds'],
        },
      );
    }
    return ResponseBody.fromString(
      'event: response.started\ndata: {"requestId":"request"}\n\n'
      'event: response.delta\ndata: {"text":"Hi!"}\n\n'
      'event: response.completed\ndata: {"requestId":"request","finishReason":"stop"}\n\n',
      200,
      headers: {
        Headers.contentTypeHeader: ['text/event-stream'],
      },
    );
  }
}

class _BlockingAuthorizer implements ChatRequestAuthorizer {
  final requestStarted = Completer<void>();
  final cancellationReceived = Completer<void>();

  @override
  Future<ChatAuthorization> authorize({
    required ChatCancellationSignal cancellation,
  }) async {
    requestStarted.complete();
    await cancellation.whenCancelled;
    cancellationReceived.complete();
    throw const ChatApiException(ChatFailureKind.interrupted);
  }
}

void main() {
  for (final permittedSends in [0, 1]) {
    test('認証後の同意確認で拒否された場合、送信回数は$permittedSends回に留まる', () async {
      final adapter = _CaptureAdapter(
        error: (status: 401, code: 'UNAUTHENTICATED', retrySeconds: null),
      );
      final dio = Dio(BaseOptions(baseUrl: 'https://example.test'))
        ..httpClientAdapter = adapter;
      final gate = _Gate();
      when(gate.allowsExternalSend).thenAnswer((_) async {
        if (permittedSends == 0) throw StateError('同意を読み取れません');
        return adapter.sends < permittedSends;
      });
      final client = DioAiChatClient(
        dio,
        _CommercialAuthorizer(),
        externalAiGate: gate,
      );
      await expectLater(
        client.generateResponse(_request).toList(),
        throwsA(
          isA<ChatApiException>().having(
            (error) => error.kind,
            'kind',
            ChatFailureKind.externalAiConsentRequired,
          ),
        ),
      );
      expect(adapter.sends, permittedSends);
    });
  }

  testWidgets('コメントだけが続いて生成が進まないとき、再送せずタイムアウトする', (tester) async {
    final incoming = StreamController<Uint8List>();
    final dio = Dio(BaseOptions(baseUrl: 'https://example.test'))
      ..httpClientAdapter = _CaptureAdapter(stream: incoming);
    final client = DioAiChatClient(dio, _CommercialAuthorizer());
    final result = expectLater(
      client.generateResponse(_request).toList(),
      throwsA(
        isA<ChatApiException>().having(
          (error) => error.kind,
          'kind',
          ChatFailureKind.timeout,
        ),
      ),
    );
    await tester.pump();
    incoming.add(
      utf8.encode('event: response.started\ndata: {"requestId":"request"}\n\n'),
    );
    await tester.pump();
    await tester.pump(const Duration(seconds: 45));
    incoming.add(utf8.encode(': keep-alive\n\n'));
    await tester.pump();
    await tester.pump(const Duration(seconds: 16));
    expect(incoming.hasListener, isFalse);
    await result;
  });

  for (final (status, code, retrySeconds, expectedKind) in [
    (429, 'FREE_MONTHLY_COST_LIMIT', 86400, ChatFailureKind.freeMonthlyBudget),
    (429, 'RATE_LIMITED', 60, ChatFailureKind.rateLimited),
    (429, 'USAGE_LIMITED', 60, ChatFailureKind.rateLimited),
    (503, 'FEATURE_PAUSED', null, ChatFailureKind.featureUnavailable),
    (503, 'CALL_CAPACITY', 60, ChatFailureKind.serviceUnavailable),
    (503, 'TEMPORARILY_UNAVAILABLE', null, ChatFailureKind.serviceUnavailable),
    (503, 'SERVICE_UNAVAILABLE', null, ChatFailureKind.serviceUnavailable),
  ]) {
    test('$code を月間枠・短時間制限・利用不可に区別する', () async {
      final dio = Dio(BaseOptions(baseUrl: 'https://example.test'))
        ..httpClientAdapter = _CaptureAdapter(
          error: (status: status, code: code, retrySeconds: retrySeconds),
        );
      final start = DateTime.now().toUtc();
      await expectLater(
        DioAiChatClient(dio, _CommercialAuthorizer())
            .generateResponse(
              const ChatGenerationRequest(
                requestId: 'request',
                conversationId: 'conversation',
                partnerId: 'en_male',
                learningLanguage: LearningLanguage.en,
                voiceType: 'male',
                conversationMode: ConversationMode.daily,
                messageId: 'message',
                messageText: 'Hello',
                history: [],
              ),
            )
            .toList(),
        throwsA(
          isA<ChatApiException>()
              .having((error) => error.kind, 'kind', expectedKind)
              .having(
                (error) => error.retryAt?.difference(start).inSeconds,
                'Retry-After',
                retrySeconds == null
                    ? isNull
                    : greaterThanOrEqualTo(retrySeconds),
              ),
        ),
      );
    });
  }

  test('API のステージを保持し、端末の履歴と端末トークンで SSE を受け取る', () async {
    final adapter = _CaptureAdapter();
    final dio = Dio(BaseOptions(baseUrl: 'https://example.test/api'))
      ..httpClientAdapter = adapter;
    final client = DioAiChatClient(dio, _CommercialAuthorizer());
    final events = await client
        .generateResponse(
          const ChatGenerationRequest(
            requestId: 'request',
            conversationId: 'conversation',
            partnerId: 'en_male',
            learningLanguage: LearningLanguage.en,
            voiceType: 'male',
            conversationMode: ConversationMode.daily,
            messageId: 'message',
            messageText: 'Hello',
            history: [
              ChatHistoryMessage(
                role: ChatMessageRole.assistant,
                text: 'Previous reply',
              ),
            ],
          ),
        )
        .toList();

    expect(
      adapter.request.uri.toString(),
      'https://example.test/api/v1/chat/responses',
    );
    expect(adapter.request.headers['Authorization'], 'Bearer device-token');
    expect(adapter.request.followRedirects, isFalse);
    expect(adapter.payload, containsPair('history', hasLength(1)));
    expect(events.whereType<ChatResponseDelta>().single.text, 'Hi!');
    expect(events.last, isA<ChatResponseCompleted>());
  });

  test('セッション取得中に購読をキャンセルすると認証処理も中断する', () async {
    final authorizer = _BlockingAuthorizer();
    final client = DioAiChatClient(
      Dio(BaseOptions(baseUrl: 'https://localhost:8443')),
      authorizer,
    );
    final subscription = client
        .generateResponse(
          const ChatGenerationRequest(
            requestId: '4e1b4b12-7d7f-4f4a-ae06-9b012f4e3d82',
            conversationId: '3a8b8b14-d6ed-4db4-bcf7-6dca3f96a570',
            partnerId: 'en_male',
            learningLanguage: LearningLanguage.en,
            voiceType: 'male',
            conversationMode: ConversationMode.daily,
            messageId: '00b63f09-59f9-4e52-bbdf-80be5edcf4b4',
            messageText: 'Hello.',
            history: [],
          ),
        )
        .listen((_) {});

    await authorizer.requestStarted.future;
    await subscription.cancel();

    await expectLater(authorizer.cancellationReceived.future, completes);
  });

  for (final (code, expectedCalls, succeeds) in [
    ('UNAUTHENTICATED', 2, true),
    ('ATTESTATION_REQUIRED', 1, false),
  ]) {
    test('401 $code のとき、トークンを無効化し UNAUTHENTICATED だけ1回再送する', () async {
      final adapter = _SequenceAdapter(succeeds ? [401, 200] : [401], code);
      final authorizer = _RotatingAuthorizer();
      final rejected = <String>[];
      final client = DioAiChatClient(
        Dio(BaseOptions(baseUrl: 'https://example.test'))
          ..httpClientAdapter = adapter,
        authorizer,
        onUnauthorized: rejected.add,
      );
      final events = client.generateResponse(_request).toList();
      if (succeeds) {
        expect((await events).last, isA<ChatResponseCompleted>());
        expect(adapter.authorizations, ['Bearer token-1', 'Bearer token-2']);
      } else {
        await expectLater(events, throwsA(isA<ChatApiException>()));
      }
      expect(adapter.authorizations, hasLength(expectedCalls));
      expect(rejected, ['token-1']);
    });
  }

  test('再送後も 401 なら、それ以上は再送しない', () async {
    final adapter = _SequenceAdapter([401, 401, 200], 'UNAUTHENTICATED');
    final client = DioAiChatClient(
      Dio(BaseOptions(baseUrl: 'https://example.test'))
        ..httpClientAdapter = adapter,
      _RotatingAuthorizer(),
    );
    await expectLater(
      client.generateResponse(_request).toList(),
      throwsA(
        isA<ChatApiException>().having(
          (error) => error.kind,
          'kind',
          ChatFailureKind.authentication,
        ),
      ),
    );
    expect(adapter.authorizations, hasLength(2));
  });
}

const _request = ChatGenerationRequest(
  requestId: 'request',
  conversationId: 'conversation',
  partnerId: 'en_male',
  learningLanguage: LearningLanguage.en,
  voiceType: 'male',
  conversationMode: ConversationMode.daily,
  messageId: 'message',
  messageText: 'Hello',
  history: [],
);

class _RotatingAuthorizer implements ChatRequestAuthorizer {
  int _count = 0;

  @override
  Future<ChatAuthorization> authorize({
    required ChatCancellationSignal cancellation,
  }) async => ChatAuthorization(accessToken: 'token-${++_count}');
}

class _SequenceAdapter implements HttpClientAdapter {
  _SequenceAdapter(this.statuses, this.code);

  final List<int> statuses;
  final String code;
  final authorizations = <Object?>[];

  @override
  void close({bool force = false}) {}

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final status = statuses[authorizations.length];
    authorizations.add(options.headers['Authorization']);
    if (status != 200) {
      return ResponseBody.fromString(
        jsonEncode({
          'error': {'code': code},
        }),
        status,
      );
    }
    return ResponseBody.fromString(
      'event: response.started\ndata: {"requestId":"request"}\n\n'
      'event: response.completed\ndata: {"requestId":"request","finishReason":"stop"}\n\n',
      200,
      headers: {
        Headers.contentTypeHeader: ['text/event-stream'],
      },
    );
  }
}
