import 'package:halolang/features/chat/domain/chat_conversation.dart';

abstract interface class ChatSessionRepository {
  List<ChatConversation> getConversations();

  ChatConversation? findConversation(String id);

  void saveConversation(ChatConversation conversation);

  bool deleteConversation(String id);

  void deleteAllConversations();

  bool get storesHistoryOnServer;

  Future<void> refreshConversations();

  Future<ChatConversation?> openConversation(String id);

  Future<bool> removeConversation(String id);

  Future<void> removeAllConversations();

  Stream<List<ChatConversation>> watchConversations();
}
