import 'package:flutter/foundation.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';
import 'package:halolang/features/chat/domain/chat_conversation.dart';
import 'package:halolang/features/chat/domain/chat_message.dart';
import 'package:halolang/features/chat/domain/chat_scenario.dart';
import 'package:halolang/features/occupation_learning/domain/occupation_learning.dart';

enum ChatLoadStatus { loading, ready, failure }

class ChatState {
  ChatState({
    required this.conversationId,
    required this.loadStatus,
    required List<ChatMessage> messages,
    this.learningLanguage,
    this.conversationMode,
    this.voiceType,
    this.canUsePaidFeatures = false,
    this.canUsePremiumFeatures = false,
    this.isNewConversation = false,
    this.isGenerating = false,
    this.failure,
    this.scenario,
    this.sceneCatalog,
  }) : messages = List.unmodifiable(messages);

  factory ChatState.loading(String conversationId) => ChatState(
    conversationId: conversationId,
    loadStatus: ChatLoadStatus.loading,
    messages: const [],
  );

  final String conversationId;
  final ChatLoadStatus loadStatus;
  final List<ChatMessage> messages;
  final LearningLanguage? learningLanguage;
  final ConversationMode? conversationMode;
  final ChatVoiceType? voiceType;
  final bool canUsePaidFeatures;
  final bool canUsePremiumFeatures;
  final bool isNewConversation;
  final bool isGenerating;
  final ChatApiException? failure;

  /// 職業別シナリオの場面。未選択なら通常の会話。
  final ChatScenario? scenario;

  /// 場面選択・場面カード表示用のカタログ。取得できない場合は null。
  final OccupationSceneCatalog? sceneCatalog;

  OccupationScene? get selectedScene => switch (scenario) {
    final scenario? when sceneCatalog?.occupation == scenario.occupation =>
      sceneCatalog?.sceneById(scenario.sceneId),
    _ => null,
  };

  bool get canSelectScenario =>
      sceneCatalog != null &&
      canUsePaidFeatures &&
      conversationMode == ConversationMode.business &&
      isNewConversation &&
      messages.isEmpty;

  bool get canSend =>
      (canUsePaidFeatures || conversationMode != ConversationMode.business) &&
      (voiceType != ChatVoiceType.female || canUsePremiumFeatures);

  bool get canSelectVoice =>
      canUsePremiumFeatures && isNewConversation && messages.isEmpty;

  ChatState copyWith({
    ChatLoadStatus? loadStatus,
    List<ChatMessage>? messages,
    bool? isGenerating,
    ChatApiException? failure,
    bool clearFailure = false,
    ChatVoiceType? voiceType,
    ChatScenario? scenario,
    bool clearScenario = false,
    OccupationSceneCatalog? sceneCatalog,
  }) => ChatState(
    conversationId: conversationId,
    loadStatus: loadStatus ?? this.loadStatus,
    messages: messages ?? this.messages,
    learningLanguage: learningLanguage,
    conversationMode: conversationMode,
    voiceType: voiceType ?? this.voiceType,
    canUsePaidFeatures: canUsePaidFeatures,
    canUsePremiumFeatures: canUsePremiumFeatures,
    isNewConversation: isNewConversation,
    isGenerating: isGenerating ?? this.isGenerating,
    failure: clearFailure ? null : failure ?? this.failure,
    scenario: clearScenario ? null : scenario ?? this.scenario,
    sceneCatalog: sceneCatalog ?? this.sceneCatalog,
  );

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is ChatState &&
          other.conversationId == conversationId &&
          other.loadStatus == loadStatus &&
          listEquals(other.messages, messages) &&
          other.learningLanguage == learningLanguage &&
          other.conversationMode == conversationMode &&
          other.voiceType == voiceType &&
          other.canUsePaidFeatures == canUsePaidFeatures &&
          other.canUsePremiumFeatures == canUsePremiumFeatures &&
          other.isNewConversation == isNewConversation &&
          other.isGenerating == isGenerating &&
          other.failure?.kind == failure?.kind &&
          other.failure?.retryAt == failure?.retryAt &&
          other.scenario == scenario &&
          identical(other.sceneCatalog, sceneCatalog);

  @override
  int get hashCode => Object.hash(
    conversationId,
    loadStatus,
    Object.hashAll(messages),
    learningLanguage,
    conversationMode,
    voiceType,
    canUsePaidFeatures,
    canUsePremiumFeatures,
    isNewConversation,
    isGenerating,
    failure?.kind,
    failure?.retryAt,
    scenario,
    sceneCatalog,
  );
}
