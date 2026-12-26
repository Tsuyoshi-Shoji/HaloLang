import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:halolang/core/device/domain/device_attestation.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/calling/data/realtime_socket.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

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
  });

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
    if (_channel != null) {
      throw const RealtimeCallException(RealtimeCallFailureKind.protocol);
    }
    _isConnected = false;
    _isClosing = false;
    _connectionFailure = null;
    _terminalFailure = false;
    _turnResolved = false;
    final accessToken = await _authorizer.accessToken();
    final connected = Completer<void>();
    _connected = connected;
    try {
      final channel = _socketConnector(
        _endpoint,
        localCaBase64: _localCaBase64,
      );
      _channel = channel;
      _subscription = channel.stream.listen(
        _handleMessage,
        onError: _handleSocketError,
        onDone: _handleSocketClosed,
        cancelOnError: false,
      );
      await channel.ready.timeout(const Duration(seconds: 10));
      channel.sink.add(
        jsonEncode({
          'type': 'call.start',
          'accessToken': accessToken,
          'appCheckToken': '',
          'learningLanguage': _languageCode(request.learningLanguage),
          'conversationMode': request.conversationMode.name,
          'voiceType': request.voiceType.name,
          'collectFeedback': request.collectFeedback,
        }),
      );
      await connected.future.timeout(const Duration(seconds: 30));
      final failure = _connectionFailure;
      if (failure != null) throw RealtimeCallException(failure);
    } on RealtimeCallException {
      await _closeSocket();
      rethrow;
    } on TimeoutException {
      await _closeSocket();
      throw const RealtimeCallException(RealtimeCallFailureKind.connection);
    } on Object {
      await _closeSocket();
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
    channel.sink.add(
      jsonEncode({'type': 'input_audio.append', 'audio': base64Encode(bytes)}),
    );
  }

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
    if (channel == null) return;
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

  void _handleMessage(Object? value) {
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
    switch (decoded['type']) {
      case 'call.connected':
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
        if (role != 'user' || text is! String || text.isEmpty) {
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
          'SAFETY_CHECK_UNAVAILABLE' =>
            RealtimeCallFailureKind.safetyCheckUnavailable,
          'SERVICE_UNAVAILABLE' => RealtimeCallFailureKind.unavailable,
          _ => RealtimeCallFailureKind.connection,
        };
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
    _resumeTimer?.cancel();
    _microphoneEnabled = false;
    _events.add(RealtimeCallFailed(kind));
    if (!_isConnected) {
      _connectionFailure = kind;
      final connected = _connected;
      if (connected != null && !connected.isCompleted) connected.complete();
    }
  }

  Future<void> _closeSocket() async {
    _isClosing = true;
    _resumeTimer?.cancel();
    _resumeTimer = null;
    _microphoneEnabled = false;
    _awaitingResponse = false;
    _canResume = false;
    _pendingPlaybackId = null;
    final channel = _channel;
    _channel = null;
    await _subscription?.cancel();
    _subscription = null;
    if (channel != null) {
      await channel.sink.close();
    }
    _isConnected = false;
  }

  String _languageCode(LearningLanguage language) => switch (language) {
    LearningLanguage.ja => 'ja',
    LearningLanguage.en => 'en',
    LearningLanguage.zh => 'zh-Hans',
    LearningLanguage.ko => 'ko',
  };
}
