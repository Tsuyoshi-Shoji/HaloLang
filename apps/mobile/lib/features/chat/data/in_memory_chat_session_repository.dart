import 'dart:async';

import 'package:halolang/features/chat/domain/chat_conversation.dart';
import 'package:halolang/features/chat/domain/chat_session_repository.dart';

class InMemoryChatSessionRepository implements ChatSessionRepository {
  final _conversations = <String, ChatConversation>{};
  final _changes = StreamController<List<ChatConversation>>.broadcast(
    sync: true,
  );

  @override
  List<ChatConversation> getConversations() {
    final conversations = _conversations.values.toList()
      ..sort((first, second) => second.updatedAt.compareTo(first.updatedAt));
    return List.unmodifiable(conversations);
  }

  @override
  ChatConversation? findConversation(String id) => _conversations[id];

  @override
  void saveConversation(ChatConversation conversation) {
    _conversations[conversation.id] = conversation;
    _changes.add(getConversations());
  }

  @override
  bool deleteConversation(String id) {
    if (_conversations.remove(id) == null) return false;
    _changes.add(getConversations());
    return true;
  }

  @override
  void deleteAllConversations() {
    if (_conversations.isEmpty) return;
    _conversations.clear();
    _changes.add(const []);
  }

  void replaceConversations(Iterable<ChatConversation> conversations) {
    _conversations
      ..clear()
      ..addEntries(conversations.map((item) => MapEntry(item.id, item)));
    _changes.add(getConversations());
  }

  @override
  bool get storesHistoryOnServer => false;

  @override
  Future<void> refreshConversations() async {}

  @override
  Future<ChatConversation?> openConversation(String id) async =>
      findConversation(id);

  @override
  Future<bool> removeConversation(String id) async => deleteConversation(id);

  @override
  Future<void> removeAllConversations() async => deleteAllConversations();

  @override
  Stream<List<ChatConversation>> watchConversations() => _changes.stream;

  Future<void> close() => _changes.close();
}
