import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:halolang/features/calling/domain/call_session_api.dart';
import 'package:halolang/features/calling/domain/realtime_call_audio.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:permission_handler/permission_handler.dart';

class WebRtcRealtimeCallClient
    implements RealtimeCallClient, RealtimeCallAudio {
  WebRtcRealtimeCallClient(this._sessions);

  static const _maxTranscriptLength = 4000;

  final CallSessionApi _sessions;
  final StreamController<RealtimeCallEvent> _events =
      StreamController<RealtimeCallEvent>.broadcast();
  final Map<String, StringBuffer> _assistantTranscripts = {};

  RTCPeerConnection? _peerConnection;
  RTCDataChannel? _dataChannel;
  MediaStream? _localStream;
  Completer<void>? _connected;
  RealtimeCallFailureKind? _connectionFailure;
  String? _sessionId;
  bool _isClosing = false;
  bool _isConnected = false;
  bool _isDataChannelOpen = false;
  bool _connectionEventSent = false;
  int _connectAttempt = 0;
  Timer? _disconnectTimer;
  Future<void>? _closeOperation;

  @override
  Stream<RealtimeCallEvent> get events => _events.stream;

  @override
  Stream<Uint8List> get recordedAudio => const Stream<Uint8List>.empty();

  @override
  bool get isMicrophoneRecording =>
      _localStream?.getAudioTracks().any((track) => track.enabled) ?? false;

  @override
  Future<void> connect(RealtimeCallRequest request) async {
    if (_isClosing || _peerConnection != null || _sessionId != null) {
      throw const RealtimeCallException(RealtimeCallFailureKind.protocol);
    }
    final connectAttempt = ++_connectAttempt;
    _isClosing = false;
    _isConnected = false;
    _isDataChannelOpen = false;
    _connectionEventSent = false;
    _connectionFailure = null;
    _assistantTranscripts.clear();
    final connected = Completer<void>();
    _connected = connected;
    try {
      late final MediaStream stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          'audio': true,
          'video': false,
        });
      } on Object {
        throw const RealtimeCallException(
          RealtimeCallFailureKind.audioUnavailable,
        );
      }
      _localStream = stream;
      if (!_isCurrentAttempt(connectAttempt)) {
        await _releaseResources(endServerSession: true);
        return;
      }
      final audioTracks = stream.getAudioTracks();
      if (audioTracks.isEmpty) {
        throw const RealtimeCallException(
          RealtimeCallFailureKind.audioUnavailable,
        );
      }
      for (final track in audioTracks) {
        track.enabled = false;
      }

      final peer = await createPeerConnection({});
      _peerConnection = peer;
      if (!_isCurrentAttempt(connectAttempt)) {
        await _releaseResources(endServerSession: true);
        return;
      }
      peer.onConnectionState = _handleConnectionState;
      peer.onDataChannel = _handleRemoteDataChannel;
      peer.onTrack = _handleTrack;
      for (final track in audioTracks) {
        await peer.addTrack(track, stream);
        if (!_isCurrentAttempt(connectAttempt)) return;
      }
      final dataChannel = await peer.createDataChannel(
        'oai-events',
        RTCDataChannelInit(),
      );
      _setDataChannel(dataChannel);
      if (!_isCurrentAttempt(connectAttempt)) {
        await _releaseResources(endServerSession: true);
        return;
      }

      final offer = await peer.createOffer();
      if (!_isCurrentAttempt(connectAttempt)) return;
      await peer.setLocalDescription(offer);
      if (!_isCurrentAttempt(connectAttempt)) return;
      final localDescription = await _waitForLocalDescription(peer);
      if (!_isCurrentAttempt(connectAttempt)) return;
      final offerSdp = localDescription.sdp;
      if (offerSdp == null || !offerSdp.startsWith('v=0')) {
        throw const RealtimeCallException(RealtimeCallFailureKind.protocol);
      }

      final session = await _sessions.create(
        request: request,
        offerSdp: offerSdp,
      );
      _sessionId = session.id;
      if (!_isCurrentAttempt(connectAttempt)) {
        await _releaseResources(endServerSession: true);
        return;
      }
      await peer.setRemoteDescription(
        RTCSessionDescription(session.answerSdp, 'answer'),
      );
      if (!_isCurrentAttempt(connectAttempt)) return;
      await connected.future.timeout(const Duration(seconds: 30));
      if (!_isCurrentAttempt(connectAttempt)) return;
      final failure = _connectionFailure;
      if (failure != null) throw RealtimeCallException(failure);
    } on RealtimeCallException {
      if (!_isCurrentAttempt(connectAttempt)) return;
      await _releaseResources(endServerSession: true);
      rethrow;
    } on TimeoutException {
      if (!_isCurrentAttempt(connectAttempt)) return;
      await _releaseResources(endServerSession: true);
      throw const RealtimeCallException(RealtimeCallFailureKind.connection);
    } on Object {
      if (!_isCurrentAttempt(connectAttempt)) return;
      await _releaseResources(endServerSession: true);
      throw const RealtimeCallException(RealtimeCallFailureKind.connection);
    }
  }

  @override
  Future<void> sendAudio(Uint8List bytes) async {
    if (bytes.isNotEmpty) {
      throw const RealtimeCallException(RealtimeCallFailureKind.protocol);
    }
  }

  @override
  Future<void> startMicrophone() async {
    _setMicrophoneEnabled(true);
  }

  @override
  Future<void> stopMicrophone() async {
    _setMicrophoneEnabled(false);
  }

  @override
  Future<MicrophonePermission> requestMicrophonePermission() async {
    final status = await Permission.microphone.request();
    if (status.isGranted) return MicrophonePermission.granted;
    if (status.isPermanentlyDenied) {
      return MicrophonePermission.permanentlyDenied;
    }
    return MicrophonePermission.denied;
  }

  @override
  Future<bool> openMicrophoneSettings() => openAppSettings();

  @override
  Future<void> open() async {}

  @override
  Future<void> startPlayback() async {
    try {
      await Helper.setSpeakerphoneOnButPreferBluetooth();
    } on Object {
      throw const RealtimeCallException(
        RealtimeCallFailureKind.audioUnavailable,
      );
    }
  }

  @override
  Future<void> play(Uint8List bytes) async {
    if (bytes.isNotEmpty) {
      throw const RealtimeCallException(
        RealtimeCallFailureKind.audioUnavailable,
      );
    }
  }

  @override
  Future<void> setSpeakerEnabled(bool enabled) =>
      Helper.setSpeakerphoneOn(enabled);

  @override
  Future<void> stopPlayback() async {}

  @override
  Future<void> close() {
    _connectAttempt++;
    return _closeOperation ??= _releaseResources(
      endServerSession: true,
    ).whenComplete(() => _closeOperation = null);
  }

  Future<RTCSessionDescription> _waitForLocalDescription(
    RTCPeerConnection peer,
  ) async {
    final gathered = Completer<void>();
    peer.onIceGatheringState = (state) {
      if (state == RTCIceGatheringState.RTCIceGatheringStateComplete &&
          !gathered.isCompleted) {
        gathered.complete();
      }
    };
    if (await peer.getIceGatheringState() ==
        RTCIceGatheringState.RTCIceGatheringStateComplete) {
      gathered.complete();
    }
    await gathered.future.timeout(const Duration(seconds: 15));
    final description = await peer.getLocalDescription();
    if (description == null) {
      throw const RealtimeCallException(RealtimeCallFailureKind.protocol);
    }
    return description;
  }

  void _handleConnectionState(RTCPeerConnectionState state) {
    if (_isClosing) return;
    if (state == RTCPeerConnectionState.RTCPeerConnectionStateConnected) {
      _disconnectTimer?.cancel();
      _disconnectTimer = null;
      _isConnected = true;
      _completeConnectionIfReady();
    } else if (state ==
        RTCPeerConnectionState.RTCPeerConnectionStateDisconnected) {
      _disconnectTimer ??= Timer(const Duration(seconds: 5), () {
        _disconnectTimer = null;
        if (!_isClosing &&
            _peerConnection?.connectionState !=
                RTCPeerConnectionState.RTCPeerConnectionStateConnected) {
          unawaited(_handleRemoteEnd());
        }
      });
    } else if (state == RTCPeerConnectionState.RTCPeerConnectionStateFailed ||
        state == RTCPeerConnectionState.RTCPeerConnectionStateClosed) {
      if (!_isConnected) {
        _connectionFailure = RealtimeCallFailureKind.connection;
        final connected = _connected;
        if (connected != null && !connected.isCompleted) connected.complete();
      } else {
        unawaited(_handleRemoteEnd());
      }
    }
  }

  void _handleRemoteDataChannel(RTCDataChannel channel) {
    if (_dataChannel == null) _setDataChannel(channel);
  }

  void _setDataChannel(RTCDataChannel channel) {
    _dataChannel = channel;
    channel.onDataChannelState = (state) {
      if (state == RTCDataChannelState.RTCDataChannelOpen) {
        _isDataChannelOpen = true;
        _completeConnectionIfReady();
      } else if (state == RTCDataChannelState.RTCDataChannelClosed &&
          !_isClosing) {
        if (!_isConnected) {
          _connectionFailure = RealtimeCallFailureKind.connection;
          final connected = _connected;
          if (connected != null && !connected.isCompleted) connected.complete();
        } else {
          unawaited(_handleRemoteEnd());
        }
      }
    };
    channel.onMessage = _handleDataChannelMessage;
    if (channel.state == RTCDataChannelState.RTCDataChannelOpen) {
      _isDataChannelOpen = true;
      _completeConnectionIfReady();
    }
  }

  void _completeConnectionIfReady() {
    if (!_isConnected || !_isDataChannelOpen || _connectionEventSent) return;
    _connectionEventSent = true;
    final connected = _connected;
    if (connected != null && !connected.isCompleted) connected.complete();
    _events.add(const RealtimeCallConnected());
  }

  void _handleTrack(RTCTrackEvent event) {
    if (event.track.kind != 'audio') {
      event.track.enabled = false;
    }
  }

  void _handleDataChannelMessage(RTCDataChannelMessage message) {
    if (message.isBinary) {
      _fail(RealtimeCallFailureKind.protocol);
      return;
    }
    Object? decoded;
    try {
      decoded = jsonDecode(message.text);
    } on FormatException {
      _fail(RealtimeCallFailureKind.protocol);
      return;
    }
    if (decoded is! Map<String, Object?> || decoded['type'] is! String) {
      _fail(RealtimeCallFailureKind.protocol);
      return;
    }
    switch (decoded['type']) {
      case 'conversation.item.input_audio_transcription.completed':
        final transcript = decoded['transcript'];
        if (transcript is! String || transcript.isEmpty) {
          _fail(RealtimeCallFailureKind.protocol);
          return;
        }
        _events.add(
          RealtimeCallTranscript(role: RealtimeCallRole.user, text: transcript),
        );
      case 'response.output_audio_transcript.delta':
        _handleAssistantTranscriptDelta(decoded);
      case 'response.output_audio_transcript.done':
        _handleAssistantTranscriptComplete(decoded);
      case 'error':
        _fail(
          decoded['code'] == 'session_expired'
              ? RealtimeCallFailureKind.notAuthorized
              : RealtimeCallFailureKind.connection,
        );
      default:
        break;
    }
  }

  void _handleAssistantTranscriptDelta(Map<String, Object?> event) {
    final responseId = event['response_id'];
    final delta = event['delta'];
    if (responseId is! String || delta is! String || delta.isEmpty) return;
    final transcript = _assistantTranscripts.putIfAbsent(
      responseId,
      StringBuffer.new,
    )..write(delta);
    if (transcript.length > _maxTranscriptLength) {
      _fail(RealtimeCallFailureKind.protocol);
      return;
    }
    _events.add(
      RealtimeCallTranscript(
        role: RealtimeCallRole.assistant,
        text: transcript.toString(),
      ),
    );
  }

  void _handleAssistantTranscriptComplete(Map<String, Object?> event) {
    final responseId = event['response_id'];
    final transcript = event['transcript'];
    if (responseId is! String || transcript is! String || transcript.isEmpty) {
      return;
    }
    _assistantTranscripts.remove(responseId);
    if (transcript.length > _maxTranscriptLength) {
      _fail(RealtimeCallFailureKind.protocol);
      return;
    }
    _events.add(
      RealtimeCallTranscript(
        role: RealtimeCallRole.assistant,
        text: transcript,
      ),
    );
  }

  Future<void> _handleRemoteEnd() async {
    if (_isClosing) return;
    _connectAttempt++;
    _isClosing = true;
    final sessionId = _sessionId;
    try {
      try {
        await _releaseResources(endServerSession: false);
      } on RealtimeCallException catch (error) {
        _events.add(RealtimeCallFailed(error.kind));
      }
      _isClosing = true;
      if (sessionId == null) {
        _events.add(const RealtimeCallEnded());
        return;
      }
      final status = await _sessions.getStatus(sessionId);
      if (status.isEnded) {
        if (status.endReason == CallSessionEndReason.moderation) {
          _events.add(const RealtimeCallSafetyBlocked());
        }
        _events.add(const RealtimeCallEnded());
      } else {
        await _endAfterRemoteDisconnect(sessionId);
      }
    } on RealtimeCallException {
      try {
        if (sessionId != null) await _sessions.end(sessionId);
        _events.add(
          const RealtimeCallFailed(RealtimeCallFailureKind.connection),
        );
      } on RealtimeCallException {
        _events.add(
          const RealtimeCallFailed(RealtimeCallFailureKind.stopUnconfirmed),
        );
      }
    } finally {
      final connected = _connected;
      if (connected != null && !connected.isCompleted) {
        _connectionFailure = RealtimeCallFailureKind.connection;
        connected.complete();
      }
      _isClosing = false;
    }
  }

  Future<void> _endAfterRemoteDisconnect(String sessionId) async {
    try {
      await _sessions.end(sessionId);
      _events.add(const RealtimeCallFailed(RealtimeCallFailureKind.connection));
    } on RealtimeCallException {
      _events.add(
        const RealtimeCallFailed(RealtimeCallFailureKind.stopUnconfirmed),
      );
    }
  }

  void _fail(RealtimeCallFailureKind kind) {
    if (_isClosing) return;
    _events.add(RealtimeCallFailed(kind));
    if (!_isConnected) {
      _connectionFailure = kind;
      final connected = _connected;
      if (connected != null && !connected.isCompleted) connected.complete();
    } else {
      unawaited(close());
    }
  }

  void _setMicrophoneEnabled(bool enabled) {
    for (final track in _localStream?.getAudioTracks() ?? const []) {
      track.enabled = enabled;
    }
  }

  bool _isCurrentAttempt(int attempt) => attempt == _connectAttempt;

  Future<void> _releaseResources({required bool endServerSession}) async {
    if (_isClosing && _peerConnection == null && _sessionId == null) {
      final connected = _connected;
      _connected = null;
      if (connected != null && !connected.isCompleted) connected.complete();
      return;
    }
    _isClosing = true;
    _disconnectTimer?.cancel();
    _disconnectTimer = null;
    var stopUnconfirmed = false;
    var audioUnavailable = false;
    final sessionId = _sessionId;
    _sessionId = null;
    try {
      _setMicrophoneEnabled(false);
    } on Object {
      audioUnavailable = true;
    }
    final stream = _localStream;
    _localStream = null;
    if (stream != null) {
      for (final track in stream.getTracks()) {
        try {
          await track.stop();
        } on Object {
          audioUnavailable = true;
        }
      }
      final channel = _dataChannel;
      _dataChannel = null;
      if (channel != null) {
        try {
          await channel.close();
        } on Object {
          audioUnavailable = true;
        }
      }
      try {
        await stream.dispose();
      } on Object {
        audioUnavailable = true;
      }
    }
    if (endServerSession && sessionId != null) {
      try {
        await _sessions.end(sessionId);
      } on Object {
        stopUnconfirmed = true;
      }
    }
    final peer = _peerConnection;
    _peerConnection = null;
    if (peer != null) {
      try {
        await peer.close();
        await peer.dispose();
      } on Object {
        audioUnavailable = true;
      }
    }
    _isConnected = false;
    _isDataChannelOpen = false;
    final connected = _connected;
    _connected = null;
    if (connected != null && !connected.isCompleted) connected.complete();
    if (stopUnconfirmed) {
      throw const RealtimeCallException(
        RealtimeCallFailureKind.stopUnconfirmed,
      );
    }
    if (audioUnavailable) {
      throw const RealtimeCallException(
        RealtimeCallFailureKind.audioUnavailable,
      );
    }
    _isClosing = false;
  }
}
