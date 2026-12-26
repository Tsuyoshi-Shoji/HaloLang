import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/conversation_database.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/calling/data/drift_call_history_repository.dart';
import 'package:halolang/features/calling/domain/call_history_repository.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:mocktail/mocktail.dart';

class _Database extends Mock implements ConversationDatabase {}

void main() {
  setUpAll(() {
    registerFallbackValue(
      const ConversationRow(
        id: '',
        kind: 'call',
        partnerId: '',
        learningLanguage: 'ja',
        conversationMode: 'daily',
        occupationCode: null,
        sceneId: null,
        title: null,
        createdAt: 0,
        updatedAt: 0,
        hasRequested: true,
      ),
    );
    registerFallbackValue(<MessageRow>[]);
  });

  test('通話の両者の文字起こしを通話履歴として保存し音声を含めない', () async {
    final database = _Database();
    when(
      () => database.saveConversation(any(), any()),
    ).thenAnswer((_) async {});
    final repository = DriftCallHistoryRepository(database);
    final at = DateTime.utc(2026, 12, 16);
    await repository.save(
      CallHistory(
        id: 'call-id',
        language: LearningLanguage.ja,
        mode: ConversationMode.daily,
        voice: CallVoiceType.female,
        createdAt: at,
        messages: [
          CallHistoryMessage(
            id: 'one',
            role: RealtimeCallRole.user,
            text: '入力',
            createdAt: at,
          ),
          CallHistoryMessage(
            id: 'two',
            role: RealtimeCallRole.assistant,
            text: '応答',
            createdAt: at.add(const Duration(seconds: 1)),
          ),
        ],
      ),
    );
    final arguments = verify(
      () => database.saveConversation(captureAny(), captureAny()),
    ).captured;
    final conversation = arguments[0] as ConversationRow;
    final messages = arguments[1] as List<MessageRow>;
    expect(conversation.kind, 'call');
    expect(conversation.updatedAt, at.millisecondsSinceEpoch + 1000);
    expect(messages.map((message) => message.role), ['user', 'assistant']);
    expect(messages.map((message) => message.body), ['入力', '応答']);
    expect(messages.map((message) => message.position), [0, 1]);
  });
}
