import 'dart:async';

import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/chat/domain/chat_message.dart';
import 'package:halolang/features/chat/domain/chat_scenario.dart';

abstract interface class AiChatClient {
  Stream<ChatGenerationEvent> generateResponse(ChatGenerationRequest request);
}

class ChatGenerationRequest {
  const ChatGenerationRequest({
    required this.requestId,
    required this.conversationId,
    required this.partnerId,
    required this.learningLanguage,
    required this.voiceType,
    required this.conversationMode,
    required this.messageId,
    required this.messageText,
    required this.history,
    this.continuation = false,
    this.scenario,
    this.reviewVocabularyIds = const [],
  });

  final String requestId;
  final String conversationId;
  final String partnerId;
  final LearningLanguage learningLanguage;
  final String voiceType;
  final ConversationMode conversationMode;
  final String messageId;
  final String messageText;
  final List<ChatHistoryMessage> history;
  final bool continuation;
  final ChatScenario? scenario;
  final List<String> reviewVocabularyIds;
}

class ChatHistoryMessage {
  const ChatHistoryMessage({required this.role, required this.text});

  final ChatMessageRole role;
  final String text;
}

sealed class ChatGenerationEvent {
  const ChatGenerationEvent();
}

final class ChatResponseStarted extends ChatGenerationEvent {
  const ChatResponseStarted();
}

final class ChatResponseDelta extends ChatGenerationEvent {
  const ChatResponseDelta(this.text);

  final String text;
}

final class ChatResponseCompleted extends ChatGenerationEvent {
  const ChatResponseCompleted();
}

enum ChatFailureKind {
  notConfigured,

  /// 外部 AI 処理の初回一括同意（現行版）がないため、送信前に拒否した。
  externalAiConsentRequired,
  invalidInput,
  authentication,
  appCheck,
  featureUnavailable,
  payloadTooLarge,
  rateLimited,
  quotaExceeded,
  freeMonthlyBudget,
  conflict,
  safetyBlocked,
  timeout,
  serviceUnavailable,
  interrupted,
  network,
  protocol,
  profileUnavailable,
  conversationUnavailable,
  unknown,
}

class ChatApiException implements Exception {
  const ChatApiException(this.kind, {this.retryAt});

  final ChatFailureKind kind;
  final DateTime? retryAt;
}

class ChatAuthorization {
  const ChatAuthorization({required this.accessToken});

  final String accessToken;
}

class ChatCancellationSignal {
  final Completer<void> _completer = Completer<void>();
  bool _isCancelled = false;

  bool get isCancelled => _isCancelled;

  Future<void> get whenCancelled => _completer.future;

  void cancel() {
    if (_isCancelled) return;
    _isCancelled = true;
    _completer.complete();
  }
}

abstract interface class ChatRequestAuthorizer {
  Future<ChatAuthorization> authorize({
    required ChatCancellationSignal cancellation,
  });
}
