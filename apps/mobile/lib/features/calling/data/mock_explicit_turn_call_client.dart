import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/foundation.dart' show kDebugMode;
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/unique_id.dart';
import 'package:halolang/features/calling/domain/call_start_permit.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

/// 注入された模擬ソケットだけを使い、リリースでは利用できない。
class MockExplicitTurnCallClient
    implements
        RealtimeCallClient,
        RealtimeCallTurnControl,
        ManualCallMicrophoneLifecycle,
        CallMicrophoneLifecycle,
        CallPlaybackLifecycle {
  MockExplicitTurnCallClient({
    required this.endpoint,
    required this.connectSocket,
  });

  final Uri endpoint;
  final WebSocketChannel Function(Uri) connectSocket;
  final _events = StreamController<RealtimeCallEvent>.broadcast();
  final _base64 = RegExp(
    r'^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$',
  );
  WebSocketChannel? _channel;
  StreamSubscription<Object?>? _subscription;
  Completer<void>? _connected;
  Completer<bool>? _ended;
  int? Function()? _turnGuard;
  bool _active = false;
  bool _ending = false;
  bool _terminal = false;
  bool _microphoneEnabled = false;
  bool _awaitingResponse = false;
  bool _awaitingInputStopped = false;
  bool _responseReceived = false;
  bool _playbackComplete = false;
  int _inputBytes = 0;
  int _playbackId = 0;
  int? _pendingPlaybackId;

  @override
  Stream<RealtimeCallEvent> get events => _events.stream;

  @override
  Future<void> connect(RealtimeCallRequest request) => _connect(request);

  Future<void> connectWithPermit(
    CallStartPermit permit,
    RealtimeCallRequest request,
  ) => _connect(request, permit: permit);

  Future<void> _connect(
    RealtimeCallRequest request, {
    CallStartPermit? permit,
  }) async {
    if (!kDebugMode ||
        endpoint.scheme != 'wss' ||
        endpoint.host != 'localhost' ||
        endpoint.path != '/v1/mock/qwen-call' ||
        endpoint.hasQuery ||
        endpoint.hasFragment ||
        _terminal ||
        _channel != null) {
      throw const RealtimeCallException(RealtimeCallFailureKind.notConfigured);
    }
    final connected = Completer<void>();
    _connected = connected;
    try {
      final channel = connectSocket(endpoint);
      _channel = channel;
      _subscription = channel.stream.listen(
        _handleMessage,
        onError: (Object _) => _fail(RealtimeCallFailureKind.connection),
        onDone: _handleClosed,
      );
      await channel.ready.timeout(const Duration(seconds: 10));
      channel.sink.add(
        jsonEncode({
          'type': 'call.start',
          'accessToken': 'mock-token',
          'callId': permit?.callId ?? createUniqueId(),
          if (permit != null) 'startPermit': permit.permit,
          'idempotencyKey': createUniqueId(),
          'learningLanguage': switch (request.learningLanguage) {
            LearningLanguage.ja => 'ja',
            LearningLanguage.en => 'en',
            LearningLanguage.zh => 'zh-Hans',
            LearningLanguage.ko => 'ko',
          },
          'conversationMode': request.conversationMode.name,
          'voiceType': request.voiceType.name,
          if (request.scenario != null) 'scenario': request.scenario?.toJson(),
        }),
      );
      await connected.future.timeout(const Duration(seconds: 30));
    } on Object {
      await _closeSocket();
      rethrow;
    }
  }

  @override
  Future<void> sendAudio(Uint8List bytes) async {
    if (!_active ||
        _ending ||
        !_microphoneEnabled ||
        _turnGuard?.call() == null ||
        _awaitingResponse ||
        bytes.isEmpty) {
      return;
    }
    if (bytes.length.isOdd || _inputBytes + bytes.length > 960000) {
      _fail(RealtimeCallFailureKind.protocol);
      return;
    }
    final channel = _channel;
    if (channel == null) return;
    for (var offset = 0; offset < bytes.length; offset += 32000) {
      final end = offset + 32000 < bytes.length ? offset + 32000 : bytes.length;
      channel.sink.add(
        jsonEncode({
          'type': 'input_audio.append',
          'audio': base64Encode(bytes.sublist(offset, end)),
        }),
      );
    }
    _inputBytes += bytes.length;
  }

  @override
  void setTurnGuard(int? Function() currentGeneration) {
    _turnGuard = currentGeneration;
  }

  @override
  void resumeMicrophone() {
    _microphoneEnabled = true;
    _resumeIfReady();
  }

  @override
  void prepareInputTurn() {
    _microphoneEnabled = false;
  }

  @override
  Future<void> finishInputTurn() async {
    if (!_active || _ending || _awaitingResponse || _inputBytes == 0) return;
    _awaitingResponse = true;
    _awaitingInputStopped = true;
    _responseReceived = false;
    _inputBytes = 0;
    _channel?.sink.add(jsonEncode({'type': 'input_audio.commit'}));
  }

  @override
  Future<void> resetMicrophone() async {
    _microphoneEnabled = false;
    if (_active && !_ending && !_awaitingResponse) {
      _channel?.sink.add(jsonEncode({'type': 'input_audio.clear'}));
      _inputBytes = 0;
    }
  }

  @override
  void playbackStarted(int id) {}

  @override
  void playbackFinished(int id) {
    if (_pendingPlaybackId != id || !_active || _ending) return;
    _pendingPlaybackId = null;
    _playbackComplete = true;
    _resumeIfReady();
  }

  void _resumeIfReady() {
    if (!_active ||
        _ending ||
        !_microphoneEnabled ||
        _turnGuard?.call() == null ||
        !_playbackComplete) {
      return;
    }
    _channel?.sink.add(jsonEncode({'type': 'call.input.resume'}));
    _playbackComplete = false;
    _awaitingResponse = false;
  }

  @override
  Future<void> close() async {
    final channel = _channel;
    if (channel == null) return;
    var confirmed = false;
    if (_active && !_ending) {
      _ending = true;
      _microphoneEnabled = false;
      final ended = Completer<bool>();
      _ended = ended;
      channel.sink.add(jsonEncode({'type': 'call.end'}));
      try {
        confirmed = await ended.future.timeout(const Duration(seconds: 3));
      } on TimeoutException {
        confirmed = false;
      }
    }
    await _closeSocket();
    if (!confirmed) {
      throw const RealtimeCallException(
        RealtimeCallFailureKind.stopUnconfirmed,
      );
    }
  }

  void _handleMessage(Object? raw) {
    if (_terminal) return;
    if (raw is! String || utf8.encode(raw).length > 2 * 1024 * 1024) {
      _fail(RealtimeCallFailureKind.protocol);
      return;
    }
    Object? parsed;
    try {
      parsed = jsonDecode(raw);
    } on FormatException {
      _fail(RealtimeCallFailureKind.protocol);
      return;
    }
    if (parsed is! Map<String, Object?>) {
      _fail(RealtimeCallFailureKind.protocol);
      return;
    }
    if (_ending &&
        parsed['type'] != 'call.ended' &&
        parsed['type'] != 'call.error') {
      return;
    }
    switch (parsed['type']) {
      case 'call.connected':
        if (_active || _ending) return _fail(RealtimeCallFailureKind.protocol);
        _active = true;
        final connected = _connected;
        if (connected != null && !connected.isCompleted) connected.complete();
        _events.add(const RealtimeCallConnected());
      case 'call.input_stopped':
        if (!_active || !_awaitingInputStopped) {
          return _fail(RealtimeCallFailureKind.protocol);
        }
        _awaitingInputStopped = false;
      case 'call.transcript':
        final text = parsed['text'];
        if (!_active ||
            !_awaitingResponse ||
            _awaitingInputStopped ||
            _responseReceived ||
            parsed['role'] != 'user' ||
            text is! String ||
            text.trim().isEmpty ||
            text.length > 4000) {
          return _fail(RealtimeCallFailureKind.protocol);
        }
        _events.add(
          RealtimeCallTranscript(role: RealtimeCallRole.user, text: text),
        );
      case 'call.response':
        final encoded = parsed['audio'];
        final transcript = parsed['transcript'];
        if (!_active ||
            !_awaitingResponse ||
            _awaitingInputStopped ||
            _responseReceived ||
            _pendingPlaybackId != null ||
            encoded is! String ||
            encoded.isEmpty ||
            encoded.length > 1920000 ||
            !_base64.hasMatch(encoded) ||
            transcript is! String ||
            transcript.trim().isEmpty ||
            transcript.length > 4000) {
          return _fail(RealtimeCallFailureKind.protocol);
        }
        final audio = base64Decode(encoded);
        if (audio.isEmpty || audio.length.isOdd || audio.length > 1440000) {
          return _fail(RealtimeCallFailureKind.protocol);
        }
        _responseReceived = true;
        _events.add(
          RealtimeCallTranscript(
            role: RealtimeCallRole.assistant,
            text: transcript,
          ),
        );
        final id = ++_playbackId;
        _pendingPlaybackId = id;
        _events.add(RealtimeCallAudioChunk(audio, playbackId: id));
      case 'call.safety_blocked':
        if (!_active || !_awaitingResponse) {
          return _fail(RealtimeCallFailureKind.protocol);
        }
        _microphoneEnabled = false;
        _events.add(const RealtimeCallSafetyBlocked());
        _fail(RealtimeCallFailureKind.safetyCheckUnavailable);
      case 'call.error':
        _fail(
          parsed['code'] == 'SAFETY_CHECK_UNAVAILABLE'
              ? RealtimeCallFailureKind.safetyCheckUnavailable
              : RealtimeCallFailureKind.unavailable,
        );
      case 'call.ended':
        _terminal = true;
        _active = false;
        _microphoneEnabled = false;
        final confirmed =
            parsed['stopConfirmed'] == true &&
            parsed['settlement'] == 'settled';
        final ended = _ended;
        if (ended != null && !ended.isCompleted) {
          ended.complete(confirmed);
        }
        if (confirmed) {
          _events.add(const RealtimeCallEnded());
        } else {
          _events.add(
            const RealtimeCallFailed(RealtimeCallFailureKind.stopUnconfirmed),
          );
        }
      default:
        _fail(RealtimeCallFailureKind.protocol);
    }
  }

  void _handleClosed() {
    final ended = _ended;
    if (ended != null && !ended.isCompleted) {
      ended.complete(false);
    } else if (_active) {
      _fail(RealtimeCallFailureKind.connection);
    }
  }

  void _fail(RealtimeCallFailureKind kind) {
    if (_terminal) return;
    _terminal = true;
    _active = false;
    _microphoneEnabled = false;
    _events.add(RealtimeCallFailed(kind));
    final connected = _connected;
    if (connected != null && !connected.isCompleted) {
      connected.completeError(RealtimeCallException(kind));
    }
    final ended = _ended;
    if (ended != null && !ended.isCompleted) ended.complete(false);
  }

  Future<void> _closeSocket() async {
    _active = false;
    _microphoneEnabled = false;
    await _subscription?.cancel();
    _subscription = null;
    final channel = _channel;
    _channel = null;
    await channel?.sink.close();
  }
}
