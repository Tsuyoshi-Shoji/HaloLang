import 'dart:async';

import 'package:flutter/foundation.dart';

import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/unique_id.dart';
import 'package:halolang/features/calling/domain/on_device_speech.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:halolang/features/calling/domain/text_call_api.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';
import 'package:halolang/features/chat/domain/chat_message.dart';

class OnDeviceCallClient
    implements
        RealtimeCallClient,
        CallMicrophoneLifecycle,
        CallPlaybackLifecycle {
  OnDeviceCallClient(
    this._api,
    SpeechInput input,
    SpeechOutput output, {
    String Function()? id,
    this.responseTimeout = const Duration(seconds: 90),
    this.echoGuardTail = const Duration(milliseconds: 400),
  }) : _input = input,
       _output = output,
       _loadSpeech = null,
       _id = id ?? createUniqueId;

  OnDeviceCallClient.lazy(
    this._api,
    this._loadSpeech, {
    String Function()? id,
    this.responseTimeout = const Duration(seconds: 90),
    this.echoGuardTail = const Duration(milliseconds: 400),
  }) : _input = null,
       _output = null,
       _id = id ?? createUniqueId;

  final TextCallApi _api;
  SpeechInput? _input;
  SpeechOutput? _output;
  final Future<({SpeechInput input, SpeechOutput output})> Function()?
  _loadSpeech;
  final String Function() _id;
  final Duration responseTimeout;
  final Duration echoGuardTail;
  final _events = StreamController<RealtimeCallEvent>.broadcast();
  StreamSubscription<SpeechInputEvent>? _speech;
  StreamSubscription<ChatGenerationEvent>? _generation;
  Completer<String>? _pendingResponse;
  Completer<void>? _remoteDone;
  RealtimeCallRequest? _settings;
  String? _callId;
  String? _conversationId;
  String? _requestId;
  int _epoch = 0;
  bool _closed = false;
  bool _failed = false;
  bool _connecting = false;
  Future<DateTime>? _startRequest;
  Future<void>? _closeFuture;
  Future<void> _cancellation = Future<void>.value();
  Future<void>? _inputReset;
  DateTime? _expiresAt;
  Timer? _expiryTimer;
  int? Function()? _turnGuard;
  bool _microphoneEnabled = false;
  final _history = <ChatHistoryMessage>[];
  DateTime? _speakingUntil;
  int? _synthesisEpoch;
  int _nextPlaybackId = 0;
  final _pendingPlayback = <int, Duration>{};

  @override
  Stream<RealtimeCallEvent> get events => _events.stream;

  @override
  Future<void> connect(RealtimeCallRequest request) async {
    if (_closed || _connecting || _settings != null) {
      throw const RealtimeCallException(RealtimeCallFailureKind.protocol);
    }
    _connecting = true;
    try {
      var input = _input;
      var output = _output;
      if (input == null || output == null) {
        final load = _loadSpeech;
        if (load == null) {
          throw const RealtimeCallException(
            RealtimeCallFailureKind.audioUnavailable,
          );
        }
        final speech = await load();
        if (_closed) {
          await Future.wait([speech.input.close(), speech.output.close()]);
          return;
        }
        input = _input = speech.input;
        output = _output = speech.output;
      }
      await input.prepare(request);
      if (_closed) return;
      await output.prepare(request);
      if (_closed) return;
      final callId = _id();
      final conversationId = _id();
      _callId = callId;
      _history.clear();
      final startRequest = _api.start(
        callId: callId,
        conversationId: conversationId,
        settings: request,
      );
      _startRequest = startRequest;
      final expiresAt = (await startRequest).toUtc();
      if (_closed) return;
      final remaining = expiresAt.difference(DateTime.now().toUtc());
      if (remaining <= Duration.zero) {
        throw const RealtimeCallException(
          RealtimeCallFailureKind.sessionExpired,
        );
      }
      _expiresAt = expiresAt;
      _expiryTimer = Timer(remaining, _expire);
      _settings = request;
      _conversationId = conversationId;
      _speech = input.events.listen(
        _onSpeech,
        onError: (Object error, StackTrace stack) => _fail(
          const RealtimeCallException(RealtimeCallFailureKind.audioUnavailable),
        ),
      );
      _events.add(const RealtimeCallConnected());
    } on ChatApiException catch (error) {
      if (kDebugMode) {
        debugPrint(
          'on_device_call_start_failure cause=chat:${error.kind.name}',
        );
      }
      throw RealtimeCallException(_failureKind(error.kind));
    } on RealtimeCallException catch (error) {
      if (kDebugMode) {
        debugPrint('on_device_call_start_failure kind=${error.kind.name}');
      }
      rethrow;
    } on Object catch (error) {
      if (kDebugMode) {
        debugPrint('on_device_call_start_failure cause=${error.runtimeType}');
      }
      throw const RealtimeCallException(
        RealtimeCallFailureKind.audioUnavailable,
      );
    } finally {
      _connecting = false;
    }
  }

  void _onSpeech(SpeechInputEvent event) {
    final generation = _turnGuard?.call();
    if (_closed ||
        _failed ||
        !_microphoneEnabled ||
        _requestId != null ||
        generation == null ||
        event.generation != _input?.generation ||
        _settings == null ||
        _checkExpiration()) {
      return;
    }
    switch (event) {
      case SpeechStarted():
        _interrupt();
      case SpeechRecognized(:final text):
        if (text.trim().isNotEmpty) {
          _events.add(
            RealtimeCallTranscript(
              role: RealtimeCallRole.user,
              text: text.trim(),
            ),
          );
          unawaited(_respond(text.trim(), _epoch, generation));
        }
    }
  }

  void _interrupt() {
    _epoch++;
    _synthesisEpoch = null;
    _pendingPlayback.clear();
    _events.add(const RealtimeCallPlaybackInterrupted());
    final requestId = _requestId;
    final callId = _callId;
    _requestId = null;
    final generation = _generation;
    _generation = null;
    final remoteDone = _remoteDone;
    final pending = _pendingResponse;
    _pendingResponse = null;
    if (pending != null && !pending.isCompleted) {
      pending.completeError(
        const ChatApiException(ChatFailureKind.interrupted),
      );
    }
    if (generation != null || (callId != null && requestId != null)) {
      _cancellation = _cancellation.then((_) async {
        try {
          if (callId != null && requestId != null) {
            await _api.cancel(callId: callId, requestId: requestId);
          }
          if (remoteDone != null) {
            await remoteDone.future.timeout(const Duration(seconds: 90));
          }
        } finally {
          await generation?.cancel();
        }
      });
      unawaited(
        _cancellation.catchError((Object error) {
          _fail(error);
        }),
      );
    }
  }

  Future<void> _respond(String text, int epoch, int generation) async {
    try {
      await _cancellation;
      final settings = _settings;
      final callId = _callId;
      final conversationId = _conversationId;
      if (_closed ||
          _failed ||
          _checkExpiration() ||
          epoch != _epoch ||
          !_microphoneEnabled ||
          _turnGuard?.call() != generation ||
          settings == null ||
          callId == null ||
          conversationId == null) {
        return;
      }
      if (_requestId != null) {
        throw const RealtimeCallException(RealtimeCallFailureKind.protocol);
      }
      final requestId = _id();
      _requestId = requestId;
      final turnWatch = Stopwatch()..start();
      final language = switch (settings.learningLanguage) {
        LearningLanguage.zh => 'zh_hans',
        LearningLanguage.ja => 'ja',
        LearningLanguage.en => 'en',
        LearningLanguage.ko => 'ko',
      };
      final buffer = StringBuffer();
      final done = Completer<String>();
      final remoteDone = Completer<void>();
      var transportFailed = false;
      var terminalResponse = false;
      _pendingResponse = done;
      _remoteDone = remoteDone;
      _generation = _api
          .generate(
            callId: callId,
            request: ChatGenerationRequest(
              requestId: requestId,
              conversationId: conversationId,
              partnerId: '${language}_${settings.voiceType.name}',
              learningLanguage: settings.learningLanguage,
              voiceType: settings.voiceType.name,
              conversationMode: settings.conversationMode,
              messageId: _id(),
              messageText: text,
              history: List.unmodifiable(_history),
            ),
          )
          .listen(
            (event) {
              if (event is ChatResponseCompleted) terminalResponse = true;
              if (epoch != _epoch || _closed || _failed || _checkExpiration()) {
                return;
              }
              switch (event) {
                case ChatResponseStarted():
                  break;
                case ChatResponseDelta(:final text):
                  buffer.write(text);
                case ChatResponseCompleted():
                  if (!done.isCompleted) done.complete(buffer.toString());
              }
            },
            onError: (Object error, StackTrace stack) {
              if (error is! ChatApiException ||
                  error.kind == ChatFailureKind.network ||
                  error.kind == ChatFailureKind.timeout ||
                  error.kind == ChatFailureKind.interrupted ||
                  error.kind == ChatFailureKind.protocol ||
                  error.kind == ChatFailureKind.serviceUnavailable ||
                  error.kind == ChatFailureKind.unknown) {
                transportFailed = true;
              } else {
                terminalResponse = true;
              }
              if (!done.isCompleted) done.completeError(error, stack);
            },
            onDone: () {
              if (!transportFailed &&
                  terminalResponse &&
                  !remoteDone.isCompleted) {
                remoteDone.complete();
              }
              if (!done.isCompleted) {
                done.completeError(
                  const ChatApiException(ChatFailureKind.interrupted),
                );
              }
            },
          );
      final answer = await done.future.timeout(responseTimeout);
      final generateMs = turnWatch.elapsedMilliseconds;
      if (_closed || _failed || _checkExpiration() || epoch != _epoch) return;
      await _resetInput();
      if (_closed || _failed || _checkExpiration() || epoch != _epoch) return;
      _requestId = null;
      _generation = null;
      _pendingResponse = null;
      _remoteDone = null;
      if (answer.trim().isEmpty) {
        throw const RealtimeCallException(RealtimeCallFailureKind.protocol);
      }
      _history
        ..add(ChatHistoryMessage(role: ChatMessageRole.user, text: text))
        ..add(
          ChatHistoryMessage(role: ChatMessageRole.assistant, text: answer),
        );
      while (_history.length > 20 ||
          _history.fold<int>(
                0,
                (total, message) => total + message.text.length,
              ) >
              12000) {
        _history.removeAt(0);
      }
      final output = _output;
      if (output == null) {
        throw const RealtimeCallException(
          RealtimeCallFailureKind.audioUnavailable,
        );
      }
      var first = true;
      try {
        for (final sentence in _sentences(answer)) {
          final speech = await output.synthesize(sentence);
          if (_closed || _failed || _checkExpiration() || epoch != _epoch) {
            return;
          }
          final pcm = pcm16At24Khz(speech);
          if (pcm.isEmpty) {
            throw const RealtimeCallException(
              RealtimeCallFailureKind.audioUnavailable,
            );
          }
          if (first) {
            if (kDebugMode) {
              debugPrint(
                'call_timing generate_ms=$generateMs '
                'tts_ms=${turnWatch.elapsedMilliseconds - generateMs} '
                'answer_chars=${answer.length}',
              );
            }
            _synthesisEpoch = epoch;
            _events.add(
              RealtimeCallTranscript(
                role: RealtimeCallRole.assistant,
                text: answer,
              ),
            );
            first = false;
          }
          final playbackId = _nextPlaybackId++;
          _pendingPlayback[playbackId] = Duration(
            microseconds: pcm.length ~/ 2 * 1000000 ~/ 24000,
          );
          _events.add(RealtimeCallAudioChunk(pcm, playbackId: playbackId));
        }
      } finally {
        if (_synthesisEpoch == epoch) _synthesisEpoch = null;
      }
    } on Object catch (error) {
      if (!_closed && epoch == _epoch) {
        _fail(error);
      }
    }
  }

  bool _checkExpiration() {
    final expiresAt = _expiresAt;
    if (expiresAt == null || DateTime.now().toUtc().isBefore(expiresAt)) {
      return false;
    }
    _expire();
    return true;
  }

  void _expire() {
    if (_closed || _failed) return;
    _epoch++;
    _fail(const RealtimeCallException(RealtimeCallFailureKind.sessionExpired));
  }

  void _fail(Object error) {
    if (_closed || _failed) return;
    _failed = true;
    final kind = switch (error) {
      ChatApiException(:final kind) => _failureKind(kind),
      RealtimeCallException(:final kind) => kind,
      TimeoutException() => RealtimeCallFailureKind.connection,
      _ => RealtimeCallFailureKind.audioUnavailable,
    };
    if (kDebugMode) {
      debugPrint(
        'on_device_call_failure kind=${kind.name} cause=${switch (error) {
          ChatApiException(:final kind) => 'chat:${kind.name}',
          _ => error.runtimeType.toString(),
        }}',
      );
    }
    if (kind == RealtimeCallFailureKind.safetyCheckUnavailable) {
      _events.add(const RealtimeCallSafetyBlocked());
    }
    _events.add(RealtimeCallFailed(kind));
  }

  @override
  void playbackStarted(int id) {
    final duration = _pendingPlayback[id];
    if (duration == null) return;
    final now = DateTime.now();
    final previousEnd = _speakingUntil?.subtract(echoGuardTail);
    final start = previousEnd != null && previousEnd.isAfter(now)
        ? previousEnd
        : now;
    _speakingUntil = start.add(duration + echoGuardTail);
  }

  @override
  void playbackFinished(int id) {
    if (_pendingPlayback.remove(id) == null) return;
    final end = DateTime.now().add(echoGuardTail);
    final previousEnd = _speakingUntil;
    if (previousEnd == null || end.isAfter(previousEnd)) {
      _speakingUntil = end;
    }
  }

  @override
  Future<void> sendAudio(Uint8List bytes) async {
    if (_closed || _failed || _settings == null || _checkExpiration()) return;
    if (_requestId != null) return;
    final speakingUntil = _speakingUntil;
    const experimentalBargeIn =
        kDebugMode && bool.fromEnvironment('VOICE_EXPERIMENTAL_BARGE_IN');
    if (!experimentalBargeIn &&
        (_synthesisEpoch != null ||
            _pendingPlayback.isNotEmpty ||
            (speakingUntil != null &&
                DateTime.now().isBefore(speakingUntil)))) {
      return;
    }
    try {
      final input = _input;
      if (input == null) {
        throw const RealtimeCallException(
          RealtimeCallFailureKind.audioUnavailable,
        );
      }
      await input.acceptPcm16(bytes);
    } on Object {
      throw const RealtimeCallException(
        RealtimeCallFailureKind.audioUnavailable,
      );
    }
  }

  @override
  void setTurnGuard(int? Function() currentGeneration) {
    _turnGuard = currentGeneration;
  }

  @override
  void resumeMicrophone() {
    if (!_closed && !_failed) _microphoneEnabled = true;
  }

  @override
  Future<void> resetMicrophone() {
    _microphoneEnabled = false;
    _interrupt();
    return _resetInput();
  }

  Future<void> _resetInput() {
    final pending = _inputReset;
    if (pending != null) return pending;
    final input = _input;
    if (input == null) {
      throw const RealtimeCallException(
        RealtimeCallFailureKind.audioUnavailable,
      );
    }
    final reset = input.reset().whenComplete(() => _inputReset = null);
    _inputReset = reset;
    return reset;
  }

  @override
  Future<void> close() => _closeFuture ??= _close();

  Future<void> _close() async {
    _closed = true;
    _history.clear();
    _pendingPlayback.clear();
    _expiryTimer?.cancel();
    _expiryTimer = null;
    _epoch++;
    final callId = _callId;
    final pending = _pendingResponse;
    _pendingResponse = null;
    if (pending != null && !pending.isCompleted) {
      pending.completeError(
        const ChatApiException(ChatFailureKind.interrupted),
      );
    }
    final remoteDone = _remoteDone;
    if (remoteDone != null && !remoteDone.isCompleted) remoteDone.complete();
    var failed = false;
    Future<void> cleanup(Future<void> Function() action) async {
      try {
        await action();
      } on Object {
        failed = true;
      }
    }

    await Future.wait([
      cleanup(() async => _speech?.cancel()),
      cleanup(() async => _generation?.cancel()),
      cleanup(() async => _input?.close()),
      cleanup(() async => _output?.close()),
      cleanup(() async {
        var startRejected = false;
        try {
          await _startRequest;
        } on ChatApiException catch (error) {
          // サーバーが開始を明確に拒否した場合は通話が作られていない。
          startRejected = _startRejectedKinds.contains(error.kind);
        } on Object {
          // 開始応答の喪失時も、作成された可能性のある通話を終了する。
        }
        if (callId == null || startRejected) return;
        try {
          await _api.end(callId);
        } on ChatApiException catch (error) {
          // 404 は対象の通話が既に有効でないことを示すため、終了済みとして扱う。
          if (error.kind != ChatFailureKind.conversationUnavailable) rethrow;
        }
      }),
      cleanup(() => _cancellation),
    ]);
    await _events.close();
    if (failed) {
      throw const RealtimeCallException(
        RealtimeCallFailureKind.stopUnconfirmed,
      );
    }
  }
}

Iterable<String> _sentences(String text) sync* {
  final boundaries = RegExp(
    r'''(?:[。！？!?]+|[.]+(?=\s|$|["')\]”’」』】]))["')\]”’」』】]*''',
  );
  final abbreviation = RegExp(
    r'\b(?:mr|mrs|ms|dr|prof|sr|jr|vs|e\.g|i\.e)\.$',
    caseSensitive: false,
  );
  var start = 0;
  for (final match in boundaries.allMatches(text)) {
    if (match.end < text.length &&
        abbreviation.hasMatch(text.substring(start, match.end).trim())) {
      continue;
    }
    final sentence = text.substring(start, match.end).trim();
    if (sentence.isNotEmpty) yield sentence;
    start = match.end;
  }
  final remaining = text.substring(start).trim();
  if (remaining.isNotEmpty) yield remaining;
}

const _startRejectedKinds = {
  ChatFailureKind.authentication,
  ChatFailureKind.featureUnavailable,
  ChatFailureKind.conflict,
  ChatFailureKind.invalidInput,
  ChatFailureKind.rateLimited,
  ChatFailureKind.quotaExceeded,
  ChatFailureKind.conversationUnavailable,
};

RealtimeCallFailureKind _failureKind(ChatFailureKind kind) => switch (kind) {
  ChatFailureKind.authentication ||
  ChatFailureKind.appCheck => RealtimeCallFailureKind.notAuthorized,
  ChatFailureKind.featureUnavailable => RealtimeCallFailureKind.featurePaused,
  ChatFailureKind.safetyBlocked =>
    RealtimeCallFailureKind.safetyCheckUnavailable,
  ChatFailureKind.protocol ||
  ChatFailureKind.invalidInput => RealtimeCallFailureKind.protocol,
  ChatFailureKind.network ||
  ChatFailureKind.timeout ||
  ChatFailureKind.interrupted => RealtimeCallFailureKind.connection,
  ChatFailureKind.rateLimited => RealtimeCallFailureKind.rateLimited,
  ChatFailureKind.serviceUnavailable => RealtimeCallFailureKind.callCapacity,
  ChatFailureKind.quotaExceeded => RealtimeCallFailureKind.monthlyCostLimit,
  _ => RealtimeCallFailureKind.unavailable,
};

Uint8List pcm16At24Khz(SynthesizedSpeech speech) {
  if (speech.sampleRate <= 0 ||
      speech.samples.isEmpty ||
      speech.samples.length > speech.sampleRate * 120) {
    throw const RealtimeCallException(RealtimeCallFailureKind.audioUnavailable);
  }
  final length = (speech.samples.length * 24000 / speech.sampleRate).round();
  final bytes = ByteData(length * 2);
  for (var index = 0; index < length; index++) {
    final position = index * speech.sampleRate / 24000;
    final lower = position.floor().clamp(0, speech.samples.length - 1);
    final upper = (lower + 1).clamp(0, speech.samples.length - 1);
    final fraction = position - lower;
    final sample =
        speech.samples[lower] * (1 - fraction) +
        speech.samples[upper] * fraction;
    if (!sample.isFinite) {
      throw const RealtimeCallException(
        RealtimeCallFailureKind.audioUnavailable,
      );
    }
    bytes.setInt16(
      index * 2,
      (sample.clamp(-1.0, 1.0) * 32767).round(),
      Endian.little,
    );
  }
  return bytes.buffer.asUint8List();
}
