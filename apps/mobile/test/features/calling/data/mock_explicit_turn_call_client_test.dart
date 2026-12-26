import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/calling/data/mock_explicit_turn_call_client.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:mocktail/mocktail.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

class _Channel extends Mock implements WebSocketChannel {}

class _Sink extends Mock implements WebSocketSink {}

void main() {
  const request = RealtimeCallRequest(
    learningLanguage: LearningLanguage.ja,
    conversationMode: ConversationMode.daily,
    voiceType: CallVoiceType.female,
  );

  test('明示的確定まで入力を保持し検査済み応答だけを再生する', () async {
    final incoming = StreamController<Object?>();
    final channel = _Channel();
    final sink = _Sink();
    final sent = <Map<String, Object?>>[];
    when(() => channel.ready).thenAnswer((_) async {});
    when(() => channel.stream).thenAnswer((_) => incoming.stream);
    when(() => channel.sink).thenReturn(sink);
    when(() => sink.close()).thenAnswer((_) async {});
    when(() => sink.add(any())).thenAnswer((invocation) {
      final event =
          jsonDecode(invocation.positionalArguments.single as String)
              as Map<String, Object?>;
      sent.add(event);
      if (event['type'] == 'call.start') {
        incoming.add(jsonEncode({'type': 'call.connected'}));
      } else if (event['type'] == 'call.end') {
        incoming.add(
          jsonEncode({
            'type': 'call.ended',
            'stopConfirmed': false,
            'settlement': 'unknown',
          }),
        );
      }
    });
    final client = MockExplicitTurnCallClient(
      endpoint: Uri.parse('wss://localhost:8444/v1/mock/qwen-call'),
      connectSocket: (_) => channel,
    );
    final events = <RealtimeCallEvent>[];
    final subscription = client.events.listen(events.add);
    await client.connect(request);
    client.setTurnGuard(() => 1);
    client.resumeMicrophone();
    await client.sendAudio(Uint8List(32002));
    expect(
      sent.where((event) => event['type'] == 'input_audio.append'),
      hasLength(2),
    );
    client.prepareInputTurn();
    await client.finishInputTurn();
    expect(sent.last['type'], 'input_audio.commit');
    expect(sent.any((event) => event['type'] == 'input_audio.clear'), isFalse);
    incoming.add(jsonEncode({'type': 'call.input_stopped'}));
    incoming.add(
      jsonEncode({'type': 'call.transcript', 'role': 'user', 'text': '入力'}),
    );
    incoming.add(
      jsonEncode({
        'type': 'call.response',
        'audio': 'AQI=',
        'transcript': '応答',
      }),
    );
    await Future<void>.delayed(Duration.zero);
    expect(
      events.whereType<RealtimeCallTranscript>().map((item) => item.role),
      [RealtimeCallRole.user, RealtimeCallRole.assistant],
    );
    final audio = events.whereType<RealtimeCallAudioChunk>().single;
    expect(audio.bytes, [1, 2]);
    client.playbackFinished(audio.playbackId!);
    client.resumeMicrophone();
    expect(sent.last['type'], 'call.input.resume');
    await expectLater(
      client.close(),
      throwsA(
        isA<RealtimeCallException>().having(
          (error) => error.kind,
          'kind',
          RealtimeCallFailureKind.stopUnconfirmed,
        ),
      ),
    );
    await subscription.cancel();
    await incoming.close();
  });

  test('確定受付前に届く音声を拒否する', () async {
    final incoming = StreamController<Object?>();
    final channel = _Channel();
    final sink = _Sink();
    when(() => channel.ready).thenAnswer((_) async {});
    when(() => channel.stream).thenAnswer((_) => incoming.stream);
    when(() => channel.sink).thenReturn(sink);
    when(() => sink.close()).thenAnswer((_) async {});
    when(() => sink.add(any())).thenAnswer((_) {
      incoming.add(jsonEncode({'type': 'call.connected'}));
    });
    final client = MockExplicitTurnCallClient(
      endpoint: Uri.parse('wss://localhost/v1/mock/qwen-call'),
      connectSocket: (_) => channel,
    );
    final events = <RealtimeCallEvent>[];
    final subscription = client.events.listen(events.add);
    await client.connect(request);
    incoming.add(
      jsonEncode({
        'type': 'call.response',
        'audio': 'AQI=',
        'transcript': '応答',
      }),
    );
    await Future<void>.delayed(Duration.zero);
    expect(events.whereType<RealtimeCallAudioChunk>(), isEmpty);
    expect(
      events.whereType<RealtimeCallFailed>().last.kind,
      RealtimeCallFailureKind.protocol,
    );
    await expectLater(client.close(), throwsA(isA<RealtimeCallException>()));
    await subscription.cancel();
    await incoming.close();
  });

  test('再生後の重複応答は拒否し、失敗後の接続イベントでも復帰しない', () async {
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
      }
    });
    final client = MockExplicitTurnCallClient(
      endpoint: Uri.parse('wss://localhost/v1/mock/qwen-call'),
      connectSocket: (_) => channel,
    );
    final events = <RealtimeCallEvent>[];
    final subscription = client.events.listen(events.add);
    await client.connect(request);
    client.setTurnGuard(() => 1);
    client.resumeMicrophone();
    await client.sendAudio(Uint8List.fromList([1, 2]));
    client.prepareInputTurn();
    await client.finishInputTurn();
    incoming.add(jsonEncode({'type': 'call.input_stopped'}));
    const response = {
      'type': 'call.response',
      'audio': 'AQI=',
      'transcript': '応答',
    };
    incoming.add(jsonEncode(response));
    await Future<void>.delayed(Duration.zero);
    final audio = events.whereType<RealtimeCallAudioChunk>().single;
    client.playbackFinished(audio.playbackId!);
    incoming.add(jsonEncode(response));
    incoming.add(jsonEncode({'type': 'call.connected'}));
    await Future<void>.delayed(Duration.zero);
    expect(events.whereType<RealtimeCallAudioChunk>(), hasLength(1));
    expect(events.whereType<RealtimeCallConnected>(), hasLength(1));
    expect(
      events.whereType<RealtimeCallFailed>().single.kind,
      RealtimeCallFailureKind.protocol,
    );
    await expectLater(client.close(), throwsA(isA<RealtimeCallException>()));
    await subscription.cancel();
    await incoming.close();
  });

  test('終了要求後の遅延応答は再生せず終了通知を待つ', () async {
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
      }
    });
    final client = MockExplicitTurnCallClient(
      endpoint: Uri.parse('wss://localhost/v1/mock/qwen-call'),
      connectSocket: (_) => channel,
    );
    final events = <RealtimeCallEvent>[];
    final subscription = client.events.listen(events.add);
    await client.connect(request);
    client.setTurnGuard(() => 1);
    client.resumeMicrophone();
    await client.sendAudio(Uint8List.fromList([1, 2]));
    client.prepareInputTurn();
    await client.finishInputTurn();
    incoming.add(jsonEncode({'type': 'call.input_stopped'}));
    await Future<void>.delayed(Duration.zero);
    final closing = client.close();
    incoming.add(
      jsonEncode({
        'type': 'call.response',
        'audio': 'AQI=',
        'transcript': '応答',
      }),
    );
    incoming.add(
      jsonEncode({
        'type': 'call.ended',
        'stopConfirmed': false,
        'settlement': 'unknown',
      }),
    );
    await expectLater(
      closing,
      throwsA(
        isA<RealtimeCallException>().having(
          (error) => error.kind,
          'kind',
          RealtimeCallFailureKind.stopUnconfirmed,
        ),
      ),
    );
    await Future<void>.delayed(Duration.zero);
    expect(events.whereType<RealtimeCallAudioChunk>(), isEmpty);
    expect(events.whereType<RealtimeCallTranscript>(), isEmpty);
    await subscription.cancel();
    await incoming.close();
  });
}
