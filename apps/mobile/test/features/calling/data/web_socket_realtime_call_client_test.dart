import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/device/domain/device_attestation.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/calling/data/web_socket_realtime_call_client.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:mocktail/mocktail.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

class _Channel extends Mock implements WebSocketChannel {}

class _Sink extends Mock implements WebSocketSink {}

class _DelayedProvider extends Mock implements AccessTokenProvider {}

class _TokenProvider implements AccessTokenProvider {
  @override
  Future<String> accessToken() async => 'test-token';

  @override
  void invalidate(String token) {}
}

void main() {
  const request = RealtimeCallRequest(
    learningLanguage: LearningLanguage.en,
    conversationMode: ConversationMode.daily,
    voiceType: CallVoiceType.male,
  );
  for (final url in [
    'ws://example.test',
    'wss://example.test?invalid',
    'wss://user@example.test',
  ]) {
    test('不正な通話接続先 $url を認証前に拒否する', () {
      expect(
        () => WebSocketRealtimeCallClient(
          endpoint: Uri.parse(url),
          authorizer: _TokenProvider(),
          localCaBase64: '',
        ),
        throwsArgumentError,
      );
    });
  }

  test('認証中の終了後に古い認証が完了しても新しい接続を妨げない', () async {
    final tokens = _DelayedProvider();
    final first = Completer<String>();
    final second = Completer<String>();
    when(tokens.accessToken).thenAnswer((_) => first.future);
    var attempts = 0;
    final client = WebSocketRealtimeCallClient(
      endpoint: Uri.parse('wss://localhost:8444/v1/validation/qwen-call'),
      authorizer: tokens,
      localCaBase64: '',
      socketConnector: (_, {required localCaBase64}) {
        attempts++;
        throw StateError('接続不可');
      },
    );
    final stale = expectLater(
      client.connect(request),
      throwsA(isA<RealtimeCallException>()),
    );
    await client.close();
    when(tokens.accessToken).thenAnswer((_) => second.future);
    final current = expectLater(
      client.connect(request),
      throwsA(isA<RealtimeCallException>()),
    );
    first.complete('first');
    await stale;
    expect(attempts, 0);
    second.complete('second');
    await current;
    expect(attempts, 1);
  });

  for (final (code, expected) in [
    ('RATE_LIMITED', RealtimeCallFailureKind.rateLimited),
    ('CALL_BUSY', RealtimeCallFailureKind.callCapacity),
    ('FEATURE_PAUSED', RealtimeCallFailureKind.featurePaused),
    ('UNAUTHENTICATED', RealtimeCallFailureKind.sessionExpired),
    ('CALL_MONTHLY_COST_LIMIT', RealtimeCallFailureKind.monthlyCostLimit),
  ]) {
    test('接続時の $code を区別し、認証失効時だけトークンを破棄する', () async {
      final tokens = _DelayedProvider();
      when(tokens.accessToken).thenAnswer((_) async => 'test-token');
      final incoming = StreamController<Object?>();
      final channel = _Channel();
      final sink = _Sink();
      when(() => channel.ready).thenAnswer((_) async {});
      when(() => channel.stream).thenAnswer((_) => incoming.stream);
      when(() => channel.sink).thenReturn(sink);
      when(() => sink.close()).thenAnswer((_) async {});
      when(() => sink.add(any())).thenAnswer((_) {
        incoming.add(jsonEncode({'type': 'call.error', 'code': code}));
      });
      final client = WebSocketRealtimeCallClient(
        endpoint: Uri.parse('wss://localhost:8444/v1/validation/qwen-call'),
        authorizer: tokens,
        localCaBase64: '',
        socketConnector: (_, {required localCaBase64}) => channel,
      );
      await expectLater(
        client.connect(request),
        throwsA(
          isA<RealtimeCallException>().having(
            (error) => error.kind,
            'kind',
            expected,
          ),
        ),
      );
      if (code == 'UNAUTHENTICATED') {
        verify(() => tokens.invalidate('test-token')).called(1);
      } else {
        verifyNever(() => tokens.invalidate(any()));
      }
      verify(() => sink.add(any())).called(1);
      await incoming.close();
    });
  }

  for (final failure in ['切断', '受信エラー', '送信エラー']) {
    test('終了通知前の$failureでは停止を確認済みとしない', () async {
      final incoming = StreamController<Object?>();
      final channel = _Channel();
      final sink = _Sink();
      when(() => channel.ready).thenAnswer((_) async {});
      when(() => channel.stream).thenAnswer((_) => incoming.stream);
      when(() => channel.sink).thenReturn(sink);
      when(() => sink.close()).thenAnswer((_) async {});
      when(() => sink.add(any())).thenAnswer((invocation) {
        final message =
            jsonDecode(invocation.positionalArguments.single as String)
                as Map<String, Object?>;
        if (message['type'] == 'call.start') {
          incoming.add(jsonEncode({'type': 'call.connected'}));
        } else if (failure == '切断') {
          unawaited(incoming.close());
        } else if (failure == '受信エラー') {
          incoming.addError(StateError('受信失敗'));
        } else {
          throw StateError('送信失敗');
        }
      });
      final client = WebSocketRealtimeCallClient(
        endpoint: Uri.parse('wss://localhost:8444/v1/validation/qwen-call'),
        authorizer: _TokenProvider(),
        localCaBase64: '',
        socketConnector: (_, {required localCaBase64}) => channel,
      );
      final events = <RealtimeCallEvent>[];
      final subscription = client.events.listen(events.add);
      await client.connect(
        const RealtimeCallRequest(
          learningLanguage: LearningLanguage.en,
          conversationMode: ConversationMode.daily,
          voiceType: CallVoiceType.male,
        ),
      );
      await expectLater(
        client.close().timeout(const Duration(seconds: 1)),
        throwsA(
          isA<RealtimeCallException>().having(
            (error) => error.kind,
            'kind',
            RealtimeCallFailureKind.stopUnconfirmed,
          ),
        ),
      );
      await Future<void>.delayed(Duration.zero);
      expect(
        events.whereType<RealtimeCallFailed>().map((event) => event.kind),
        contains(RealtimeCallFailureKind.stopUnconfirmed),
      );
      verify(() => sink.close()).called(1);
      await subscription.cancel();
      if (!incoming.isClosed) await incoming.close();
    });
  }

  for (final transcriptProvided in [true, false]) {
    test('振り返り無効時は受信した発話だけを履歴イベントにする（発話あり: $transcriptProvided）', () async {
      final incoming = StreamController<Object?>();
      final channel = _Channel();
      final sink = _Sink();
      final sent = <Map<String, Object?>>[];
      when(() => channel.ready).thenAnswer((_) async {});
      when(() => channel.stream).thenAnswer((_) => incoming.stream);
      when(() => channel.sink).thenReturn(sink);
      when(() => sink.close()).thenAnswer((_) async {});
      when(() => sink.add(any())).thenAnswer((invocation) {
        final message =
            jsonDecode(invocation.positionalArguments.single as String)
                as Map<String, Object?>;
        sent.add(message);
        if (message['type'] == 'call.start') {
          incoming.add(jsonEncode({'type': 'call.connected'}));
        } else if (message['type'] == 'call.end') {
          incoming.add(jsonEncode({'type': 'call.ended'}));
        }
      });
      final client = WebSocketRealtimeCallClient(
        endpoint: Uri.parse('wss://localhost:8444/v1/validation/qwen-call'),
        authorizer: _TokenProvider(),
        localCaBase64: '',
        socketConnector: (_, {required localCaBase64}) => channel,
      );
      final events = <RealtimeCallEvent>[];
      final subscription = client.events.listen(events.add);
      await client.connect(
        const RealtimeCallRequest(
          learningLanguage: LearningLanguage.en,
          conversationMode: ConversationMode.daily,
          voiceType: CallVoiceType.male,
        ),
      );
      expect(sent.single['collectFeedback'], isFalse);
      incoming.add(jsonEncode({'type': 'call.input_stopped'}));
      if (transcriptProvided) {
        incoming.add(
          jsonEncode({
            'type': 'call.transcript',
            'role': 'user',
            'text': 'test utterance',
          }),
        );
      }
      incoming.add(
        jsonEncode({
          'type': 'call.response',
          'audio': 'AQI=',
          'transcript': 'test response',
        }),
      );
      await Future<void>.delayed(Duration.zero);
      final transcripts = events.whereType<RealtimeCallTranscript>().toList();
      expect(transcripts.map((event) => (event.role, event.text)), [
        if (transcriptProvided) (RealtimeCallRole.user, 'test utterance'),
        (RealtimeCallRole.assistant, 'test response'),
      ]);
      expect(sent.map((message) => message['type']), ['call.start']);
      await client.close();
      await subscription.cancel();
      await incoming.close();
    });
  }

  test('発話を自動検出し再生終了まで次の音声を送らず、ミュートでは確定しない', () async {
    final incoming = StreamController<Object?>();
    final channel = _Channel();
    final sink = _Sink();
    final sent = <Map<String, Object?>>[];
    when(() => channel.ready).thenAnswer((_) async {});
    when(() => channel.stream).thenAnswer((_) => incoming.stream);
    when(() => channel.sink).thenReturn(sink);
    when(() => sink.close()).thenAnswer((_) async {});
    when(() => sink.add(any())).thenAnswer((invocation) {
      final message =
          jsonDecode(invocation.positionalArguments.single as String)
              as Map<String, Object?>;
      sent.add(message);
      if (message['type'] == 'call.start') {
        incoming.add(jsonEncode({'type': 'call.connected'}));
      } else if (message['type'] == 'call.end') {
        incoming.add(jsonEncode({'type': 'call.ended'}));
      }
    });
    final client = WebSocketRealtimeCallClient(
      endpoint: Uri.parse('wss://localhost:8444/v1/validation/qwen-call'),
      authorizer: _TokenProvider(),
      localCaBase64: '',
      socketConnector: (_, {required localCaBase64}) => channel,
    );
    await client.connect(
      const RealtimeCallRequest(
        learningLanguage: LearningLanguage.en,
        conversationMode: ConversationMode.daily,
        voiceType: CallVoiceType.male,
        collectFeedback: true,
      ),
    );
    expect(sent.first['collectFeedback'], isTrue);
    var microphoneAllowed = true;
    client.setTurnGuard(() => microphoneAllowed ? 1 : null);
    client.resumeMicrophone();
    final events = <RealtimeCallEvent>[];
    final subscription = client.events.listen(events.add);
    incoming.add(
      jsonEncode({
        'type': 'call.transcript',
        'role': 'user',
        'text': 'A test utterance',
      }),
    );
    await Future<void>.delayed(Duration.zero);
    expect(
      events.whereType<RealtimeCallTranscript>().single.role,
      RealtimeCallRole.user,
    );
    await client.sendAudio(Uint8List.fromList([1, 2, 3, 4]));
    expect(sent[1], {'type': 'input_audio.append', 'audio': 'AQIDBA=='});
    incoming.add(jsonEncode({'type': 'call.input_stopped'}));
    await Future<void>.delayed(Duration.zero);
    await client.sendAudio(Uint8List.fromList([1, 2]));
    expect(sent.length, 2);
    incoming.add(jsonEncode({'type': 'call.response', 'audio': 'AQI='}));
    await Future<void>.delayed(Duration.zero);
    final audio = events.whereType<RealtimeCallAudioChunk>().single;
    client.playbackStarted(audio.playbackId!);
    await client.sendAudio(Uint8List.fromList([1, 2]));
    expect(sent.length, 2);
    client.playbackFinished(audio.playbackId!);
    await Future<void>.delayed(const Duration(milliseconds: 450));
    expect(sent[2], {'type': 'call.input.resume'});
    await client.sendAudio(Uint8List.fromList([1, 2]));
    expect(sent[3]['type'], 'input_audio.append');
    microphoneAllowed = false;
    await client.resetMicrophone();
    expect(sent[4], {'type': 'input_audio.clear'});
    await client.sendAudio(Uint8List.fromList([1, 2]));
    expect(sent.length, 5);
    await client.close();
    await subscription.cancel();
    await incoming.close();
  });
}
