import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/app/di/dependencies.dart';
import 'package:halolang/app/di/local_stores.dart';
import 'package:halolang/core/device/domain/device_attestation.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/core/storage/settings_store.dart';
import 'package:halolang/features/calling/data/web_socket_realtime_call_client.dart';
import 'package:halolang/features/calling/domain/call_start_permit.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:halolang/features/chat/data/in_memory_chat_session_repository.dart';
import 'package:halolang/features/terms/presentation/bloc/external_ai_consent_cubit.dart';
import 'package:mocktail/mocktail.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

class _Api extends Mock implements ApiClient {}

class _Tokens extends Mock implements AccessTokenProvider {}

class _Socket extends Mock implements WebSocketChannel {}

class _Sink extends Mock implements WebSocketSink {}

class _Settings extends Mock implements SettingsStore {}

class _Pending implements PendingCallStartLock, PendingCallStartStore {
  String? record;
  Future<void> Function()? beforeUnlock;
  @override
  Future<T> runExclusive<T>(Future<T> Function() operation) async {
    final result = await operation();
    if (record != null) await beforeUnlock?.call();
    return result;
  }

  @override
  Future<String?> read() async => record;
  @override
  Future<void> write(String value) async => record = value;
  @override
  Future<bool> clearIfMatches(String value) async {
    if (record != value) return false;
    record = null;
    return true;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const request = RealtimeCallRequest(
    learningLanguage: LearningLanguage.zh,
    conversationMode: ConversationMode.business,
    voiceType: CallVoiceType.female,
  );
  const callId = '01234567-89ab-4cde-8123-456789abcdef';
  const path = '/v1/calls/start-permits';
  const endpoint = 'wss://relay.example.test/v1/calls/qwen';
  late _Api api;
  late _Tokens tokens;
  late _Pending pending;
  late ClosedTestCallClient client;
  late List<Map<String, Object?>> sent;
  late int expires;
  late int checks;
  late int sockets;
  late String recovery;
  late int revokeAt;
  late int permitStatus;
  late bool allowed;
  late Future<void> Function()? beforeCheck;
  late StreamController<Object?> incoming;

  Response<Object?> response(Object data, {int status = 200}) =>
      Response<Object?>(
        requestOptions: RequestOptions(),
        statusCode: status,
        data: data,
      );

  ClosedTestCallClient build(String url) => ClosedTestCallClient(
    endpoint: Uri.parse(url),
    api: api,
    authorizer: tokens,
    lock: pending,
    store: pending,
    canStart: () async {
      await beforeCheck?.call();
      return ++checks < revokeAt;
    },
    canContinue: () => allowed,
    socketConnector: (_, {required localCaBase64}) {
      sockets++;
      expect(localCaBase64, isEmpty);
      expect(pending.record, isNotNull);
      incoming = StreamController<Object?>();
      final channel = _Socket();
      final sink = _Sink();
      when(() => channel.ready).thenAnswer((_) async {});
      when(() => channel.stream).thenAnswer((_) => incoming.stream);
      when(() => channel.sink).thenReturn(sink);
      when(() => sink.close()).thenAnswer((_) => incoming.close());
      when(() => sink.add(any())).thenAnswer((invocation) {
        final message =
            jsonDecode(invocation.positionalArguments.single as String)
                as Map<String, Object?>;
        sent.add(message);
        if (message['type'] == 'call.start') {
          incoming.add('{"type":"call.connected"}');
        } else if (message['type'] == 'call.end') {
          incoming.add('{"type":"call.ended"}');
        }
      });
      return channel;
    },
  );
  setUp(() {
    api = _Api();
    tokens = _Tokens();
    pending = _Pending();
    sent = [];
    sockets = 0;
    checks = 0;
    permitStatus = 200;
    allowed = true;
    beforeCheck = null;
    revokeAt = 100;
    recovery = 'unknown';
    expires = DateTime.now().millisecondsSinceEpoch + 60000;
    when(tokens.accessToken).thenAnswer((_) async => 'test-token');
    when(() => api.request('POST', path, data: any(named: 'data'))).thenAnswer(
      (_) async => response({
        'callId': callId,
        'startPermit': 'opaque-permit',
        'expiresAtMs': expires,
      }, status: permitStatus),
    );
    when(
      () => api.request('GET', '/v1/calls/$callId/status'),
    ).thenAnswer((_) async => response({'status': recovery}));
    when(
      () => api.request(
        'POST',
        '/v1/calls/$callId/stop',
        data: any(named: 'data'),
      ),
    ).thenAnswer((_) async => response({'status': 'stoppedAndSettled'}));
    client = build(endpoint);
  });

  test('配布経路にローカルホスト・開発経路・クエリを混在させない', () {
    for (final url in [
      'wss://localhost/v1/calls/qwen',
      'wss://10.0.2.2/v1/calls/qwen',
      'wss://relay.example.test/v1/validation/qwen-call',
      '$endpoint?key=value',
    ]) {
      expect(() => build(url), throwsArgumentError);
    }
  });

  test('音声を上限ごとに分割し、通話中の同意撤回後は送信も再生もしない', () async {
    final events = <RealtimeCallEvent>[];
    final subscription = client.events.listen(events.add);
    await client.connect(request);
    client.setTurnGuard(() => 1);
    client.resumeMicrophone();
    await client.sendAudio(Uint8List(32002));
    expect(
      sent
          .skip(1)
          .map((message) => base64Decode(message['audio'] as String).length),
      [32000, 2],
    );
    allowed = false;
    await client.sendAudio(Uint8List(4));
    incoming.add('{"type":"call.input_stopped"}');
    incoming.add('{"type":"call.response","sequence":1,"audio":"AQI="}');
    await Future<void>.delayed(Duration.zero);
    expect(sent, hasLength(3));
    expect(events.whereType<RealtimeCallAudioChunk>(), isEmpty);
    expect(
      events.whereType<RealtimeCallFailed>().single.kind,
      RealtimeCallFailureKind.notAuthorized,
    );
    await client.close();
    await subscription.cancel();
  });

  test('通話中の撤回通知は次の音声イベントを待たず停止を通知する', () async {
    final events = <RealtimeCallEvent>[];
    final subscription = client.events.listen(events.add);
    await client.connect(request);
    allowed = false;

    client.consentRevoked();
    await Future<void>.delayed(Duration.zero);

    expect(
      events.whereType<RealtimeCallFailed>().single.kind,
      RealtimeCallFailureKind.notAuthorized,
    );
    client.setTurnGuard(() => 1);
    client.resumeMicrophone();
    await client.sendAudio(Uint8List(4));
    expect(sent, hasLength(1));
    await client.close();
    await subscription.cancel();
  });

  test('開始確認待ちの撤回後に再同意しても、古い開始を再開しない', () async {
    final waiting = Completer<void>();
    final release = Completer<void>();
    beforeCheck = () async {
      waiting.complete();
      await release.future;
    };
    final result = expectLater(
      client.connect(request),
      throwsA(isA<RealtimeCallException>()),
    );
    await waiting.future;
    allowed = false;
    client.consentRevoked();
    allowed = true;
    release.complete();
    await result;
    verifyNever(() => api.request('POST', path, data: any(named: 'data')));
    expect(sockets, 0);
    expect(pending.record, isNull);
  });

  test('認証待ちの撤回は開始を取り消し、保存済み保留を残す', () async {
    final waiting = Completer<void>();
    final token = Completer<String>();
    when(tokens.accessToken).thenAnswer((_) {
      waiting.complete();
      return token.future;
    });
    final result = expectLater(
      client.connect(request),
      throwsA(isA<RealtimeCallException>()),
    );
    await waiting.future;
    expect(pending.record, isNotNull);
    allowed = false;
    client.consentRevoked();
    allowed = true;
    token.complete('test-token');
    await result;
    expect(sent.where((message) => message['type'] == 'call.start'), isEmpty);
    expect(pending.record, isNotNull);
  });

  test('撤回後に精算を確認し再同意すると、新規通話を開始できる', () async {
    await client.connect(request);
    allowed = false;
    client.consentRevoked();
    await client.close();
    expect(pending.record, isNotNull);

    allowed = true;
    recovery = 'stoppedAndSettled';
    await client.connect(request);
    expect(sockets, 2);
    expect(
      sent.where((message) => message['type'] == 'call.start'),
      hasLength(2),
    );
    await client.close();
  });

  test('設定からの撤回は保存に失敗しても通話停止を通知する', () async {
    final settings = _Settings();
    when(
      () => settings.read(any()),
    ).thenAnswer((_) async => const Success(ExternalAiConsent.noticeVersion));
    when(
      () => settings.write(any(), any()),
    ).thenAnswer((_) async => const Failure(FailureKind.storage));
    final dependencies = createDependencies(
      realtimeCallClient: client,
      localStores: LocalStores(
        settings: settings,
        chatSessions: InMemoryChatSessionRepository(),
      ),
    );
    await dependencies<Future<CallStartAttempt>>();
    final consent = dependencies<ExternalAiConsentCubit>();
    final events = <RealtimeCallEvent>[];
    final subscription = client.events.listen(events.add);
    await client.connect(request);

    await consent.decline();
    await Future<void>.delayed(Duration.zero);
    expect(
      events.whereType<RealtimeCallFailed>().single.kind,
      RealtimeCallFailureKind.notAuthorized,
    );
    expect(consent.state.saveStatus, OperationStatus.failure);
    await client.close();
    await subscription.cancel();
    await consent.close();
    await dependencies.reset();
  });

  test('検査済み応答だけを1回再生し、同意していない利用者字幕は受け付けない', () async {
    final events = <RealtimeCallEvent>[];
    final subscription = client.events.listen(events.add);
    await client.connect(request);
    incoming.add('{"type":"call.input_stopped"}');
    incoming.add(
      '{"type":"call.response","sequence":1,"audio":"AQI=","transcript":"合成応答"}',
    );
    incoming.add('{"type":"call.transcript","role":"user","text":"合成入力"}');
    await Future<void>.delayed(Duration.zero);
    expect(events.whereType<RealtimeCallAudioChunk>(), hasLength(1));
    expect(
      events.whereType<RealtimeCallTranscript>().single.role,
      RealtimeCallRole.assistant,
    );
    expect(
      events.whereType<RealtimeCallFailed>().single.kind,
      RealtimeCallFailureKind.protocol,
    );
    await client.close();
    await subscription.cancel();
  });

  test('同意拒否なら許可取得前に中断し、開始直前の撤回でも送信しない', () async {
    revokeAt = 1;
    await expectLater(
      client.connect(request),
      throwsA(isA<RealtimeCallException>()),
    );
    verifyZeroInteractions(api);
    expect(sockets, 0);
    revokeAt = 3;
    await expectLater(
      client.connect(request),
      throwsA(isA<RealtimeCallException>()),
    );
    expect(sent, isEmpty);
    expect(pending.record, isNotNull);
  });

  test('許可失効・枠超過なら通話を開始しない', () async {
    expires = DateTime.now().millisecondsSinceEpoch - 1;
    await expectLater(
      client.connect(request),
      throwsA(isA<RealtimeCallException>()),
    );
    permitStatus = 429;
    await expectLater(
      client.connect(request),
      throwsA(
        isA<RealtimeCallException>().having(
          (error) => error.kind,
          'kind',
          RealtimeCallFailureKind.rateLimited,
        ),
      ),
    );
    expect(pending.record, isNull);
    expect(sockets, 0);
  });

  test('接続通知直後の停止を開始成功と扱わず、保留を維持する', () async {
    pending.beforeUnlock = () async {
      incoming.add('{"type":"call.error","code":"FEATURE_PAUSED"}');
      await Future<void>.delayed(Duration.zero);
    };
    await expectLater(
      client.connect(request),
      throwsA(
        isA<RealtimeCallException>().having(
          (error) => error.kind,
          'kind',
          RealtimeCallFailureKind.featurePaused,
        ),
      ),
    );
    expect(sent.last['type'], 'call.end');
    expect(incoming.isClosed, isTrue);
    expect(pending.record, isNotNull);
  });

  test('接続後の排他解除失敗では切断し、精算確認後だけ保留を解除する', () async {
    pending.beforeUnlock = () async => throw StateError('模擬排他解除失敗');
    await expectLater(
      client.connect(request),
      throwsA(isA<RealtimeCallException>()),
    );
    expect(sent.last['type'], 'call.end');
    expect(incoming.isClosed, isTrue);
    expect(pending.record, isNotNull);
    pending.beforeUnlock = null;
    recovery = 'stoppedAndSettled';
    expect(await client.recoverPending(), CallStartAttempt.recovered);
    expect(pending.record, isNull);
  });

  test('継続権限がない場合、開始許可の発行前に拒否する', () async {
    allowed = false;
    await expectLater(
      client.connect(request),
      throwsA(
        isA<RealtimeCallException>().having(
          (error) => error.kind,
          'kind',
          RealtimeCallFailureKind.notAuthorized,
        ),
      ),
    );
    verifyZeroInteractions(api);
    expect(sockets, 0);
  });

  test('同一プロセスで次の通話を開始するとき、前回の精算確定を照会する', () async {
    await client.connect(request);
    await client.close();
    recovery = 'stoppedSettlementPending';
    await expectLater(
      client.connect(request),
      throwsA(isA<RealtimeCallException>()),
    );
    expect(sockets, 1);
    recovery = 'stoppedAndSettled';
    await client.connect(request);
    expect(sockets, 2);
    verify(() => api.request('GET', '/v1/calls/$callId/status')).called(2);
    await client.close();
  });

  test('通信断後にクライアントを作り直しても、精算の確定前は保留を消さない', () async {
    await client.connect(request);
    final record = pending.record;
    await incoming.close();
    await expectLater(client.close(), throwsA(isA<RealtimeCallException>()));
    final restarted = build(endpoint);
    expect(await restarted.recoverPending(), CallStartAttempt.pending);
    expect(pending.record, record);
    recovery = 'stoppedAndSettled';
    expect(await restarted.recoverPending(), CallStartAttempt.recovered);
    expect(pending.record, isNull);
  });

  test('停止通知だけで再開せず、照会で精算確認後に新しい冪等キーで開始する', () async {
    await client.connect(request);
    final start = sent.single;
    expect(start['type'], 'call.start');
    expect(start['startPermit'], 'opaque-permit');
    expect(start['callId'], callId);
    expect(start['accessToken'], 'test-token');
    expect(start['learningLanguage'], 'zh-Hans');
    expect(start['conversationMode'], 'business');
    expect(start.containsKey('appCheckToken'), isFalse);
    expect(start['collectFeedback'], isFalse);
    await client.close();
    expect(pending.record, isNotNull);
    await expectLater(
      client.connect(request),
      throwsA(isA<RealtimeCallException>()),
    );
    expect(sockets, 1);
    recovery = 'inProgress';
    expect(await client.recoverPending(), CallStartAttempt.pending);
    verify(
      () => api.request(
        'POST',
        '/v1/calls/$callId/stop',
        data: any(named: 'data'),
      ),
    ).called(1);
    recovery = 'stoppedSettlementPending';
    expect(await client.recoverPending(), CallStartAttempt.pending);
    recovery = 'stoppedAndSettled';
    expect(await client.recoverPending(), CallStartAttempt.recovered);
    expect(pending.record, isNull);
    await client.connect(request);
    expect(sent.last['idempotencyKey'], isNot(start['idempotencyKey']));
    await client.close();
  });
}
