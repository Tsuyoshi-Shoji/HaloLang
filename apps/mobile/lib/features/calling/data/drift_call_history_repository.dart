import 'package:halolang/core/database/conversation_database.dart';
import 'package:halolang/features/calling/domain/call_history_repository.dart';

class DriftCallHistoryRepository implements CallHistoryRepository {
  const DriftCallHistoryRepository(this._database);

  final ConversationDatabase _database;

  @override
  Future<void> save(CallHistory history) {
    if (history.messages.isEmpty) return Future<void>.value();
    return _database.saveConversation(
      ConversationRow(
        id: history.id,
        kind: 'call',
        partnerId: '${history.language.name}_${history.voice.name}',
        learningLanguage: history.language.name,
        conversationMode: history.mode.name,
        occupationCode: null,
        sceneId: null,
        title: null,
        createdAt: history.createdAt.toUtc().millisecondsSinceEpoch,
        updatedAt: history.messages.last.createdAt
            .toUtc()
            .millisecondsSinceEpoch,
        hasRequested: true,
      ),
      [
        for (final (index, message) in history.messages.indexed)
          MessageRow(
            id: message.id,
            conversationId: history.id,
            role: message.role.name,
            body: message.text,
            sentAt: message.createdAt.toUtc().millisecondsSinceEpoch,
            status: 'sent',
            replyToMessageId: null,
            generationRequestId: null,
            position: index,
          ),
      ],
    );
  }
}
