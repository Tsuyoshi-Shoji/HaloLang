import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/chat/data/in_memory_chat_session_repository.dart';
import 'package:halolang/features/chat/domain/chat_conversation.dart';
import 'package:halolang/features/chat/domain/chat_message.dart';
import 'package:halolang/features/chat_list/application/chat_list_cubit.dart';

import '../../../support/entitlement_test_support.dart';

void main() {
  test('未送信を除き、失敗と中断した送信は一覧に残る', () async {
    final sessions = InMemoryChatSessionRepository();
    final now = DateTime.utc(2026);
    final cubit = ChatListCubit(sessions, testFetchEntitlement(Plan.standard));
    addTearDown(cubit.close);
    addTearDown(sessions.close);
    await cubit.load();

    sessions.saveConversation(
      _conversation(
        id: 'empty',
        mode: ConversationMode.daily,
        updatedAt: now,
        submitted: false,
      ),
    );
    expect(cubit.state.conversations, isEmpty);
    for (final status in [ChatMessageStatus.failed, ChatMessageStatus.sent]) {
      sessions.saveConversation(
        _conversation(
          id: status.name,
          mode: ConversationMode.daily,
          updatedAt: now,
          status: status,
        ),
      );
    }
    final sent = sessions.findConversation('sent')!;
    sessions.saveConversation(
      ChatConversation(
        id: sent.id,
        learningLanguage: sent.learningLanguage,
        voiceType: sent.voiceType,
        conversationMode: sent.conversationMode,
        createdAt: sent.createdAt,
        updatedAt: sent.updatedAt,
        messages: [
          ...sent.messages,
          ChatMessage(
            id: 'response',
            role: ChatMessageRole.assistant,
            text: 'partial',
            createdAt: now,
            status: ChatMessageStatus.interrupted,
          ),
        ],
      ),
    );
    expect(
      cubit.state.conversations.map((item) => item.id),
      containsAll(['failed', 'sent']),
    );
    expect(
      cubit.state.conversations.map((item) => item.id),
      isNot(contains('empty')),
    );
  });

  test('一覧は更新日時の降順で、フィルターと追加を即時反映する', () async {
    final sessions = InMemoryChatSessionRepository();
    sessions
      ..saveConversation(
        _conversation(
          id: 'daily',
          mode: ConversationMode.daily,
          updatedAt: DateTime.utc(2025),
        ),
      )
      ..saveConversation(
        _conversation(
          id: 'business',
          mode: ConversationMode.business,
          updatedAt: DateTime.utc(2026),
        ),
      );
    final cubit = ChatListCubit(sessions, testFetchEntitlement(Plan.standard));
    addTearDown(cubit.close);
    addTearDown(sessions.close);
    await cubit.load();

    expect(cubit.state.conversations.map((conversation) => conversation.id), [
      'business',
      'daily',
    ]);
    cubit.selectFilter(ConversationMode.daily);
    expect(
      cubit.state.filteredConversations.map((conversation) => conversation.id),
      ['daily'],
    );

    sessions.saveConversation(
      _conversation(
        id: 'new-daily',
        mode: ConversationMode.daily,
        updatedAt: DateTime.utc(2027),
      ),
    );
    expect(
      cubit.state.filteredConversations.map((conversation) => conversation.id),
      ['new-daily', 'daily'],
    );
    cubit.selectFilter(null);
    expect(cubit.state.filteredConversations, hasLength(3));
  });
}

ChatConversation _conversation({
  required String id,
  required ConversationMode mode,
  required DateTime updatedAt,
  bool submitted = true,
  ChatMessageStatus status = ChatMessageStatus.sent,
}) => ChatConversation(
  id: id,
  learningLanguage: LearningLanguage.en,
  voiceType: ChatVoiceType.male,
  conversationMode: mode,
  createdAt: updatedAt,
  updatedAt: updatedAt,
  messages: submitted
      ? [
          ChatMessage(
            id: 'message',
            role: ChatMessageRole.user,
            text: 'test',
            createdAt: updatedAt,
            status: status,
          ),
        ]
      : const [],
);
