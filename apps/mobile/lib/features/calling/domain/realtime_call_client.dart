import 'dart:typed_data';

import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/chat/domain/chat_scenario.dart';

class RealtimeCallRequest {
  const RealtimeCallRequest({
    required this.learningLanguage,
    required this.conversationMode,
    required this.voiceType,
    this.collectFeedback = false,
    this.scenario,
  });

  final LearningLanguage learningLanguage;
  final ConversationMode conversationMode;
  final CallVoiceType voiceType;
  final bool collectFeedback;
  final ChatScenario? scenario;
}

enum CallVoiceType { male, female }

typedef CallSelection = ({ConversationMode mode, CallVoiceType voice});

abstract interface class RealtimeCallClient {
  Stream<RealtimeCallEvent> get events;

  Future<void> connect(RealtimeCallRequest request);

  Future<void> sendAudio(Uint8List bytes);

  Future<void> close();
}

abstract interface class RealtimeCallTurnControl {
  Future<void> finishInputTurn();
}

abstract interface class ManualCallMicrophoneLifecycle {
  void prepareInputTurn();
}

abstract interface class CallMicrophoneLifecycle {
  /// 送信可能な間だけ現在のマイク操作世代を返す。
  void setTurnGuard(int? Function() currentGeneration);

  void resumeMicrophone();

  Future<void> resetMicrophone();
}

abstract interface class CallPlaybackLifecycle {
  void playbackStarted(int id);

  void playbackFinished(int id);
}

sealed class RealtimeCallEvent {
  const RealtimeCallEvent();
}

final class RealtimeCallConnected extends RealtimeCallEvent {
  const RealtimeCallConnected();
}

final class RealtimeCallTranscript extends RealtimeCallEvent {
  const RealtimeCallTranscript({required this.role, required this.text});

  final RealtimeCallRole role;
  final String text;
}

final class RealtimeCallAudioChunk extends RealtimeCallEvent {
  const RealtimeCallAudioChunk(this.bytes, {this.playbackId});

  final Uint8List bytes;
  final int? playbackId;
}

final class RealtimeCallPlaybackInterrupted extends RealtimeCallEvent {
  const RealtimeCallPlaybackInterrupted();
}

final class RealtimeCallSafetyBlocked extends RealtimeCallEvent {
  const RealtimeCallSafetyBlocked();
}

final class RealtimeCallEnded extends RealtimeCallEvent {
  const RealtimeCallEnded();
}

final class RealtimeCallFailed extends RealtimeCallEvent {
  const RealtimeCallFailed(this.kind);

  final RealtimeCallFailureKind kind;
}

enum RealtimeCallRole { user, assistant }

enum RealtimeCallFailureKind {
  notConfigured,

  /// 外部 AI 処理の初回一括同意（現行版）がないため、接続前に拒否した。
  externalAiConsentRequired,
  notAuthorized,
  safetyCheckUnavailable,
  featurePaused,
  callCapacity,
  unavailable,
  connection,
  protocol,
  microphonePermissionDenied,
  microphonePermissionPermanentlyDenied,
  sessionExpired,
  audioUnavailable,
  stopUnconfirmed,
  rateLimited,
  monthlyCostLimit,
}

class RealtimeCallException implements Exception {
  const RealtimeCallException(this.kind);

  final RealtimeCallFailureKind kind;
}

final class UnavailableRealtimeCallClient implements RealtimeCallClient {
  const UnavailableRealtimeCallClient();

  @override
  Stream<RealtimeCallEvent> get events => const Stream.empty();

  @override
  Future<void> connect(RealtimeCallRequest request) async {
    throw const RealtimeCallException(RealtimeCallFailureKind.notConfigured);
  }

  @override
  Future<void> sendAudio(Uint8List bytes) async {
    throw const RealtimeCallException(RealtimeCallFailureKind.notConfigured);
  }

  @override
  Future<void> close() async {}
}
