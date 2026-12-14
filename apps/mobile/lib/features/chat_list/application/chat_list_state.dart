import 'package:flutter/foundation.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/chat/domain/chat_conversation.dart';

enum ChatListLoadStatus { loading, ready, failure }

class ChatListState {
  ChatListState({
    required List<ChatConversation> conversations,
    required this.loadStatus,
    this.filter,
    this.canFilterByMode = false,
  }) : conversations = List.unmodifiable(conversations);

  factory ChatListState.initial() => ChatListState(
    conversations: const [],
    loadStatus: ChatListLoadStatus.loading,
  );

  final List<ChatConversation> conversations;
  final ChatListLoadStatus loadStatus;
  final ConversationMode? filter;
  final bool canFilterByMode;

  List<ChatConversation> get filteredConversations {
    final selectedFilter = filter;
    if (selectedFilter == null) return conversations;
    return conversations
        .where(
          (conversation) => conversation.conversationMode == selectedFilter,
        )
        .toList();
  }

  ChatListState copyWith({
    List<ChatConversation>? conversations,
    ChatListLoadStatus? loadStatus,
    ConversationMode? filter,
    bool clearFilter = false,
    bool? canFilterByMode,
  }) => ChatListState(
    conversations: conversations ?? this.conversations,
    loadStatus: loadStatus ?? this.loadStatus,
    filter: clearFilter ? null : filter ?? this.filter,
    canFilterByMode: canFilterByMode ?? this.canFilterByMode,
  );

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is ChatListState &&
          listEquals(other.conversations, conversations) &&
          other.loadStatus == loadStatus &&
          other.filter == filter &&
          other.canFilterByMode == canFilterByMode;

  @override
  int get hashCode => Object.hash(
    Object.hashAll(conversations),
    loadStatus,
    filter,
    canFilterByMode,
  );
}
