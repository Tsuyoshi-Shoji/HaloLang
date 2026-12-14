import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/calling/data/dio_call_session_authorizer.dart';
import 'package:halolang/features/calling/data/realtime_socket.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

class WebSocketRealtimeCallClient implements RealtimeCallClient {
  factory WebSocketRealtimeCallClient({
    required Uri endpoint,
    required DioCallSessionAuthorizer authorizer,
    required String localCaBase64,
  }) => WebSocketRealtimeCallClient._(
    endpoint: endpoint,
    authorizer: authorizer,
    localCaBase64: localCaBase64,
  );

  WebSocketRealtimeCallClient._({
    required this._endpoint,
    required this._authorizer,
    required this._localCaBase64,
  });

  final Uri _endpoint;
  final DioCallSessionAuthorizer _authorizer;
  final String _localCaBase64;
  final StreamController<RealtimeCallEvent> _events =
      StreamController<RealtimeCallEvent>.broadcast();

  WebSocketChannel? _channel;
  StreamSubscription<Object?>? _subscription;
  Completer<void>? _connected;
  Completer<void>? _ended;
  Future<void>? _closeOperation;
  RealtimeCallFailureKind? _connectionFailure;
  bool _isConnected = false;
  bool _isClosing = false;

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
    final accessToken = await _authorizer.createCallToken();
    final connected = Completer<void>();
    _connected = connected;
    try {
      final channel = connectRealtimeSocket(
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
        channel == null ||
        bytes.isEmpty ||
        bytes.length.isOdd) {
      return;
    }
    channel.sink.add(
      jsonEncode({
        'type': 'input_audio_buffer.append',
        'audio': base64Encode(bytes),
      }),
    );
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
      final ended = Completer<void>();
      _ended = ended;
      channel.sink.add(jsonEncode({'type': 'call.end'}));
      try {
        await ended.future.timeout(const Duration(seconds: 3));
      } on TimeoutException {
        stopConfirmed = false;
        _events.add(
          const RealtimeCallFailed(RealtimeCallFailureKind.stopUnconfirmed),
        );
      }
    }
    await _closeSocket();
    if (!stopConfirmed) {
      throw const RealtimeCallException(
        RealtimeCallFailureKind.stopUnconfirmed,
      );
    }
  }

  void _handleMessage(Object? value) {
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
    switch (decoded['type']) {
      case 'call.connected':
        _isConnected = true;
        final connected = _connected;
        if (connected != null && !connected.isCompleted) connected.complete();
        _events.add(const RealtimeCallConnected());
      case 'call.transcript':
        final role = decoded['role'];
        final text = decoded['text'];
        if ((role != 'user' && role != 'assistant') ||
            text is! String ||
            text.isEmpty) {
          _fail(RealtimeCallFailureKind.protocol);
          return;
        }
        _events.add(
          RealtimeCallTranscript(
            role: role == 'user'
                ? RealtimeCallRole.user
                : RealtimeCallRole.assistant,
            text: text,
          ),
        );
      case 'call.audio':
        final audio = decoded['audio'];
        if (audio is! String) {
          _fail(RealtimeCallFailureKind.protocol);
          return;
        }
        try {
          _events.add(RealtimeCallAudioChunk(base64Decode(audio)));
        } on FormatException {
          _fail(RealtimeCallFailureKind.protocol);
        }
      case 'call.safety_blocked':
        _events.add(const RealtimeCallSafetyBlocked());
      case 'call.ended':
        _isClosing = true;
        final ended = _ended;
        if (ended != null && !ended.isCompleted) ended.complete();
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
    _fail(RealtimeCallFailureKind.connection);
  }

  void _handleSocketClosed() {
    if (_isClosing) {
      final ended = _ended;
      if (ended != null && !ended.isCompleted) ended.complete();
      return;
    }
    _fail(RealtimeCallFailureKind.connection);
  }

  void _fail(RealtimeCallFailureKind kind) {
    _events.add(RealtimeCallFailed(kind));
    if (!_isConnected) {
      _connectionFailure = kind;
      final connected = _connected;
      if (connected != null && !connected.isCompleted) connected.complete();
    }
  }

  Future<void> _closeSocket() async {
    _isClosing = true;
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
