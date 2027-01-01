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

class _TokenProvider implements AccessTokenProvider {
  @override
  Future<String> accessToken() async => 'test-token';

  @override
  void invalidate(String token) {}
}

const _socketErrorMarker = '__socketError';

void main() {
  final cases = <String, List<Map<String, Object?>>>{
    '重複した接続通知': [
      {'type': 'call.connected'},
      {'type': 'call.input_stopped'},
      {'type': 'call.response', 'audio': 'AQI=', 'transcript': '遅延応答'},
    ],
    '未承認の生音声': [
      {'type': 'call.audio', 'audio': 'AQI='},
      {'type': 'call.input_stopped'},
      {'type': 'call.response', 'audio': 'AQI=', 'transcript': '遅延応答'},
    ],
    '単独の AI 字幕': [
      {'type': 'call.transcript', 'role': 'assistant', 'text': '未承認'},
      {'type': 'call.input_stopped'},
      {'type': 'call.response', 'audio': 'AQI=', 'transcript': '遅延応答'},
    ],
    '安全性検査エラー後の応答': [
      {'type': 'call.input_stopped'},
      {'type': 'call.error', 'code': 'SAFETY_CHECK_UNAVAILABLE'},
      {'type': 'call.response', 'audio': 'AQI=', 'transcript': '遅延応答'},
    ],
    '安全性拒否後の応答': [
      {'type': 'call.input_stopped'},
      {'type': 'call.safety_blocked'},
      {'type': 'call.response', 'audio': 'AQI=', 'transcript': '遅延応答'},
    ],
    '権利失効後の応答': [
      {'type': 'call.input_stopped'},
      {'type': 'call.error', 'code': 'CALL_NOT_AUTHORIZED'},
      {'type': 'call.response', 'audio': 'AQI=', 'transcript': '遅延応答'},
    ],
    'サーバー停止後の応答': [
      {'type': 'call.input_stopped'},
      {'type': 'call.error', 'code': 'SERVICE_UNAVAILABLE'},
      {'type': 'call.response', 'audio': 'AQI=', 'transcript': '遅延応答'},
    ],
    '入力確定前の応答': [
      {'type': 'call.response', 'audio': 'AQI=', 'transcript': '先行応答'},
      {'type': 'call.input_stopped'},
      {'type': 'call.response', 'audio': 'AQI=', 'transcript': '遅延応答'},
    ],
    '切断後の応答': [
      {'type': 'call.input_stopped'},
      {_socketErrorMarker: true},
      {'type': 'call.response', 'audio': 'AQI=', 'transcript': '遅延応答'},
    ],
  };
  for (final entry in cases.entries) {
    test('${entry.key}を再生・表示せず停止確認は受け付ける', () async {
      final incoming = StreamController<Object?>();
      final channel = _Channel();
      final sink = _Sink();
      final sent = <String>[];
      when(() => channel.ready).thenAnswer((_) async {});
      when(() => channel.stream).thenAnswer((_) => incoming.stream);
      when(() => channel.sink).thenReturn(sink);
      when(() => sink.close()).thenAnswer((_) async {});
      when(() => sink.add(any())).thenAnswer((invocation) {
        final message =
            jsonDecode(invocation.positionalArguments.single as String)
                as Map<String, Object?>;
        sent.add(message['type'] as String);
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
      for (final message in entry.value) {
        if (message.containsKey(_socketErrorMarker)) {
          incoming.addError(StateError('socket closed'));
        } else {
          incoming.add(jsonEncode(message));
        }
      }
      await Future<void>.delayed(Duration.zero);
      expect(events.whereType<RealtimeCallAudioChunk>(), isEmpty);
      expect(events.whereType<RealtimeCallTranscript>(), isEmpty);
      expect(events.whereType<RealtimeCallFailed>(), isNotEmpty);
      client.setTurnGuard(() => 1);
      client.resumeMicrophone();
      await client.sendAudio(Uint8List.fromList([1, 2]));
      expect(sent, ['call.start']);
      await client.close().timeout(const Duration(seconds: 1));
      await subscription.cancel();
      await incoming.close();
    });
  }

  test('同一ターンの重複応答は二度目の音声や字幕を出さない', () async {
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
    incoming.add(jsonEncode({'type': 'call.input_stopped'}));
    incoming.add(
      jsonEncode({
        'type': 'call.response',
        'audio': 'AQI=',
        'transcript': '一回目',
      }),
    );
    incoming.add(
      jsonEncode({
        'type': 'call.response',
        'audio': 'AQI=',
        'transcript': '二回目',
      }),
    );
    await Future<void>.delayed(Duration.zero);
    expect(events.whereType<RealtimeCallAudioChunk>(), hasLength(1));
    expect(
      events.whereType<RealtimeCallTranscript>().map((event) => event.text),
      ['一回目'],
    );
    expect(events.whereType<RealtimeCallFailed>(), hasLength(1));
    await client.close().timeout(const Duration(seconds: 1));
    await subscription.cancel();
    await incoming.close();
  });
}
