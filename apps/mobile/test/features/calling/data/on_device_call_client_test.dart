import 'dart:async';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/calling/data/on_device_call_client.dart';
import 'package:halolang/features/calling/domain/on_device_speech.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:halolang/features/calling/domain/text_call_api.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';

const settings = RealtimeCallRequest(
  learningLanguage: LearningLanguage.en,
  conversationMode: ConversationMode.daily,
  voiceType: CallVoiceType.male,
);

void main() {
  test('遅延読み込みした音声処理を通話に接続する', () async {
    final api = _Api();
    final input = _Input();
    final output = _Output();
    var loads = 0;
    final client = OnDeviceCallClient.lazy(api, () async {
      loads++;
      return (input: input, output: output);
    });
    expect(loads, 0);
    await client.connect(settings);
    _enable(client);
    expect(loads, 1);
    expect(api.started, isTrue);
    await client.close();
  });

  test('モデルの読み込み中に終了すると、後から通話を開始しない', () async {
    final api = _Api();
    final input = _Input();
    final output = _Output();
    final pending = Completer<({SpeechInput input, SpeechOutput output})>();
    final client = OnDeviceCallClient.lazy(api, () => pending.future);
    final connecting = client.connect(settings);
    await client.close();
    pending.complete((input: input, output: output));
    await connecting;
    expect(input.controller.isClosed, isTrue);
    expect(output.closed, isTrue);
    expect(api.started, isFalse);
  });

  test('モデル読み込み失敗時は通話 API を呼ばずに失敗する', () async {
    final api = _Api();
    final client = OnDeviceCallClient.lazy(
      api,
      () async => throw const FormatException('署名が不正です。'),
    );
    await expectLater(
      client.connect(settings),
      throwsA(isA<RealtimeCallException>()),
    );
    expect(api.started, isFalse);
    await client.close();
  });

  for (final (language, partner) in [
    (LearningLanguage.ja, 'ja'),
    (LearningLanguage.en, 'en'),
    (LearningLanguage.zh, 'zh_hans'),
    (LearningLanguage.ko, 'ko'),
  ]) {
    for (final mode in ConversationMode.values) {
      for (final voice in CallVoiceType.values) {
        test('$language・$mode・$voice の発話を対応する通話設定で送信する', () async {
          final api = _Api();
          final input = _Input();
          final client = OnDeviceCallClient(api, input, _Output());
          await client.connect(
            RealtimeCallRequest(
              learningLanguage: language,
              conversationMode: mode,
              voiceType: voice,
            ),
          );
          _enable(client);
          input.emit(const SpeechStarted());
          input.emit(const SpeechRecognized('hello'));
          await _settle();
          expect(api.request?.partnerId, '${partner}_${voice.name}');
          expect(api.request?.learningLanguage, language);
          expect(api.request?.conversationMode, mode);
          await client.close();
        });
      }
    }
  }

  test('完了イベントを受け取るまで応答を合成しない', () async {
    final api = _Api();
    final input = _Input();
    final output = _Output();
    final client = OnDeviceCallClient(api, input, output);
    final events = <RealtimeCallEvent>[];
    final sub = client.events.listen(events.add);
    await client.connect(settings);
    _enable(client);
    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('hello'));
    await _settle();
    api.responses.add(const ChatResponseStarted());
    api.responses.add(const ChatResponseDelta('safe'));
    await _settle();
    expect(output.texts, isEmpty);
    expect(events.whereType<RealtimeCallAudioChunk>(), isEmpty);
    expect(
      events.whereType<RealtimeCallTranscript>().where(
        (event) => event.role == RealtimeCallRole.assistant,
      ),
      isEmpty,
    );
    api.responses.add(const ChatResponseCompleted());
    await _settle();
    expect(output.texts, ['safe']);
    expect(events.whereType<RealtimeCallAudioChunk>(), hasLength(1));
    final transcript = events.whereType<RealtimeCallTranscript>().singleWhere(
      (event) => event.role == RealtimeCallRole.assistant,
    );
    expect(transcript.role, RealtimeCallRole.assistant);
    expect(transcript.text, 'safe');
    expect(api.request?.partnerId, 'en_male');
    expect(api.request?.history, isEmpty);
    await client.close();
    await sub.cancel();
    expect(api.ended, isTrue);
  });

  test('通話の複数ターン履歴を端末の通話セッション内だけで維持する', () async {
    final api = _Api();
    final input = _Input();
    final client = OnDeviceCallClient(api, input, _Output());
    await client.connect(settings);
    _enable(client);

    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('Hi'));
    await _settle();
    api.responses.add(const ChatResponseDelta('Hello there.'));
    api.responses.add(const ChatResponseCompleted());
    await _settle();

    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('How are you?'));
    await _settle();
    expect(
      api.request?.history
          .map((item) => '${item.role.name}:${item.text}')
          .toList(),
      ['user:Hi', 'assistant:Hello there.'],
    );
    api.responses.add(const ChatResponseDelta('I am well.'));
    api.responses.add(const ChatResponseCompleted());
    await _settle();
    await client.close();
    expect(api.ended, isTrue);
  });

  test('全文の検査完了後、後続の合成を待たずに最初の文を再生する', () async {
    final api = _Api();
    final input = _Input();
    final output = _QueuedOutput();
    final client = OnDeviceCallClient(api, input, output);
    final events = <RealtimeCallEvent>[];
    final sub = client.events.listen(events.add);
    await client.connect(settings);
    _enable(client);
    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('hello'));
    await _settle();
    api.responses.add(const ChatResponseDelta('Hello. How are you? Fine!'));
    await _settle();
    expect(output.texts, isEmpty);
    api.responses.add(const ChatResponseCompleted());
    await _settle();
    expect(output.texts, ['Hello.']);
    output.pending[0].complete(_audio());
    await _settle();
    expect(output.texts, ['Hello.', 'How are you?']);
    expect(events.whereType<RealtimeCallAudioChunk>(), hasLength(1));
    output.pending[1].complete(_audio());
    await _settle();
    expect(output.texts, ['Hello.', 'How are you?', 'Fine!']);
    expect(events.whereType<RealtimeCallAudioChunk>(), hasLength(2));
    output.pending[2].complete(_audio());
    await _settle();
    expect(events.whereType<RealtimeCallAudioChunk>(), hasLength(3));
    expect(
      events
          .whereType<RealtimeCallTranscript>()
          .singleWhere((event) => event.role == RealtimeCallRole.assistant)
          .text,
      'Hello. How are you? Fine!',
    );
    await client.close();
    await sub.cancel();
  });

  for (final (language, text, expected) in [
    (LearningLanguage.ja, 'こんにちは。「元気ですか？」はい。', ['こんにちは。', '「元気ですか？」', 'はい。']),
    (LearningLanguage.zh, '你好！今天怎么样？很好。', ['你好！', '今天怎么样？', '很好。']),
    (LearningLanguage.ko, '안녕하세요. 잘 지내요? 네!', ['안녕하세요.', '잘 지내요?', '네!']),
    (
      LearningLanguage.en,
      'Dr. Smith has 3.5 points. Good!',
      ['Dr. Smith has 3.5 points.', 'Good!'],
    ),
  ]) {
    test('$language の応答を句読点で分割し、文中の小数や略語は分割しない', () async {
      final api = _Api();
      final input = _Input();
      final output = _Output();
      final client = OnDeviceCallClient(api, input, output);
      await client.connect(
        RealtimeCallRequest(
          learningLanguage: language,
          conversationMode: ConversationMode.daily,
          voiceType: CallVoiceType.male,
        ),
      );
      _enable(client);
      input.emit(const SpeechRecognized('hello'));
      await _settle();
      api.responses.add(ChatResponseDelta(text));
      api.responses.add(const ChatResponseCompleted());
      await _settle();
      expect(output.texts, expected);
      await client.close();
    });
  }

  test('後続の文の合成中に割り込んだとき、残りの音声を再生しない', () async {
    final api = _Api();
    final input = _Input();
    final output = _QueuedOutput();
    final client = OnDeviceCallClient(api, input, output);
    final events = <RealtimeCallEvent>[];
    final sub = client.events.listen(events.add);
    await client.connect(settings);
    _enable(client);
    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('hello'));
    await _settle();
    api.responses.add(const ChatResponseDelta('One. Two. Three.'));
    api.responses.add(const ChatResponseCompleted());
    await _settle();
    output.pending[0].complete(_audio());
    await _settle();
    expect(events.whereType<RealtimeCallAudioChunk>(), hasLength(1));
    input.emit(const SpeechStarted());
    await _settle();
    output.pending[1].complete(_audio());
    await _settle();
    expect(output.texts, ['One.', 'Two.']);
    expect(events.whereType<RealtimeCallAudioChunk>(), hasLength(1));
    await client.close();
    await sub.cancel();
  });

  test('後続の音声を合成中は再生時間の推定が過ぎてもマイクを認識に使わない', () async {
    final api = _Api();
    final input = _Input();
    final output = _QueuedOutput();
    final client = OnDeviceCallClient(
      api,
      input,
      output,
      echoGuardTail: Duration.zero,
    );
    final playback = _ackPlayback(client);
    await client.connect(settings);
    _enable(client);
    input.emit(const SpeechRecognized('hello'));
    await _settle();
    api.responses.add(const ChatResponseDelta('One. Two.'));
    api.responses.add(const ChatResponseCompleted());
    await _settle();
    output.pending[0].complete(_audio());
    await _settle();
    await client.sendAudio(Uint8List.fromList([1, 2]));
    expect(input.accepted, isEmpty);
    output.pending[1].complete(_audio());
    await _settle();
    await client.sendAudio(Uint8List.fromList([1, 2]));
    expect(input.accepted, hasLength(1));
    await client.close();
    await playback.cancel();
  });

  test('複数の音声が再生待ちのとき、合計再生時間の間はマイクを認識に使わない', () async {
    final api = _Api();
    final input = _Input();
    final output = _Output(
      audio: SynthesizedSpeech(samples: Float32List(7200), sampleRate: 24000),
    );
    final client = OnDeviceCallClient(
      api,
      input,
      output,
      echoGuardTail: Duration.zero,
    );
    final playback = _ackPlayback(client);
    await client.connect(settings);
    _enable(client);
    input.emit(const SpeechRecognized('hello'));
    await _settle();
    api.responses.add(const ChatResponseDelta('One. Two.'));
    api.responses.add(const ChatResponseCompleted());
    await _settle();
    expect(output.texts, ['One.', 'Two.']);
    await Future<void>.delayed(const Duration(milliseconds: 350));
    await client.sendAudio(Uint8List.fromList([1, 2]));
    expect(input.accepted, isEmpty);
    await Future<void>.delayed(const Duration(milliseconds: 300));
    await client.sendAudio(Uint8List.fromList([1, 2]));
    expect(input.accepted, hasLength(1));
    await client.close();
    await playback.cancel();
  });

  test('AI 音声の再生中と直後はマイク音声を認識に使わない', () async {
    final api = _Api();
    final input = _Input();
    final client = OnDeviceCallClient(
      api,
      input,
      _Output(),
      echoGuardTail: const Duration(milliseconds: 50),
    );
    final playback = _ackPlayback(client);
    await client.connect(settings);
    _enable(client);
    final pcm = Uint8List.fromList([1, 2]);
    await client.sendAudio(pcm);
    expect(input.accepted, hasLength(1));
    input.emit(const SpeechRecognized('hello'));
    await _settle();
    api.responses.add(const ChatResponseDelta('safe'));
    api.responses.add(const ChatResponseCompleted());
    await _settle();
    await client.sendAudio(pcm);
    expect(input.accepted, hasLength(1));
    await Future<void>.delayed(const Duration(milliseconds: 80));
    await client.sendAudio(pcm);
    expect(input.accepted, hasLength(2));
    await client.close();
    await playback.cancel();
  });

  test('再生開始や完了が遅れたとき、完了とエコー防止期間まで認識しない', () async {
    final api = _Api();
    final input = _Input();
    final client = OnDeviceCallClient(
      api,
      input,
      _Output(),
      echoGuardTail: const Duration(milliseconds: 50),
    );
    final chunks = <RealtimeCallAudioChunk>[];
    final subscription = client.events.listen((event) {
      if (event is RealtimeCallAudioChunk) chunks.add(event);
    });
    await client.connect(settings);
    _enable(client);
    input.emit(const SpeechRecognized('hello'));
    await _settle();
    api.responses.add(const ChatResponseDelta('safe'));
    api.responses.add(const ChatResponseCompleted());
    await _settle();
    final id = chunks.single.playbackId;
    expect(id, isNotNull);
    await Future<void>.delayed(const Duration(milliseconds: 80));
    await client.sendAudio(Uint8List.fromList([1, 2]));
    expect(input.accepted, isEmpty);
    client.playbackStarted(id!);
    await Future<void>.delayed(const Duration(milliseconds: 80));
    await client.sendAudio(Uint8List.fromList([1, 2]));
    expect(input.accepted, isEmpty);
    client.playbackFinished(id);
    await client.sendAudio(Uint8List.fromList([1, 2]));
    expect(input.accepted, isEmpty);
    await Future<void>.delayed(const Duration(milliseconds: 80));
    await client.sendAudio(Uint8List.fromList([1, 2]));
    expect(input.accepted, hasLength(1));
    await client.close();
    await subscription.cancel();
  });

  test('割り込み検証設定のときだけ再生中のマイク音声を認識する', () async {
    const experimentalBargeIn = bool.fromEnvironment(
      'VOICE_EXPERIMENTAL_BARGE_IN',
    );
    final api = _Api();
    final input = _Input();
    final client = OnDeviceCallClient(
      api,
      input,
      _Output(),
      echoGuardTail: const Duration(seconds: 3),
    );
    final events = <RealtimeCallEvent>[];
    final subscription = client.events.listen(events.add);
    await client.connect(settings);
    _enable(client);
    input.emit(const SpeechRecognized('hello'));
    await _settle();
    api.responses.add(const ChatResponseDelta('safe'));
    api.responses.add(const ChatResponseCompleted());
    await _settle();

    await client.sendAudio(Uint8List.fromList([1, 2]));
    expect(input.accepted, hasLength(experimentalBargeIn ? 1 : 0));
    if (experimentalBargeIn) {
      input.emit(const SpeechStarted());
      await _settle();
      expect(events.whereType<RealtimeCallPlaybackInterrupted>(), hasLength(1));
    }
    await client.close();
    await subscription.cancel();
  });

  test('応答途中で切断したとき、読み上げない', () async {
    final api = _Api();
    final input = _Input();
    final output = _Output();
    final client = OnDeviceCallClient(api, input, output);
    final events = <RealtimeCallEvent>[];
    final sub = client.events.listen(events.add);
    await client.connect(settings);
    _enable(client);
    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('hello'));
    await _settle();
    api.responses.add(const ChatResponseStarted());
    api.responses.add(const ChatResponseDelta('partial'));
    await api.responses.close();
    await _settle();
    expect(output.texts, isEmpty);
    expect(events.whereType<RealtimeCallFailed>(), hasLength(1));
    await client.close();
    await sub.cancel();
  });

  test('応答がタイムアウトしたとき、次の発話を送らず通信を終了する', () async {
    final api = _Api();
    final input = _Input();
    final output = _Output();
    final client = OnDeviceCallClient(
      api,
      input,
      output,
      responseTimeout: const Duration(milliseconds: 10),
    );
    final failure = client.events
        .where((event) => event is RealtimeCallFailed)
        .cast<RealtimeCallFailed>()
        .first;
    await client.connect(settings);
    _enable(client);
    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('hello'));
    await _settle();
    expect((await failure).kind, RealtimeCallFailureKind.connection);
    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('again'));
    await _settle();
    expect(api.generationCount, 1);
    expect(output.texts, isEmpty);
    await client.close();
    expect(api.responses.hasListener, isFalse);
  });

  test('安全性検査で拒否されたとき、読み上げず通話停止を通知する', () async {
    final api = _Api();
    final input = _Input();
    final output = _Output();
    final client = OnDeviceCallClient(api, input, output);
    final events = <RealtimeCallEvent>[];
    final sub = client.events.listen(events.add);
    await client.connect(settings);
    _enable(client);
    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('hello'));
    await _settle();
    api.responses.addError(
      const ChatApiException(ChatFailureKind.safetyBlocked),
    );
    await _settle();
    expect(output.texts, isEmpty);
    expect(events.whereType<RealtimeCallSafetyBlocked>(), hasLength(1));
    expect(
      events.whereType<RealtimeCallFailed>().single.kind,
      RealtimeCallFailureKind.safetyCheckUnavailable,
    );
    await client.close();
    await sub.cancel();
  });

  test('認識中に次の音声を検出しても、先の発話の結果を送信する', () async {
    final api = _Api();
    final input = _Input();
    final client = OnDeviceCallClient(api, input, _Output());
    await client.connect(settings);
    _enable(client);
    input.emit(const SpeechStarted());
    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('first'));
    await _settle();
    expect(api.generationCount, 1);
    expect(api.request?.messageText, 'first');
    await client.close();
  });

  test('応答待ち中の発話検出と認識結果は生成を中断せず、応答を再生する', () async {
    final api = _Api();
    final input = _Input();
    final output = _Output();
    final client = OnDeviceCallClient(api, input, output);
    final events = <RealtimeCallEvent>[];
    final sub = client.events.listen(events.add);
    await client.connect(settings);
    _enable(client);
    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('hello'));
    await _settle();
    api.responses.add(const ChatResponseStarted());
    api.responses.add(const ChatResponseDelta('partial'));
    await client.sendAudio(Uint8List.fromList([1, 2]));
    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('noise'));
    await _settle();
    expect(api.cancelled, isEmpty);
    expect(api.generationCount, 1);
    expect(input.accepted, isEmpty);
    expect(events.whereType<RealtimeCallPlaybackInterrupted>(), hasLength(1));
    expect(output.texts, isEmpty);
    expect(events.whereType<RealtimeCallAudioChunk>(), isEmpty);
    api.responses.add(const ChatResponseCompleted());
    await _settle();
    expect(output.texts, ['partial']);
    expect(events.whereType<RealtimeCallAudioChunk>(), hasLength(1));
    expect(events.whereType<RealtimeCallFailed>(), isEmpty);
    await client.close();
    await sub.cancel();
  });

  test('応答完了後は認識を再開し、待機前の遅延イベントは無視する', () async {
    final api = _Api();
    final input = _Input();
    final client = OnDeviceCallClient(
      api,
      input,
      _Output(),
      echoGuardTail: Duration.zero,
    );
    final playback = _ackPlayback(client);
    await client.connect(settings);
    _enable(client);
    input.emit(const SpeechRecognized('first'));
    await _settle();
    api.responses.add(const ChatResponseDelta('safe'));
    api.responses.add(const ChatResponseCompleted());
    await _settle();
    expect(input.generation, 1);
    input.controller.add(const SpeechRecognized('stale', 0));
    await _settle();
    expect(api.generationCount, 1);
    await client.sendAudio(Uint8List.fromList([1, 2]));
    expect(input.accepted, hasLength(1));
    input.emit(const SpeechRecognized('second'));
    await _settle();
    expect(api.generationCount, 2);
    expect(api.request?.messageText, 'second');
    await client.close();
    await playback.cancel();
  });

  test('応答完了後の認識リセット中も音声を受け付けず、ミュートは応答を停止する', () async {
    final api = _Api();
    final input = _Input(blockReset: true);
    final output = _Output();
    final client = OnDeviceCallClient(api, input, output);
    await client.connect(settings);
    _enable(client);
    input.emit(const SpeechRecognized('hello'));
    await _settle();
    api.responses.add(const ChatResponseDelta('safe'));
    api.responses.add(const ChatResponseCompleted());
    await api.responses.close();
    await _settle();
    await client.sendAudio(Uint8List.fromList([1, 2]));
    input.emit(const SpeechStarted());
    await _settle();
    expect(input.accepted, isEmpty);
    expect(api.cancelled, isEmpty);
    final muting = client.resetMicrophone();
    await _settle();
    expect(api.cancelled, hasLength(1));
    expect(input.resetCount, 1);
    input.resetComplete.complete();
    await muting;
    await _settle();
    expect(output.texts, isEmpty);
    await client.close();
  });

  test('合成中に割り込んだとき、遅れて完成した音声を再生しない', () async {
    final api = _Api();
    final input = _Input();
    final output = _Output(block: true);
    final client = OnDeviceCallClient(api, input, output);
    final events = <RealtimeCallEvent>[];
    final sub = client.events.listen(events.add);
    await client.connect(settings);
    _enable(client);
    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('hello'));
    await _settle();
    api.responses.add(const ChatResponseStarted());
    api.responses.add(const ChatResponseDelta('safe'));
    api.responses.add(const ChatResponseCompleted());
    await _settle();
    input.emit(const SpeechStarted());
    await _settle();
    output.pending.complete(_audio());
    await _settle();
    expect(events.whereType<RealtimeCallAudioChunk>(), isEmpty);
    expect(
      events.whereType<RealtimeCallTranscript>().where(
        (event) => event.role == RealtimeCallRole.assistant,
      ),
      isEmpty,
    );
    await client.close();
    await sub.cancel();
  });

  test('期限切れ後に合成が完了しても再生せず、通話終了を通知する', () async {
    final api = _Api(expiration: const Duration(milliseconds: 100));
    final input = _Input();
    final output = _Output(block: true);
    final client = OnDeviceCallClient(api, input, output);
    final events = <RealtimeCallEvent>[];
    final sub = client.events.listen(events.add);
    await client.connect(settings);
    _enable(client);
    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('hello'));
    await _settle();
    api.responses.add(const ChatResponseStarted());
    api.responses.add(const ChatResponseDelta('safe'));
    api.responses.add(const ChatResponseCompleted());
    await _settle();
    await Future<void>.delayed(const Duration(milliseconds: 100));
    output.pending.complete(_audio());
    await _settle();
    expect(
      events.whereType<RealtimeCallFailed>().single.kind,
      RealtimeCallFailureKind.sessionExpired,
    );
    expect(events.whereType<RealtimeCallAudioChunk>(), isEmpty);
    expect(
      events.whereType<RealtimeCallTranscript>().where(
        (event) => event.role == RealtimeCallRole.assistant,
      ),
      isEmpty,
    );
    input.emit(const SpeechRecognized('again'));
    await _settle();
    expect(api.generationCount, 1);
    await client.close();
    expect(api.ended, isTrue);
    await sub.cancel();
  });

  test('開始応答が期限切れなら接続せず、サーバー終了を試みる', () async {
    final api = _Api(expiration: const Duration(seconds: -1));
    final client = OnDeviceCallClient(api, _Input(), _Output());
    await expectLater(
      client.connect(settings),
      throwsA(
        isA<RealtimeCallException>().having(
          (error) => error.kind,
          'kind',
          RealtimeCallFailureKind.sessionExpired,
        ),
      ),
    );
    await client.close();
    expect(api.ended, isTrue);
  });

  test('サーバーが開始を拒否したとき、終了要求を送らず正常に閉じる', () async {
    final api = _Api(startError: ChatFailureKind.conflict);
    final client = OnDeviceCallClient(api, _Input(), _Output());
    await expectLater(
      client.connect(settings),
      throwsA(isA<RealtimeCallException>()),
    );
    await client.close();
    expect(api.ended, isFalse);
  });
  test('開始時に機能停止が返ると停止中エラーに変換する', () async {
    final api = _Api(startError: ChatFailureKind.featureUnavailable);
    final client = OnDeviceCallClient(api, _Input(), _Output());
    await expectLater(
      client.connect(settings),
      throwsA(
        isA<RealtimeCallException>().having(
          (error) => error.kind,
          'kind',
          RealtimeCallFailureKind.featurePaused,
        ),
      ),
    );
    await client.close();
  });

  test('開始時に利用上限が返ると上限エラーに変換する', () async {
    final api = _Api(startError: ChatFailureKind.rateLimited);
    final client = OnDeviceCallClient(api, _Input(), _Output());
    await expectLater(
      client.connect(settings),
      throwsA(
        isA<RealtimeCallException>().having(
          (error) => error.kind,
          'kind',
          RealtimeCallFailureKind.rateLimited,
        ),
      ),
    );
    await client.close();
  });

  test('開始時に混雑が返ると混雑エラーに変換する', () async {
    final api = _Api(startError: ChatFailureKind.serviceUnavailable);
    final client = OnDeviceCallClient(api, _Input(), _Output());
    await expectLater(
      client.connect(settings),
      throwsA(
        isA<RealtimeCallException>().having(
          (error) => error.kind,
          'kind',
          RealtimeCallFailureKind.callCapacity,
        ),
      ),
    );
    await client.close();
  });

  test('開始の通信失敗時は終了を試み、終了の 404 は終了済みとして扱う', () async {
    final api = _Api(
      startError: ChatFailureKind.network,
      endError: ChatFailureKind.conversationUnavailable,
    );
    final client = OnDeviceCallClient(api, _Input(), _Output());
    await expectLater(
      client.connect(settings),
      throwsA(isA<RealtimeCallException>()),
    );
    await client.close();
    expect(api.ended, isTrue);
  });

  test('期限前に終了したとき、後から期限切れを通知しない', () async {
    final api = _Api(expiration: const Duration(milliseconds: 60));
    final client = OnDeviceCallClient(api, _Input(), _Output());
    final events = <RealtimeCallEvent>[];
    final sub = client.events.listen(events.add);
    await client.connect(settings);
    _enable(client);
    await client.close();
    await Future<void>.delayed(const Duration(milliseconds: 90));
    expect(events.whereType<RealtimeCallFailed>(), isEmpty);
    await sub.cancel();
  });

  test('開始応答を待つ間に終了したとき、サーバー終了の結果を全呼び出しで待つ', () async {
    final api = _Api(blockStart: true, failEnd: true);
    final client = OnDeviceCallClient(api, _Input(), _Output());
    final connecting = client.connect(settings);
    await _settle();
    final firstClose = client.close();
    final secondClose = client.close();
    expect(api.ended, isFalse);
    final firstError = expectLater(
      firstClose,
      throwsA(isA<RealtimeCallException>()),
    );
    final secondError = expectLater(
      secondClose,
      throwsA(isA<RealtimeCallException>()),
    );
    api.startComplete.complete();
    await connecting;
    await firstError;
    await secondError;
    expect(api.ended, isTrue);
  });

  test('割り込み受理後も旧生成の応答が終わるまで次の生成を開始しない', () async {
    final api = _Api();
    final input = _Input();
    final client = OnDeviceCallClient(api, input, _Output());
    await client.connect(settings);
    _enable(client);
    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('first'));
    await _settle();
    await client.resetMicrophone();
    client.resumeMicrophone();
    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('second'));
    await _settle();
    expect(api.generationCount, 1);
    api.responses.addError(const ChatApiException(ChatFailureKind.conflict));
    await api.responses.close();
    await _settle();
    expect(api.generationCount, 2);
    await client.close();
  });

  test('生成の待機中に Cubit の世代が変わればテキストを送らない', () async {
    final api = _Api();
    final input = _Input();
    final client = OnDeviceCallClient(api, input, _Output());
    await client.connect(settings);
    var generation = 1;
    client.setTurnGuard(() => generation);
    client.resumeMicrophone();
    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('first'));
    await _settle();
    await client.resetMicrophone();
    client.resumeMicrophone();
    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('second'));
    await _settle();
    expect(api.generationCount, 1);
    generation++;
    api.responses.addError(const ChatApiException(ChatFailureKind.conflict));
    await api.responses.close();
    await _settle();
    expect(api.generationCount, 1);
    await client.close();
  });

  test('割り込み後に旧生成の通信が切れたとき、新しい生成を開始しない', () async {
    final api = _Api();
    final input = _Input();
    final client = OnDeviceCallClient(api, input, _Output());
    await client.connect(settings);
    _enable(client);
    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('first'));
    await _settle();
    await client.resetMicrophone();
    client.resumeMicrophone();
    input.emit(const SpeechStarted());
    input.emit(const SpeechRecognized('second'));
    api.responses.addError(const ChatApiException(ChatFailureKind.network));
    await api.responses.close();
    await _settle();
    expect(api.generationCount, 1);
    await client.close();
  });

  test('24kHz 以外の PCM は再生用に変換し、不正な音声を拒否する', () {
    final pcm = pcm16At24Khz(
      SynthesizedSpeech(
        samples: Float32List.fromList([0, 0.5]),
        sampleRate: 12000,
      ),
    );
    expect(pcm.length, 8);
    expect(ByteData.sublistView(pcm).getInt16(2, Endian.little), 8192);
    expect(
      () => pcm16At24Khz(
        SynthesizedSpeech(
          samples: Float32List.fromList([double.nan]),
          sampleRate: 24000,
        ),
      ),
      throwsA(isA<RealtimeCallException>()),
    );
  });
}

Future<void> _settle() =>
    Future<void>.delayed(const Duration(milliseconds: 20));

StreamSubscription<RealtimeCallEvent> _ackPlayback(OnDeviceCallClient client) =>
    client.events.listen((event) {
      if (event is RealtimeCallAudioChunk && event.playbackId != null) {
        final id = event.playbackId!;
        client.playbackStarted(id);
        client.playbackFinished(id);
      }
    });

void _enable(OnDeviceCallClient client) {
  client.setTurnGuard(() => 0);
  client.resumeMicrophone();
}

SynthesizedSpeech _audio() => SynthesizedSpeech(
  samples: Float32List.fromList([0, 0.1]),
  sampleRate: 24000,
);

class _Input implements SpeechInput {
  _Input({this.blockReset = false});

  final bool blockReset;
  final resetComplete = Completer<void>();
  final controller = StreamController<SpeechInputEvent>.broadcast();
  final accepted = <Uint8List>[];
  int _generation = 0;
  int resetCount = 0;

  void emit(SpeechInputEvent event) => controller.add(switch (event) {
    SpeechStarted() => SpeechStarted(_generation),
    SpeechRecognized(:final text) => SpeechRecognized(text, _generation),
  });

  @override
  Stream<SpeechInputEvent> get events => controller.stream;
  @override
  int get generation => _generation;
  @override
  Future<void> prepare(RealtimeCallRequest settings) async {}
  @override
  Future<void> acceptPcm16(Uint8List bytes) async => accepted.add(bytes);
  @override
  Future<void> reset() async {
    _generation++;
    resetCount++;
    if (blockReset) await resetComplete.future;
  }

  @override
  Future<void> close() => controller.close();
}

class _Output implements SpeechOutput {
  _Output({this.block = false, this.audio});

  final bool block;
  final SynthesizedSpeech? audio;
  final pending = Completer<SynthesizedSpeech>();
  final texts = <String>[];
  bool closed = false;
  @override
  Future<void> prepare(RealtimeCallRequest settings) async {}
  @override
  Future<SynthesizedSpeech> synthesize(String text) {
    texts.add(text);
    return block ? pending.future : Future.value(audio ?? _audio());
  }

  @override
  Future<void> close() async => closed = true;
}

class _QueuedOutput implements SpeechOutput {
  final texts = <String>[];
  final pending = <Completer<SynthesizedSpeech>>[];

  @override
  Future<void> prepare(RealtimeCallRequest settings) async {}

  @override
  Future<SynthesizedSpeech> synthesize(String text) {
    texts.add(text);
    final result = Completer<SynthesizedSpeech>();
    pending.add(result);
    return result.future;
  }

  @override
  Future<void> close() async {}
}

class _Api implements TextCallApi {
  _Api({
    this.blockStart = false,
    this.failEnd = false,
    this.startError,
    this.endError,
    this.expiration = const Duration(minutes: 30),
  });

  final bool blockStart;
  final bool failEnd;
  final ChatFailureKind? startError;
  final ChatFailureKind? endError;
  final Duration expiration;
  final startComplete = Completer<void>();
  final responses = StreamController<ChatGenerationEvent>.broadcast();
  final cancelled = <String>[];
  ChatGenerationRequest? request;
  bool ended = false;
  bool started = false;
  int generationCount = 0;

  @override
  Future<DateTime> start({
    required String callId,
    required String conversationId,
    required RealtimeCallRequest settings,
  }) async {
    started = true;
    if (blockStart) await startComplete.future;
    final error = startError;
    if (error != null) throw ChatApiException(error);
    return DateTime.now().add(expiration);
  }

  @override
  Stream<ChatGenerationEvent> generate({
    required String callId,
    required ChatGenerationRequest request,
  }) {
    this.request = request;
    generationCount++;
    return responses.stream;
  }

  @override
  Future<void> cancel({
    required String callId,
    required String requestId,
  }) async {
    cancelled.add(requestId);
  }

  @override
  Future<void> end(String callId) async {
    ended = true;
    if (failEnd) throw const ChatApiException(ChatFailureKind.network);
    final error = endError;
    if (error != null) throw ChatApiException(error);
  }
}
