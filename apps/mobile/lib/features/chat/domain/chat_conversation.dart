import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/chat/domain/chat_message.dart';
import 'package:halolang/features/chat/domain/chat_scenario.dart';

enum ChatVoiceType { male, female }

class ChatConversation {
  ChatConversation({
    required this.id,
    required this.learningLanguage,
    required this.voiceType,
    required this.conversationMode,
    required this.createdAt,
    required this.updatedAt,
    this.preview,
    this.hasServerHistory = false,
    this.scenario,
    List<ChatMessage> messages = const [],
  }) : messages = List.unmodifiable(messages);

  final String id;
  final LearningLanguage learningLanguage;
  final ChatVoiceType voiceType;
  final ConversationMode conversationMode;
  final DateTime createdAt;
  final DateTime updatedAt;
  final String? preview;
  final bool hasServerHistory;
  final ChatScenario? scenario;
  final List<ChatMessage> messages;

  bool get hasSubmittedRequest =>
      hasServerHistory ||
      messages.any((message) => message.role == ChatMessageRole.user);

  ChatMessage? get latestMessage =>
      messages.reversed.where((message) => message.text.isNotEmpty).firstOrNull;
}
