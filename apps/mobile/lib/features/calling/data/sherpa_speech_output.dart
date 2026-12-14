import 'dart:async';
import 'dart:io';
import 'dart:isolate';
import 'package:flutter/foundation.dart';
import 'package:halolang/features/calling/domain/on_device_speech.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:sherpa_onnx/sherpa_onnx.dart' as sherpa;

class SherpaVoiceModel {
  const SherpaVoiceModel({
    required this.config,
    required this.files,
    required this.generation,
  });

  final sherpa.OfflineTtsConfig config;
  final List<String> files;
  final sherpa.OfflineTtsGenerationConfig generation;
}

class SherpaSpeechOutput implements SpeechOutput {
  SherpaSpeechOutput(this._selectModel) : _workerEntrypoint = _ttsWorker;

  @visibleForTesting
  SherpaSpeechOutput.withWorker(this._selectModel, this._workerEntrypoint);

  final SherpaVoiceModel? Function(RealtimeCallRequest) _selectModel;
  final void Function(List<Object>) _workerEntrypoint;
  SherpaVoiceModel? _model;
  bool _closed = false;
  ReceivePort? _port;
  ReceivePort? _errors;
  Isolate? _isolate;
  SendPort? _commands;
  final _pending = <int, Completer<SynthesizedSpeech>>{};
  int _nextId = 0;
  bool _workerFailed = false;
  Future<void> _work = Future<void>.value();
  Future<void>? _prepareFuture;
  Future<void>? _closeFuture;

  @override
  Future<void> prepare(RealtimeCallRequest settings) =>
      _prepareFuture ??= _prepare(settings);

  Future<void> _prepare(RealtimeCallRequest settings) async {
    if (_closed) throw StateError('音声合成は停止中です。');
    final model = _selectModel(settings);
    if (model == null || model.files.isEmpty || model.generation.sid < 0) {
      throw StateError('対応する音声合成モデルがありません。');
    }
    for (final path in model.files) {
      if (path.isEmpty || !await File(path).exists()) {
        throw StateError('音声合成モデルが準備されていません。');
      }
      if (_closed) throw StateError('音声合成は停止中です。');
    }
    final config = model.config;
    final speakerId = model.generation.sid;
    final validation = _startWorker(config, speakerId);
    _work = validation.then<void>((_) {}, onError: (Object _, StackTrace _) {});
    await validation;
    if (_closed) throw StateError('音声合成は停止中です。');
    _model = model;
  }

  Future<void> _startWorker(
    sherpa.OfflineTtsConfig config,
    int speakerId,
  ) async {
    final ready = Completer<void>();
    final port = ReceivePort();
    final errors = ReceivePort();
    _port = port;
    _errors = errors;
    void fail() {
      _workerFailed = true;
      final error = StateError('音声合成の処理に失敗しました。');
      if (!ready.isCompleted) ready.completeError(error);
      for (final pending in _pending.values) {
        if (!pending.isCompleted) pending.completeError(error);
      }
      _pending.clear();
    }

    errors.listen((Object? _) => fail());
    port.listen((Object? value) {
      if (value is! List || value.isEmpty) return;
      switch (value[0]) {
        case 'ready':
          _commands = value[1] as SendPort;
          if (!ready.isCompleted) ready.complete();
        case 'audio':
          _pending
              .remove(value[1] as int)
              ?.complete(
                SynthesizedSpeech(
                  samples: value[2] as Float32List,
                  sampleRate: value[3] as int,
                ),
              );
        case 'error':
          if (value.length == 1) {
            fail();
          } else {
            _pending
                .remove(value[1] as int)
                ?.completeError(StateError('音声合成の処理に失敗しました。'));
          }
      }
    });
    _isolate = await Isolate.spawn(
      _workerEntrypoint,
      [port.sendPort, config, speakerId],
      onError: errors.sendPort,
      errorsAreFatal: true,
    );
    await ready.future.timeout(const Duration(seconds: 30));
  }

  @override
  Future<SynthesizedSpeech> synthesize(String text) async {
    final model = _model;
    if (_closed || model == null || text.trim().isEmpty) {
      throw StateError('音声合成の状態が不正です。');
    }
    final generation = model.generation;
    final resultFuture = _work.then((_) {
      final commands = _commands;
      if (_closed || _workerFailed || commands == null) {
        throw StateError('音声合成は停止中です。');
      }
      final id = _nextId++;
      final result = Completer<SynthesizedSpeech>();
      _pending[id] = result;
      commands.send(['generate', id, generation, text]);
      return result.future;
    });
    _work = resultFuture.then<void>(
      (_) {},
      onError: (Object _, StackTrace _) {},
    );
    final result = await resultFuture;
    if (_closed) throw StateError('音声合成を停止しました。');
    return result;
  }

  @override
  Future<void> close() => _closeFuture ??= _close();

  Future<void> _close() async {
    _closed = true;
    _model = null;
    var stoppedCleanly = true;
    try {
      await _prepareFuture;
    } on Object {
      // 起動途中の処理が終わってから後片付けする。
    }
    try {
      await _work.timeout(const Duration(seconds: 90));
      final commands = _commands;
      if (commands != null && !_workerFailed) {
        final stopped = ReceivePort();
        try {
          commands.send(['stop', stopped.sendPort]);
          await stopped.first.timeout(const Duration(seconds: 3));
        } finally {
          stopped.close();
        }
      } else if (_isolate != null) {
        stoppedCleanly = false;
      }
    } on TimeoutException {
      stoppedCleanly = false;
    } finally {
      _isolate?.kill(priority: Isolate.immediate);
      for (final pending in _pending.values) {
        if (!pending.isCompleted) {
          pending.completeError(StateError('音声合成を停止しました。'));
        }
      }
      _pending.clear();
      _port?.close();
      _errors?.close();
    }
    if (!stoppedCleanly) throw StateError('音声合成の停止を確認できませんでした。');
  }
}

void _ttsWorker(List<Object> args) {
  final output = args[0] as SendPort;
  sherpa.OfflineTts? tts;
  try {
    sherpa.initBindings();
    tts = sherpa.OfflineTts(args[1] as sherpa.OfflineTtsConfig);
    final speakerId = args[2] as int;
    if (speakerId >= tts.numSpeakers || tts.sampleRate <= 0) {
      throw StateError('音声の話者設定が不正です。');
    }
    final engine = tts;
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
      if (value[0] != 'generate') return;
      final id = value[1] as int;
      try {
        final generation = value[2] as sherpa.OfflineTtsGenerationConfig;
        if (generation.sid < 0 || generation.sid >= engine.numSpeakers) {
          throw StateError('音声の話者設定が不正です。');
        }
        final audio = engine.generateWithConfig(
          text: value[3] as String,
          config: generation,
        );
        if (audio.samples.isEmpty ||
            audio.sampleRate <= 0 ||
            audio.samples.any((sample) => !sample.isFinite)) {
          throw StateError('音声合成の結果が不正です。');
        }
        output.send([
          'audio',
          id,
          Float32List.fromList(audio.samples),
          audio.sampleRate,
        ]);
      } on Object {
        output.send(['error', id]);
      }
    });
  } on Object {
    tts?.free();
    output.send(['error']);
  }
}
