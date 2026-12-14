import 'dart:async';
import 'dart:io';
import 'dart:isolate';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/calling/data/sherpa_speech_input.dart';
import 'package:halolang/features/calling/data/sherpa_speech_output.dart';
import 'package:halolang/features/calling/domain/on_device_speech.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:sherpa_onnx/sherpa_onnx.dart' as sherpa;

const settings = RealtimeCallRequest(
  learningLanguage: LearningLanguage.ja,
  conversationMode: ConversationMode.daily,
  voiceType: CallVoiceType.female,
);

void main() {
  test('認識モデルが未準備のとき、音声認識を開始しない', () async {
    final input = SherpaSpeechInput(
      vadModel: '',
      encoder: '',
      decoder: '',
      tokens: '',
    );
    await expectLater(input.prepare(settings), throwsStateError);
    await input.close();
  });

  test('認識ワーカーを再利用し、失敗後も次の発話を認識する', () async {
    final directory = await Directory.systemTemp.createTemp('halolang_stt_');
    final modelFile = File('${directory.path}${Platform.pathSeparator}model');
    await modelFile.writeAsString('fake');
    final input = SherpaSpeechInput.withWorkers(
      vadModel: modelFile.path,
      encoder: modelFile.path,
      decoder: modelFile.path,
      tokens: modelFile.path,
      vadWorker: _fakeVadWorker,
      recognizerWorker: _fakeRecognizerWorker,
    );
    final recognized = <String>[];
    final first = Completer<void>();
    final failure = Completer<void>();
    final second = Completer<void>();
    final subscription = input.events.listen((event) {
      if (event is SpeechRecognized) {
        recognized.add(event.text);
        if (event.text == '1') first.complete();
        if (event.text == '4') second.complete();
      }
    }, onError: (Object _) => failure.complete());
    try {
      await input.prepare(settings);
      await input.acceptPcm16(Uint8List.fromList([1]));
      await first.future.timeout(const Duration(seconds: 3));
      await input.acceptPcm16(Uint8List.fromList([2]));
      await failure.future.timeout(const Duration(seconds: 3));
      await input.acceptPcm16(Uint8List.fromList([3]));
      await input.reset();
      await input.acceptPcm16(Uint8List.fromList([4]));
      await second.future.timeout(const Duration(seconds: 3));
      expect(recognized, ['1', '4']);
      await input.close();
      await expectLater(
        input.acceptPcm16(Uint8List.fromList([1])),
        throwsStateError,
      );
    } finally {
      await input.close();
      await subscription.cancel();
      await directory.delete(recursive: true);
    }
  });

  test('認識中に次の発話を検出しても、先の認識結果を破棄しない', () async {
    final directory = await Directory.systemTemp.createTemp('halolang_stt_');
    final modelFile = File('${directory.path}${Platform.pathSeparator}model');
    await modelFile.writeAsString('fake');
    final input = SherpaSpeechInput.withWorkers(
      vadModel: modelFile.path,
      encoder: modelFile.path,
      decoder: modelFile.path,
      tokens: modelFile.path,
      vadWorker: _fakeVadWorker,
      recognizerWorker: _fakeRecognizerWorker,
    );
    final recognized = <String>[];
    final completed = Completer<void>();
    final subscription = input.events.listen((event) {
      if (event is SpeechRecognized) {
        recognized.add(event.text);
        if (recognized.length == 2) completed.complete();
      }
    });
    try {
      await input.prepare(settings);
      await input.acceptPcm16(Uint8List.fromList([3]));
      await input.acceptPcm16(Uint8List.fromList([4]));
      await completed.future.timeout(const Duration(seconds: 3));
      expect(recognized, ['1', '2']);
    } finally {
      await input.close();
      await subscription.cancel();
      await directory.delete(recursive: true);
    }
  });

  test('対応する合成モデルがないとき、代替音声を再生しない', () async {
    final output = SherpaSpeechOutput((_) => null);
    await expectLater(output.prepare(settings), throwsStateError);
    await output.close();
  });

  test('音声合成ワーカーをターン間で再利用し、失敗後も次の要求を処理して停止する', () async {
    final directory = await Directory.systemTemp.createTemp('halolang_tts_');
    final modelFile = File('${directory.path}${Platform.pathSeparator}model');
    await modelFile.writeAsString('fake');
    final output = SherpaSpeechOutput.withWorker(
      (_) => SherpaVoiceModel(
        config: const sherpa.OfflineTtsConfig(
          model: sherpa.OfflineTtsModelConfig(),
        ),
        files: [modelFile.path],
        generation: const sherpa.OfflineTtsGenerationConfig(),
      ),
      _fakeTtsWorker,
    );
    try {
      await output.prepare(settings);
      expect((await output.synthesize('first')).samples, [1]);
      await expectLater(output.synthesize('error'), throwsStateError);
      expect((await output.synthesize('second')).samples, [3]);
      await output.close();
      await expectLater(output.synthesize('closed'), throwsStateError);
    } finally {
      await output.close();
      await directory.delete(recursive: true);
    }
  });
}

void _fakeVadWorker(List<Object> args) {
  final output = args[0] as SendPort;
  final commands = ReceivePort();
  var version = 0;
  output.send(['ready', commands.sendPort]);
  commands.listen((Object? value) {
    if (value is! List || value.isEmpty) return;
    switch (value[0]) {
      case 'stop':
        (value[1] as SendPort).send(true);
        commands.close();
      case 'reset':
        output.send(['reset', value[1], ++version]);
      case 'pcm':
        final bytes = value[2] as Uint8List;
        output.send(['started', ++version]);
        output.send([
          'segment',
          version,
          Float32List.fromList([bytes.first.toDouble()]),
        ]);
        output.send(['ack', value[1], bytes.length]);
    }
  });
}

void _fakeRecognizerWorker(List<Object> args) {
  final output = args[0] as SendPort;
  final commands = ReceivePort();
  var count = 0;
  output.send(['ready', commands.sendPort]);
  commands.listen((Object? value) {
    if (value is! List || value.isEmpty) return;
    if (value[0] == 'stop') {
      (value[1] as SendPort).send(true);
      commands.close();
      return;
    }
    if (value[0] != 'transcribe') return;
    count++;
    final id = value[1] as int;
    final sample = (value[2] as Float32List).first;
    if (sample == 2) {
      output.send(['error', id]);
    } else if (sample == 3) {
      final result = '$count';
      Timer(
        const Duration(milliseconds: 100),
        () => output.send(['result', id, result]),
      );
    } else {
      output.send(['result', id, '$count']);
    }
  });
}

void _fakeTtsWorker(List<Object> args) {
  final output = args[0] as SendPort;
  final commands = ReceivePort();
  var count = 0;
  output.send(['ready', commands.sendPort]);
  commands.listen((Object? value) {
    if (value is! List || value.isEmpty) return;
    if (value[0] == 'stop') {
      (value[1] as SendPort).send(true);
      commands.close();
      return;
    }
    if (value[0] == 'generate') {
      count++;
      if (value[3] == 'error') {
        output.send(['error', value[1]]);
      } else {
        output.send([
          'audio',
          value[1],
          Float32List.fromList([count.toDouble()]),
          24000,
        ]);
      }
    }
  });
}
