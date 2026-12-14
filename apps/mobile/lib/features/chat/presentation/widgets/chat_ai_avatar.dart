import 'package:flutter/material.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/chat/domain/chat_conversation.dart';

class ChatAiAvatar extends StatelessWidget {
  const ChatAiAvatar({
    required this.learningLanguage,
    required this.voiceType,
    required this.conversationMode,
    this.size = 48,
    super.key,
  });

  final LearningLanguage learningLanguage;
  final ChatVoiceType voiceType;
  final ConversationMode conversationMode;
  final double size;

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: ClipOval(
      child: Image.asset(
        chatAiIconAsset(learningLanguage, voiceType, conversationMode),
        width: size,
        height: size,
        fit: BoxFit.cover,
      ),
    ),
  );
}

String chatAiIconAsset(
  LearningLanguage language,
  ChatVoiceType voiceType,
  ConversationMode mode,
) {
  final languageName = switch (language) {
    LearningLanguage.ja => 'japanese',
    LearningLanguage.en => 'english',
    LearningLanguage.zh => 'chinese',
    LearningLanguage.ko => 'korean',
  };
  final voiceName = switch (voiceType) {
    ChatVoiceType.male => 'men',
    ChatVoiceType.female => 'women',
  };
  final modeName = switch (mode) {
    ConversationMode.daily => 'ordinary',
    ConversationMode.business => 'bussiness',
  };
  return 'assets/images/ai-icons/$languageName-$voiceName-$modeName-icon.png';
}
