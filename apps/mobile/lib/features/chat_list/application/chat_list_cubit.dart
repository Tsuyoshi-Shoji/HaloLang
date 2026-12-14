import 'dart:async';

import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';
import 'package:halolang/features/chat/domain/chat_conversation.dart';
import 'package:halolang/features/chat/domain/chat_session_repository.dart';
import 'package:halolang/features/chat_list/application/chat_list_state.dart';
import 'package:halolang/features/setting/application/fetch_entitlement_use_case.dart';

class ChatListCubit extends Cubit<ChatListState> {
  ChatListCubit(this._sessions, this._fetchEntitlement)
    : super(ChatListState.initial());

  final ChatSessionRepository _sessions;
  final FetchEntitlementUseCase _fetchEntitlement;
  StreamSubscription<List<ChatConversation>>? _subscription;
  bool _isRefreshing = false;

  bool get storesHistoryOnServer => _sessions.storesHistoryOnServer;

  Future<void> load() async {
    if (_subscription != null) return;
    emit(state.copyWith(loadStatus: ChatListLoadStatus.loading));
    _subscription = _sessions.watchConversations().listen(
      (conversations) => emit(
        state.copyWith(conversations: _submittedConversations(conversations)),
      ),
    );
    await refresh();
    if (isClosed) return;
    final result = await _fetchEntitlement();
    if (isClosed) return;
    if (result case Success(value: final plan) when hasPaidSubscription(plan)) {
      emit(state.copyWith(canFilterByMode: true));
    }
  }

  Future<void> refresh() async {
    if (_isRefreshing) return;
    _isRefreshing = true;
    emit(state.copyWith(loadStatus: ChatListLoadStatus.loading));
    try {
      if (storesHistoryOnServer) await _sessions.refreshConversations();
      if (isClosed) return;
      emit(
        state.copyWith(
          conversations: _submittedConversations(_sessions.getConversations()),
          loadStatus: ChatListLoadStatus.ready,
        ),
      );
    } on ChatApiException {
      if (!isClosed) {
        emit(state.copyWith(loadStatus: ChatListLoadStatus.failure));
      }
    } finally {
      _isRefreshing = false;
    }
  }

  void selectFilter(ConversationMode? filter) {
    if (!state.canFilterByMode) return;
    emit(state.copyWith(filter: filter, clearFilter: filter == null));
  }

  List<ChatConversation> _submittedConversations(
    List<ChatConversation> conversations,
  ) => conversations.where((item) => item.hasSubmittedRequest).toList();

  @override
  Future<void> close() async {
    await _subscription?.cancel();
    return super.close();
  }
}
