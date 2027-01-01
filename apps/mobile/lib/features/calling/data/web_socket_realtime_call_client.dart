import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/foundation.dart' show kDebugMode;
import 'package:halolang/core/device/domain/device_attestation.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/unique_id.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/features/calling/application/call_start_coordinator.dart';
import 'package:halolang/features/calling/data/realtime_socket.dart';
import 'package:halolang/features/calling/domain/call_start_permit.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

part 'closed_test_call_client.dart';

class WebSocketRealtimeCallClient
    implements
        RealtimeCallClient,
        CallMicrophoneLifecycle,
        CallPlaybackLifecycle {
  factory WebSocketRealtimeCallClient({
    required Uri endpoint,
    required AccessTokenProvider authorizer,
    required String localCaBase64,
    WebSocketChannel Function(Uri, {required String localCaBase64})?
    socketConnector,
  }) => WebSocketRealtimeCallClient._(
    endpoint: endpoint,
    authorizer: authorizer,
    localCaBase64: localCaBase64,
    socketConnector: socketConnector ?? connectRealtimeSocket,
  );

  WebSocketRealtimeCallClient._({
    required this._endpoint,
    required this._authorizer,
    required this._localCaBase64,
    required this._socketConnector,
  }) {
    if (_endpoint.scheme != 'wss' ||
        _endpoint.host.isEmpty ||
        _endpoint.userInfo.isNotEmpty ||
        _endpoint.hasQuery ||
        _endpoint.hasFragment) {
      throw ArgumentError('通話中継には認証情報やクエリを含まないWSS URLが必要です。');
    }
  }

  final Uri _endpoint;
  final AccessTokenProvider _authorizer;
  final String _localCaBase64;
  final WebSocketChannel Function(Uri, {required String localCaBase64})
  _socketConnector;
  final StreamController<RealtimeCallEvent> _events =
      StreamController<RealtimeCallEvent>.broadcast();

  WebSocketChannel? _channel;
  StreamSubscription<Object?>? _subscription;
  Completer<void>? _connected;
  Completer<bool>? _ended;
  Future<void>? _closeOperation;
  RealtimeCallFailureKind? _connectionFailure;
  bool _isConnected = false;
  bool _startSent = false;
  bool _usesPermit = false;
  bool _collectFeedback = false;
  int _responseSequence = 0;
  bool _isClosing = false;
  bool _microphoneEnabled = false;
  bool _awaitingResponse = false;
  bool _turnResolved = false;
  bool _terminalFailure = false;
  bool _canResume = false;
  int? Function()? _turnGuard;
  Timer? _resumeTimer;
  int _nextPlaybackId = 0;
  int? _pendingPlaybackId;

  @override
  Stream<RealtimeCallEvent> get events => _events.stream;

  @override
  Future<void> connect(RealtimeCallRequest request) async {
    if (!kDebugMode ||
        !const {
          'localhost',
          '127.0.0.1',
          '10.0.2.2',
        }.contains(_endpoint.host) ||
        _endpoint.path != '/v1/validation/qwen-call') {
      throw const RealtimeCallException(RealtimeCallFailureKind.notConfigured);
    }
    await _connect(request);
  }

  Future<void> _connect(
    RealtimeCallRequest request, {
    CallStartPermit? permit,
    Future<bool> Function()? canStart,
  }) async {
    if (_connected != null || _closeOperation != null) {
      throw const RealtimeCallException(RealtimeCallFailureKind.protocol);
    }
    _isConnected = false;
    _startSent = false;
    _usesPermit = permit != null;
    _collectFeedback = request.collectFeedback;
    _responseSequence = 0;
    _isClosing = false;
    _connectionFailure = null;
    _terminalFailure = false;
    _turnResolved = false;
    final connected = Completer<void>();
    _connected = connected;
    try {
      final accessToken = await _authorizer.accessToken();
      // 認証やソケットの準備中に終了した通話を遅れて開始しない。
      if (_connected != connected || accessToken.isEmpty) {
        throw const RealtimeCallException(RealtimeCallFailureKind.connection);
      }
      final channel = _socketConnector(
        _endpoint,
        localCaBase64: _localCaBase64,
      );
      _channel = channel;
      _subscription = channel.stream.listen(
        (value) => _handleMessage(value, accessToken),
        onError: _handleSocketError,
        onDone: _handleSocketClosed,
        cancelOnError: false,
      );
      await channel.ready.timeout(const Duration(seconds: 10));
      if (permit != null && _connected == connected) {
        if (canStart == null || !await canStart()) {
          throw const RealtimeCallException(
            RealtimeCallFailureKind.notAuthorized,
          );
        }
        if (permit.expiresAtMs <= DateTime.now().millisecondsSinceEpoch) {
          throw const RealtimeCallException(
            RealtimeCallFailureKind.sessionExpired,
          );
        }
      }
      if (_connected != connected || _isClosing || _terminalFailure) {
        throw RealtimeCallException(
          _connectionFailure ?? RealtimeCallFailureKind.connection,
        );
      }
      if (!_allowExchange()) {
        throw const RealtimeCallException(
          RealtimeCallFailureKind.notAuthorized,
        );
      }
      _startSent = true;
      channel.sink.add(
        jsonEncode({
          'type': 'call.start',
          'accessToken': accessToken,
          if (permit == null)
            'appCheckToken': ''
          else ...{
            'callId': permit.callId,
            'startPermit': permit.permit,
            'idempotencyKey': createUniqueId(),
          },
          'learningLanguage': _languageCode(request.learningLanguage),
          'conversationMode': request.conversationMode.name,
          'voiceType': request.voiceType.name,
          'collectFeedback': request.collectFeedback,
        }),
      );
      await connected.future.timeout(const Duration(seconds: 30));
      if (_connected != connected || _isClosing) {
        throw const RealtimeCallException(RealtimeCallFailureKind.connection);
      }
      final failure = _connectionFailure;
      if (failure != null) throw RealtimeCallException(failure);
    } on DeviceTokenException catch (error) {
      if (_connected == connected) await _closeSocket();
      throw RealtimeCallException(switch (error.failure) {
        DeviceTokenFailure.rateLimited => RealtimeCallFailureKind.rateLimited,
        DeviceTokenFailure.unsupported => RealtimeCallFailureKind.notAuthorized,
        DeviceTokenFailure.unavailable => RealtimeCallFailureKind.unavailable,
      });
    } on RealtimeCallException {
      if (_connected == connected) await _closeSocket();
      rethrow;
    } on Object {
      if (_connected == connected) await _closeSocket();
      throw const RealtimeCallException(RealtimeCallFailureKind.connection);
    }
  }

  @override
  Future<void> sendAudio(Uint8List bytes) async {
    final channel = _channel;
    if (!_isConnected ||
        _isClosing ||
        _terminalFailure ||
        !_microphoneEnabled ||
        _turnGuard?.call() == null ||
        _awaitingResponse ||
        channel == null ||
        bytes.isEmpty ||
        bytes.length.isOdd) {
      return;
    }
    if (!_allowExchange()) return;
    if (bytes.length > 960000) {
      _fail(RealtimeCallFailureKind.protocol);
      return;
    }
    for (var offset = 0; offset < bytes.length; offset += 32000) {
      final end = offset + 32000;
      final chunk = Uint8List.sublistView(
        bytes,
        offset,
        end > bytes.length ? bytes.length : end,
      );
      channel.sink.add(
        jsonEncode({
          'type': 'input_audio.append',
          'audio': base64Encode(chunk),
        }),
      );
    }
  }

  bool _allowExchange() => true;

  @override
  void setTurnGuard(int? Function() currentGeneration) {
    _turnGuard = currentGeneration;
  }

  @override
  void resumeMicrophone() {
    if (_terminalFailure || _isClosing) return;
    _microphoneEnabled = true;
    _resumeInputIfReady();
  }

  @override
  Future<void> resetMicrophone() async {
    _microphoneEnabled = false;
    if (_isConnected && !_isClosing) {
      _channel?.sink.add(jsonEncode({'type': 'input_audio.clear'}));
    }
  }

  @override
  void playbackStarted(int id) {}

  @override
  void playbackFinished(int id) {
    if (_pendingPlaybackId != id) return;
    _pendingPlaybackId = null;
    _scheduleResume();
  }

  void _scheduleResume() {
    _resumeTimer?.cancel();
    _resumeTimer = Timer(const Duration(milliseconds: 400), () {
      _canResume = true;
      _resumeInputIfReady();
    });
  }

  void _resumeInputIfReady() {
    if (!_canResume ||
        !_awaitingResponse ||
        !_isConnected ||
        _isClosing ||
        _terminalFailure ||
        !_microphoneEnabled ||
        _turnGuard?.call() == null) {
      return;
    }
    if (!_allowExchange()) return;
    _channel?.sink.add(jsonEncode({'type': 'call.input.resume'}));
    _awaitingResponse = false;
    _canResume = false;
  }

  @override
  Future<void> close() => _closeOperation ??= _close().whenComplete(() {
    _closeOperation = null;
  });

  Future<void> _close() async {
    final channel = _channel;
    if (channel == null) {
      _connected = null;
      return;
    }
    var stopConfirmed = true;
    if (_isConnected && !_isClosing) {
      _isClosing = true;
      final ended = Completer<bool>();
      _ended = ended;
      try {
        channel.sink.add(jsonEncode({'type': 'call.end'}));
        stopConfirmed = await ended.future.timeout(const Duration(seconds: 3));
      } on Object {
        stopConfirmed = false;
      }
    }
    await _closeSocket();
    if (!stopConfirmed) {
      _events.add(
        const RealtimeCallFailed(RealtimeCallFailureKind.stopUnconfirmed),
      );
      throw const RealtimeCallException(
        RealtimeCallFailureKind.stopUnconfirmed,
      );
    }
  }

  void _handleMessage(Object? value, String accessToken) {
    if (_terminalFailure && !_isClosing) return;
    if (value is! String) {
      _fail(RealtimeCallFailureKind.protocol);
      return;
    }
    Object? decoded;
    try {
      decoded = jsonDecode(value);
    } on FormatException {
      _fail(RealtimeCallFailureKind.protocol);
      return;
    }
    if (decoded is! Map<String, Object?>) {
      _fail(RealtimeCallFailureKind.protocol);
      return;
    }
    if (_terminalFailure && decoded['type'] != 'call.ended') return;
    if (_isClosing && decoded['type'] != 'call.ended') return;
    if (decoded['type'] != 'call.ended' &&
        decoded['type'] != 'call.error' &&
        !_allowExchange()) {
      return;
    }
    if (!_isConnected &&
        decoded['type'] != 'call.connected' &&
        decoded['type'] != 'call.error') {
      _fail(RealtimeCallFailureKind.protocol);
      return;
    }
    switch (decoded['type']) {
      case 'call.connected':
        if (!_startSent || _isConnected) {
          _fail(RealtimeCallFailureKind.protocol);
          return;
        }
        _isConnected = true;
        final connected = _connected;
        if (connected != null && !connected.isCompleted) connected.complete();
        _events.add(const RealtimeCallConnected());
      case 'call.input_stopped':
        if (_awaitingResponse) {
          _fail(RealtimeCallFailureKind.protocol);
          return;
        }
        _awaitingResponse = true;
        _turnResolved = false;
      case 'call.transcript':
        final role = decoded['role'];
        final text = decoded['text'];
        if ((_usesPermit &&
                (!_collectFeedback || !_awaitingResponse || _turnResolved)) ||
            role != 'user' ||
            text is! String ||
            text.isEmpty) {
          _fail(RealtimeCallFailureKind.protocol);
          return;
        }
        _events.add(
          RealtimeCallTranscript(role: RealtimeCallRole.user, text: text),
        );
      case 'call.audio':
        _fail(RealtimeCallFailureKind.protocol);
      case 'call.response':
        final audio = decoded['audio'];
        final transcript = decoded['transcript'];
        if (!_awaitingResponse ||
            _turnResolved ||
            (_usesPermit && decoded['sequence'] != _responseSequence + 1) ||
            audio is! String ||
            audio.length > 1_920_000 ||
            (transcript != null && transcript is! String)) {
          _fail(RealtimeCallFailureKind.protocol);
          return;
        }
        try {
          final bytes = base64Decode(audio);
          if (bytes.isEmpty || bytes.length.isOdd) {
            _fail(RealtimeCallFailureKind.protocol);
            return;
          }
          _turnResolved = true;
          _responseSequence++;
          if (transcript case final String text when text.isNotEmpty) {
            _events.add(
              RealtimeCallTranscript(
                role: RealtimeCallRole.assistant,
                text: text,
              ),
            );
          }
          final playbackId = ++_nextPlaybackId;
          _pendingPlaybackId = playbackId;
          _events.add(RealtimeCallAudioChunk(bytes, playbackId: playbackId));
        } on FormatException {
          _fail(RealtimeCallFailureKind.protocol);
        }
      case 'call.safety_blocked':
        if (!_awaitingResponse || _turnResolved) {
          _fail(RealtimeCallFailureKind.protocol);
          return;
        }
        _turnResolved = true;
        _events.add(const RealtimeCallSafetyBlocked());
        _scheduleResume();
      case 'call.ended':
        _isClosing = true;
        final ended = _ended;
        if (ended != null && !ended.isCompleted) ended.complete(true);
        _events.add(const RealtimeCallEnded());
      case 'call.error':
        final code = decoded['code'];
        final kind = switch (code) {
          'CALL_NOT_AUTHORIZED' => RealtimeCallFailureKind.notAuthorized,
          'UNAUTHENTICATED' => RealtimeCallFailureKind.sessionExpired,
          'RATE_LIMITED' ||
          'USAGE_LIMITED' => RealtimeCallFailureKind.rateLimited,
          'CALL_BUSY' ||
          'CALL_CAPACITY' => RealtimeCallFailureKind.callCapacity,
          'CALL_MONTHLY_COST_LIMIT' => RealtimeCallFailureKind.monthlyCostLimit,
          'FEATURE_PAUSED' => RealtimeCallFailureKind.featurePaused,
          'SAFETY_CHECK_UNAVAILABLE' =>
            RealtimeCallFailureKind.safetyCheckUnavailable,
          'SERVICE_UNAVAILABLE' => RealtimeCallFailureKind.unavailable,
          _ => RealtimeCallFailureKind.connection,
        };
        // 失敗通知を受けた側が即座に切断しても、失効した鍵を再利用しない。
        if (kind == RealtimeCallFailureKind.sessionExpired) {
          _authorizer.invalidate(accessToken);
        }
        _fail(kind);
      default:
        _fail(RealtimeCallFailureKind.protocol);
    }
  }

  void _handleSocketError(Object _) {
    final ended = _ended;
    if (_isClosing && ended != null && !ended.isCompleted) {
      ended.complete(false);
    }
    _fail(RealtimeCallFailureKind.connection);
  }

  void _handleSocketClosed() {
    if (_isClosing) {
      final ended = _ended;
      if (ended != null && !ended.isCompleted) ended.complete(false);
      return;
    }
    _fail(RealtimeCallFailureKind.connection);
  }

  void _fail(RealtimeCallFailureKind kind) {
    if (_terminalFailure) return;
    _terminalFailure = true;
    _connectionFailure = kind;
    _resumeTimer?.cancel();
    _microphoneEnabled = false;
    _events.add(RealtimeCallFailed(kind));
    if (!_isConnected) {
      final connected = _connected;
      if (connected != null && !connected.isCompleted) connected.complete();
    }
  }

  Future<void> _closeSocket() async {
    _isClosing = true;
    final connected = _connected;
    _connected = null;
    if (connected != null && !connected.isCompleted) connected.complete();
    _resumeTimer?.cancel();
    _resumeTimer = null;
    _microphoneEnabled = false;
    _awaitingResponse = false;
    _canResume = false;
    _pendingPlaybackId = null;
    final channel = _channel;
    _channel = null;
    final subscription = _subscription;
    _subscription = null;
    _isConnected = false;
    await subscription?.cancel();
    if (channel != null) {
      await channel.sink.close();
    }
  }

  String _languageCode(LearningLanguage language) => switch (language) {
    LearningLanguage.ja => 'ja',
    LearningLanguage.en => 'en',
    LearningLanguage.zh => 'zh-Hans',
    LearningLanguage.ko => 'ko',
  };
}
