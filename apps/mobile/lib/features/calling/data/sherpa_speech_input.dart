import 'dart:async';
import 'dart:io';
import 'dart:isolate';
import 'dart:typed_data';

import 'package:flutter/foundation.dart'
    show debugPrint, kDebugMode, visibleForTesting;
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/calling/data/adaptive_voice_gate.dart';
import 'package:halolang/features/calling/domain/on_device_speech.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:sherpa_onnx/sherpa_onnx.dart' as sherpa;

class SherpaSpeechInput implements SpeechInput {
  SherpaSpeechInput({
    required this.vadModel,
    required this.encoder,
    required this.decoder,
    required this.tokens,
  }) : _vadEntrypoint = _vadWorker,
       _recognizerEntrypoint = _recognizerWorker;

  @visibleForTesting
  SherpaSpeechInput.withWorkers({
    required this.vadModel,
    required this.encoder,
    required this.decoder,
    required this.tokens,
    required void Function(List<Object>) vadWorker,
    required void Function(List<Object>) recognizerWorker,
  }) : _vadEntrypoint = vadWorker,
       _recognizerEntrypoint = recognizerWorker;

  final String vadModel;
  final String encoder;
  final String decoder;
  final String tokens;
  final void Function(List<Object>) _vadEntrypoint;
  final void Function(List<Object>) _recognizerEntrypoint;
  final _events = StreamController<SpeechInputEvent>.broadcast();
  final _pending = <int, Completer<void>>{};
  final _pendingTranscriptions = <int, Completer<String>>{};
  ReceivePort? _port;
  ReceivePort? _errors;
  Isolate? _isolate;
  SendPort? _commands;
  ReceivePort? _recognizerPort;
  ReceivePort? _recognizerErrors;
  Isolate? _recognizerIsolate;
  SendPort? _recognizerCommands;
  bool _recognizerFailed = false;
  int _nextId = 0;
  int _pendingBytes = 0;
  int _pendingRecognitions = 0;
  int _generation = 0;
  bool _closed = false;
  bool _resetting = false;
  Future<void> _recognitionQueue = Future<void>.value();
  Future<void>? _prepareFuture;
  Future<void>? _closeFuture;

  @override
  Stream<SpeechInputEvent> get events => _events.stream;

  @override
  int get generation => _generation;

  @override
  Future<void> prepare(RealtimeCallRequest settings) =>
      _prepareFuture ??= _prepare(settings);

  Future<void> _prepare(RealtimeCallRequest settings) async {
    if (_closed || _port != null) throw StateError('音声認識の状態が不正です。');
    for (final path in [vadModel, encoder, decoder, tokens]) {
      if (path.isEmpty || !await File(path).exists()) {
        throw StateError('音声認識モデルが準備されていません。');
      }
      if (_closed) throw StateError('音声認識は停止中です。');
    }
    final language = switch (settings.learningLanguage) {
      LearningLanguage.ja => 'ja',
      LearningLanguage.en => 'en',
      LearningLanguage.zh => 'zh',
      LearningLanguage.ko => 'ko',
    };
    await _startRecognizer(language);
    if (_closed) throw StateError('音声認識は停止中です。');
    final ready = Completer<void>();
    final port = ReceivePort();
    final errors = ReceivePort();
    _port = port;
    _errors = errors;
    errors.listen((Object? _) {
      if (!ready.isCompleted) {
        ready.completeError(StateError('音声認識の起動に失敗しました。'));
      } else {
        _reportError();
      }
    });
    port.listen((Object? value) {
      if (value is! List || value.isEmpty || (_closed && value[0] != 'ready')) {
        return;
      }
      switch (value[0]) {
        case 'ready':
          _commands = value[1] as SendPort;
          if (!ready.isCompleted) ready.complete();
        case 'started':
          if (_resetting) return;
          _events.add(SpeechStarted(_generation));
        case 'segment':
          if (_resetting) return;
          _recognize(value[2] as Float32List);
        case 'ack':
          final id = value[1] as int;
          final size = value[2] as int;
          _pendingBytes -= size;
          _pending.remove(id)?.complete();
        case 'reset':
          _resetting = false;
          _pending.remove(value[1] as int)?.complete();
        case 'error':
          if (!ready.isCompleted) {
            ready.completeError(StateError('音声認識の起動に失敗しました。'));
          } else {
            _reportError();
          }
      }
    });
    _isolate = await Isolate.spawn(
      _vadEntrypoint,
      [
        port.sendPort,
        vadModel,
        kDebugMode &&
            const bool.fromEnvironment('VOICE_EXPERIMENTAL_ADAPTIVE_GATE'),
      ],
      onError: errors.sendPort,
      errorsAreFatal: true,
    );
    await ready.future.timeout(const Duration(seconds: 30));
    if (_closed) throw StateError('音声認識は停止中です。');
  }

  Future<void> _startRecognizer(String language) async {
    final ready = Completer<void>();
    final port = ReceivePort();
    final errors = ReceivePort();
    _recognizerPort = port;
    _recognizerErrors = errors;

    void fail() {
      _recognizerFailed = true;
      final error = StateError('音声認識の処理に失敗しました。');
      if (!ready.isCompleted) {
        ready.completeError(error);
      } else if (_pendingTranscriptions.isEmpty) {
        _reportError();
      }
      for (final pending in _pendingTranscriptions.values) {
        if (!pending.isCompleted) pending.completeError(error);
      }
      _pendingTranscriptions.clear();
    }

    errors.listen((Object? _) => fail());
    port.listen((Object? value) {
      if (value is! List || value.isEmpty) return;
      switch (value[0]) {
        case 'ready':
          _recognizerCommands = value[1] as SendPort;
          if (!ready.isCompleted) ready.complete();
        case 'result':
          _pendingTranscriptions
              .remove(value[1] as int)
              ?.complete(value[2] as String);
        case 'error':
          if (value.length == 1) {
            fail();
          } else {
            _pendingTranscriptions
                .remove(value[1] as int)
                ?.completeError(StateError('音声認識の処理に失敗しました。'));
          }
      }
    });
    _recognizerIsolate = await Isolate.spawn(
      _recognizerEntrypoint,
      [port.sendPort, encoder, decoder, tokens, language],
      onError: errors.sendPort,
      errorsAreFatal: true,
    );
    await ready.future.timeout(const Duration(seconds: 30));
  }

  @override
  Future<void> reset() async {
    final commands = _commands;
    if (_closed || commands == null) throw StateError('音声認識は停止中です。');
    _resetting = true;
    _generation++;
    final id = _nextId++;
    final completed = Completer<void>();
    _pending[id] = completed;
    commands.send(['reset', id]);
    await completed.future.timeout(const Duration(seconds: 10));
  }

  @override
  Future<void> acceptPcm16(Uint8List bytes) async {
    final commands = _commands;
    if (_closed || commands == null) throw StateError('音声認識は停止中です。');
    if (bytes.isEmpty) return;
    if (_pendingBytes + bytes.length > 160000) {
      throw StateError('音声認識が録音に追いついていません。');
    }
    final id = _nextId++;
    final completed = Completer<void>();
    _pending[id] = completed;
    _pendingBytes += bytes.length;
    commands.send(['pcm', id, Uint8List.fromList(bytes)]);
    await completed.future.timeout(const Duration(seconds: 10));
  }

  void _recognize(Float32List samples) {
    if (_closed) return;
    final generation = _generation;
    if (_pendingRecognitions >= 2) {
      _reportError();
      return;
    }
    _pendingRecognitions++;
    _recognitionQueue = _recognitionQueue
        .then((_) async {
          if (_closed || generation != _generation) return;
          final commands = _recognizerCommands;
          if (_recognizerFailed || commands == null) {
            throw StateError('音声認識は停止中です。');
          }
          final id = _nextId++;
          final result = Completer<String>();
          _pendingTranscriptions[id] = result;
          final watch = Stopwatch()..start();
          commands.send(['transcribe', id, samples]);
          final text = await result.future;
          if (kDebugMode) {
            debugPrint(
              'call_timing stt_ms=${watch.elapsedMilliseconds} '
              'audio_ms=${samples.length ~/ 16}',
            );
          }
          if (!_closed && generation == _generation && text.trim().isNotEmpty) {
            _events.add(SpeechRecognized(text.trim(), generation));
          }
        })
        .catchError((Object error) {
          _reportError();
        })
        .whenComplete(() {
          _pendingRecognitions--;
        });
  }

  void _reportError() {
    if (!_closed) _events.addError(StateError('端末内音声認識に失敗しました。'));
  }

  @override
  Future<void> close() => _closeFuture ??= _close();

  Future<void> _close() async {
    _closed = true;
    try {
      await _prepareFuture;
    } on Object {
      // 起動途中の失敗後も確保済みのリソースを解放する。
    }
    for (final pending in _pending.values) {
      if (!pending.isCompleted) {
        pending.completeError(StateError('音声認識を停止しました。'));
      }
    }
    _pending.clear();
    var stoppedCleanly = true;
    final commands = _commands;
    if (commands != null) {
      final stopped = ReceivePort();
      commands.send(['stop', stopped.sendPort]);
      try {
        await stopped.first.timeout(const Duration(seconds: 3));
      } on TimeoutException {
        _isolate?.kill(priority: Isolate.immediate);
        stoppedCleanly = false;
      } finally {
        stopped.close();
      }
    } else {
      _isolate?.kill(priority: Isolate.immediate);
      if (_isolate != null) stoppedCleanly = false;
    }
    var recognizerIdle = true;
    try {
      await _recognitionQueue.timeout(const Duration(seconds: 90));
    } on TimeoutException {
      stoppedCleanly = false;
      recognizerIdle = false;
    }
    final recognizerCommands = _recognizerCommands;
    if (recognizerIdle && recognizerCommands != null && !_recognizerFailed) {
      final stopped = ReceivePort();
      try {
        recognizerCommands.send(['stop', stopped.sendPort]);
        await stopped.first.timeout(const Duration(seconds: 3));
      } on TimeoutException {
        stoppedCleanly = false;
      } finally {
        stopped.close();
      }
    } else if (_recognizerIsolate != null) {
      stoppedCleanly = false;
    }
    _recognizerIsolate?.kill(priority: Isolate.immediate);
    for (final pending in _pendingTranscriptions.values) {
      if (!pending.isCompleted) {
        pending.completeError(StateError('音声認識を停止しました。'));
      }
    }
    _pendingTranscriptions.clear();
    _recognizerPort?.close();
    _recognizerErrors?.close();
    _port?.close();
    _errors?.close();
    await _events.close();
    if (!stoppedCleanly) throw StateError('音声認識の停止を確認できませんでした。');
  }
}

void _vadWorker(List<Object> args) {
  final output = args[0] as SendPort;
  final model = args[1] as String;
  sherpa.VoiceActivityDetector? detector;
  try {
    sherpa.initBindings();
    detector = sherpa.VoiceActivityDetector(
      config: sherpa.VadModelConfig(
        sileroVad: sherpa.SileroVadModelConfig(
          model: model,
          minSilenceDuration: 0.4,
          minSpeechDuration: 0.1,
          maxSpeechDuration: 15,
        ),
        debug: false,
      ),
      bufferSizeInSeconds: 30,
    );
    final vad = detector;
    final gate = args[2] as bool ? AdaptiveVoiceGate() : null;
    final commands = ReceivePort();
    output.send(['ready', commands.sendPort]);
    final window = Float32List(512);
    var windowLength = 0;
    int? firstByte;
    var wasDetected = false;
    var speechVersion = 0;
    commands.listen((Object? value) {
      if (value is! List || value.isEmpty) return;
      if (value[0] == 'stop') {
        vad.free();
        (value[1] as SendPort).send(true);
        commands.close();
        return;
      }
      if (value[0] == 'reset') {
        vad.reset();
        gate?.reset();
        windowLength = 0;
        firstByte = null;
        wasDetected = false;
        output.send(['reset', value[1], ++speechVersion]);
        return;
      }
      if (value[0] != 'pcm') return;
      try {
        final bytes = value[2] as Uint8List;
        for (final byte in bytes) {
          if (firstByte == null) {
            firstByte = byte;
            continue;
          }
          var sample = firstByte! | (byte << 8);
          firstByte = null;
          if (sample >= 32768) sample -= 65536;
          window[windowLength++] = sample / 32768;
          if (windowLength == window.length) {
            gate?.process(window, voiceActive: wasDetected);
            vad.acceptWaveform(window);
            windowLength = 0;
            final detected = vad.isDetected();
            if (detected && !wasDetected) {
              output.send(['started', ++speechVersion]);
            }
            wasDetected = detected;
            while (!vad.isEmpty()) {
              output.send(['segment', speechVersion, vad.front().samples]);
              vad.pop();
            }
          }
        }
        output.send(['ack', value[1], bytes.length]);
      } on Object {
        output.send(['error']);
      }
    });
  } on Object {
    detector?.free();
    output.send(['error']);
  }
}

void _recognizerWorker(List<Object> args) {
  final output = args[0] as SendPort;
  sherpa.OfflineRecognizer? recognizer;
  try {
    sherpa.initBindings();
    recognizer = _createRecognizer(
      args[1] as String,
      args[2] as String,
      args[3] as String,
      args[4] as String,
    );
    final engine = recognizer;
    final commands = ReceivePort();
    output.send(['ready', commands.sendPort]);
    commands.listen((Object? value) {
      if (value is! List || value.isEmpty) return;
      if (value[0] == 'stop') {
        engine.free();
        (value[1] as SendPort).send(true);
        commands.close();
        return;
      }
      if (value[0] != 'transcribe') return;
      final id = value[1] as int;
      try {
        final stream = engine.createStream();
        try {
          stream.acceptWaveform(
            samples: value[2] as Float32List,
            sampleRate: 16000,
          );
          engine.decode(stream);
          output.send(['result', id, engine.getResult(stream).text]);
        } finally {
          stream.free();
        }
      } on Object {
        output.send(['error', id]);
      }
    });
  } on Object {
    recognizer?.free();
    output.send(['error']);
  }
}

sherpa.OfflineRecognizer _createRecognizer(
  String encoder,
  String decoder,
  String tokens,
  String language,
) => sherpa.OfflineRecognizer(
  sherpa.OfflineRecognizerConfig(
    model: sherpa.OfflineModelConfig(
      whisper: sherpa.OfflineWhisperModelConfig(
        encoder: encoder,
        decoder: decoder,
        language: language,
        task: 'transcribe',
      ),
      tokens: tokens,
      modelType: 'whisper',
      numThreads: 2,
      debug: false,
    ),
  ),
);
