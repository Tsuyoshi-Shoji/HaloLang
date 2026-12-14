import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/chat/domain/chat_conversation.dart';
import 'package:halolang/features/chat/presentation/widgets/chat_ai_avatar.dart';

void main() {
  test('言語・声・会話モードに対応するアイコンファイルを選ぶ', () {
    expect(
      chatAiIconAsset(
        LearningLanguage.zh,
        ChatVoiceType.female,
        ConversationMode.business,
      ),
      'assets/images/ai-icons/chinese-women-bussiness-icon.png',
    );
  });
}
