import 'package:halolang/features/chat/domain/chat_session_repository.dart';

class DeleteChatHistoryUseCase {
  const DeleteChatHistoryUseCase(this._sessions);

  final ChatSessionRepository _sessions;

  bool get storesHistoryOnServer => _sessions.storesHistoryOnServer;

  Future<void> call() => _sessions.removeAllConversations();
}
