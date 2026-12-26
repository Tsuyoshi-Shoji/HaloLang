import 'package:halolang/features/calling/application/call_history_deletion_coordinator.dart';
import 'package:halolang/features/chat/domain/chat_session_repository.dart';

class DeleteChatHistoryUseCase {
  const DeleteChatHistoryUseCase(
    this._sessions, {
    this.callHistoryDeletionCoordinator,
  });

  final ChatSessionRepository _sessions;
  final CallHistoryDeletionCoordinator? callHistoryDeletionCoordinator;

  bool get storesHistoryOnServer => _sessions.storesHistoryOnServer;

  Future<void> call() {
    final coordinator = callHistoryDeletionCoordinator;
    if (coordinator == null) return _sessions.removeAllConversations();
    return coordinator.deleteAllHistory(_sessions.removeAllConversations);
  }
}
