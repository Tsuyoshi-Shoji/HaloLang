import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/calling/application/call_start_coordinator.dart';
import 'package:halolang/features/calling/data/mock_call_start_permit_gateway.dart';
import 'package:halolang/features/calling/data/mock_explicit_turn_call_client.dart';
import 'package:halolang/features/calling/domain/call_start_permit.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:mocktail/mocktail.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

class _Channel extends Mock implements WebSocketChannel {}

class _Sink extends Mock implements WebSocketSink {}

class _Store implements PendingCallStartStore {
  String? value;
  @override
  Future<String?> read() async => value;
  @override
  Future<void> write(String value) async => this.value = value;
  @override
  Future<bool> clearIfMatches(String value) async => false;
}

// 単一 isolate のテスト用であり、実際の排他を保証しない。
class _Lock implements PendingCallStartLock {
  @override
  Future<T> runExclusive<T>(Future<T> Function() operation) => operation();
}

void main() {
  test('模擬開始前に保留し、接続断と再起動後に同じ通話の停止を要求する', () async {
    const permit = CallStartPermit(
      callId: '01234567-89ab-4cde-8123-456789abcdef',
      permit: 'mock-signed-permit',
      expiresAtMs: 200000,
    );
    const request = RealtimeCallRequest(
      learningLanguage: LearningLanguage.ja,
      conversationMode: ConversationMode.daily,
      voiceType: CallVoiceType.female,
    );
    final incoming = StreamController<Object?>();
    final channel = _Channel();
    final sink = _Sink();
    final store = _Store();
    final sent = <Map<String, Object?>>[];
    var issueCount = 0;
    final stops = <String>[];
    when(() => channel.ready).thenAnswer((_) async {});
    when(() => channel.stream).thenAnswer((_) => incoming.stream);
    when(() => channel.sink).thenReturn(sink);
    when(() => sink.close()).thenAnswer((_) async {});
    when(() => sink.add(any())).thenAnswer((invocation) {
      expect(store.value, isNotNull);
      sent.add(
        jsonDecode(invocation.positionalArguments.single as String)
            as Map<String, Object?>,
      );
      incoming.add(jsonEncode({'type': 'call.connected'}));
    });
    final client = MockExplicitTurnCallClient(
      endpoint: Uri.parse('wss://localhost/v1/mock/qwen-call'),
      connectSocket: (_) => channel,
    );
    final gateway = MockCallStartPermitGateway(
      client: client,
      issuePermit: () async {
        issueCount++;
        return permit;
      },
      lookup: (_) async => CallRecoveryStatus.inProgress,
      stop: (callId) async => stops.add(callId),
    );
    final coordinator = CallStartCoordinator(
      gateway,
      store,
      lock: _Lock(),
      clock: () => 1000,
    );
    expect(await coordinator.start(request), CallStartAttempt.pending);
    expect(sent.single['callId'], permit.callId);
    expect(sent.single['startPermit'], permit.permit);
    await incoming.close();
    final restarted = CallStartCoordinator(
      gateway,
      store,
      lock: _Lock(),
      clock: () => 999999,
    );
    expect(await restarted.checkPending(), CallStartAttempt.pending);
    expect(stops, [permit.callId]);
    expect(await restarted.start(request), CallStartAttempt.pending);
    expect(issueCount, 1);
    await expectLater(client.close(), throwsA(isA<RealtimeCallException>()));
  });

  test('開始送信の例外と停止要求の応答喪失後も同じ通話を保留する', () async {
    const permit = CallStartPermit(
      callId: '01234567-89ab-4cde-8123-456789abcdef',
      permit: 'mock-signed-permit',
      expiresAtMs: 200000,
    );
    const request = RealtimeCallRequest(
      learningLanguage: LearningLanguage.ja,
      conversationMode: ConversationMode.daily,
      voiceType: CallVoiceType.female,
    );
    final incoming = StreamController<Object?>();
    final channel = _Channel();
    final sink = _Sink();
    final store = _Store();
    var issues = 0;
    var stops = 0;
    when(() => channel.ready).thenAnswer((_) async {});
    when(() => channel.stream).thenAnswer((_) => incoming.stream);
    when(() => channel.sink).thenReturn(sink);
    when(() => sink.close()).thenAnswer((_) async {});
    when(() => sink.add(any())).thenAnswer((_) {
      throw StateError('send outcome unknown');
    });
    final client = MockExplicitTurnCallClient(
      endpoint: Uri.parse('wss://localhost/v1/mock/qwen-call'),
      connectSocket: (_) => channel,
    );
    final gateway = MockCallStartPermitGateway(
      client: client,
      issuePermit: () async {
        issues++;
        return permit;
      },
      lookup: (_) async => CallRecoveryStatus.inProgress,
      stop: (_) async {
        stops++;
        throw TimeoutException('stop outcome unknown');
      },
    );
    final first = CallStartCoordinator(
      gateway,
      store,
      lock: _Lock(),
      clock: () => 1000,
    );
    expect(await first.start(request), CallStartAttempt.pending);
    final saved = store.value;
    final restarted = CallStartCoordinator(
      gateway,
      store,
      lock: _Lock(),
      clock: () => 999999,
    );
    expect(await restarted.checkPending(), CallStartAttempt.pending);
    expect(await restarted.start(request), CallStartAttempt.pending);
    expect(store.value, saved);
    expect(stops, 1);
    expect(issues, 1);
    await incoming.close();
  });
}
