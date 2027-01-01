import 'dart:async';

import 'package:halolang/core/database/conversation_database.dart';
import 'package:halolang/core/logging/app_logger.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/storage/local_data_retention.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';
import 'package:halolang/features/chat/domain/chat_conversation.dart';
import 'package:halolang/features/chat/domain/chat_message.dart';
import 'package:halolang/features/chat/domain/chat_scenario.dart';
import 'package:halolang/features/chat/domain/chat_session_repository.dart';

/// 端末内の会話 DB（SQLCipher）に会話を保存するリポジトリ。
///
/// 画面からは同期 API で読めるよう、起動時に [load] で全件をメモリに読み込む。
/// 書き込みは会話ごとに最新状態へまとめ、直列キューで DB に反映する。
class DriftChatSessionRepository
    implements ChatSessionRepository, ExpiringLocalData {
  DriftChatSessionRepository(this._database, {this._rotateKey, this.clock});

  final ConversationDatabase _database;
  final DateTime Function()? clock;

  /// 全履歴削除の後に会話 DB の鍵を破棄・交換する処理。
  final Future<void> Function()? _rotateKey;
  final _conversations = <String, ChatConversation>{};
  final _pendingWrites = <String>{};
  final _individuallyDeletedIds = <String>{};
  final _changes = StreamController<List<ChatConversation>>.broadcast(
    sync: true,
  );
  Future<void> _queue = Future.value();

  /// DB の会話をメモリに読み込む。DB を開けない場合は例外を投げる。
  Future<void> load() async {
    final rows = await _database.loadConversations();
    final now = _now();
    _conversations.clear();
    for (final (conversation, messages) in rows) {
      final restored = _restore(conversation, messages);
      if (restored != null &&
          !_individuallyDeletedIds.contains(restored.id) &&
          _isRetained(restored, now)) {
        _conversations[restored.id] = restored;
      }
    }
    _changes.add(getConversations());
  }

  /// 保留中の書き込みがすべて DB に反映されるまで待つ。
  Future<void> flush() => _queue;

  @override
  List<ChatConversation> getConversations() {
    final now = _now();
    final conversations =
        _conversations.values
            .where((conversation) => _isRetained(conversation, now))
            .toList()
          ..sort(
            (first, second) => second.updatedAt.compareTo(first.updatedAt),
          );
    return List.unmodifiable(conversations);
  }

  @override
  ChatConversation? findConversation(String id) {
    final conversation = _conversations[id];
    return conversation != null && _isRetained(conversation, _now())
        ? conversation
        : null;
  }

  @override
  void saveConversation(ChatConversation conversation) {
    if (_individuallyDeletedIds.contains(conversation.id)) return;
    _conversations[conversation.id] = conversation;
    _changes.add(getConversations());
    if (_pendingWrites.add(conversation.id)) {
      _enqueue(() => _write(conversation.id));
    }
  }

  @override
  bool deleteConversation(String id) {
    _pendingWrites.remove(id);
    final removed = _conversations.remove(id) != null;
    _enqueue(() => _database.deleteConversation(id));
    if (removed) _changes.add(getConversations());
    return removed;
  }

  @override
  void deleteAllConversations() {
    _pendingWrites.clear();
    final hadConversations = _conversations.isNotEmpty;
    _conversations.clear();
    _enqueue(_database.deleteAllConversations);
    final rotateKey = _rotateKey;
    if (rotateKey != null) {
      _enqueue(() async {
        try {
          await rotateKey();
        } on Object {
          AppLogger.warning('conversation_db_key_rotation_failed');
        }
      });
    }
    if (hadConversations) _changes.add(const []);
  }

  @override
  bool get storesHistoryOnServer => false;

  @override
  Future<void> refreshConversations() async {}

  @override
  Future<ChatConversation?> openConversation(String id) async =>
      findConversation(id);

  @override
  Future<bool> removeConversation(String id) async {
    _database.beginIndividualHistoryDeletion(id);
    final persisted = Future<void>.sync(
      () => _database.persistIndividualHistoryDeletion(id),
    ).then((_) => true, onError: (Object _) => false);
    _pendingWrites.remove(id);
    final removed =
        _conversations.remove(id) != null ||
        _individuallyDeletedIds.contains(id);
    _individuallyDeletedIds.add(id);
    final deletion = _enqueueChecked(() async {
      if (!await persisted) throw StateError('deletion_intent_not_saved');
      await _database.deleteIndividualHistoryAndDailyFeedback(id);
    });
    if (removed) _changes.add(getConversations());
    await deletion;
    return removed;
  }

  @override
  Future<void> removeAllConversations() async {
    _pendingWrites.clear();
    final hadConversations = _conversations.isNotEmpty;
    _conversations.clear();
    final deletion = _enqueueChecked(() async {
      await _database.deleteAllConversations();
      await _rotateKey?.call();
    });
    if (hadConversations) _changes.add(const []);
    await deletion;
  }

  @override
  Stream<List<ChatConversation>> watchConversations() => _changes.stream;

  @override
  Future<void> deleteExpired(DateTime now) async {
    final expiredIds = _conversations.values
        .where((conversation) => !_isRetained(conversation, now))
        .map((conversation) => conversation.id)
        .toList();
    for (final id in expiredIds) {
      _pendingWrites.remove(id);
      _conversations.remove(id);
    }
    if (expiredIds.isNotEmpty) _changes.add(getConversations());
    final result = Completer<void>();
    _queue = _queue.then((_) async {
      try {
        await _database.deleteConversationsUpdatedBefore(
          now.toUtc().subtract(conversationRetention),
        );
        result.complete();
      } on Object catch (error, stackTrace) {
        result.completeError(error, stackTrace);
      }
    });
    await result.future;
  }

  DateTime _now() => (clock?.call() ?? DateTime.now()).toUtc();

  bool _isRetained(ChatConversation conversation, DateTime now) {
    final updatedAt = conversation.updatedAt.toUtc();
    return updatedAt.millisecondsSinceEpoch > 0 &&
        !updatedAt.isAfter(now) &&
        !updatedAt.isBefore(now.subtract(conversationRetention));
  }

  Future<void> close() async {
    await _queue;
    await _changes.close();
  }

  void _enqueue(Future<void> Function() operation) {
    _queue = _queue.then((_) async {
      try {
        await operation();
      } on Object {
        // 本文や ID はログに出さない。
        AppLogger.warning('conversation_db_write_failed');
      }
    });
  }

  Future<void> _enqueueChecked(Future<void> Function() operation) {
    final result = Completer<void>();
    _queue = _queue.then((_) async {
      try {
        await operation();
        result.complete();
      } on Object {
        AppLogger.warning('conversation_db_write_failed');
        result.completeError(const ChatApiException(ChatFailureKind.unknown));
      }
    });
    return result.future;
  }

  Future<void> _write(String id) async {
    _pendingWrites.remove(id);
    final conversation = _conversations[id];
    // 送信前の空の会話は保存しない。
    if (conversation == null || conversation.messages.isEmpty) return;
    await _database.saveConversation(_conversationRow(conversation), [
      for (final (index, message) in conversation.messages.indexed)
        _messageRow(conversation.id, index, message),
    ]);
  }

  ConversationRow _conversationRow(
    ChatConversation conversation,
  ) => ConversationRow(
    id: conversation.id,
    kind: 'chat',
    partnerId:
        '${_languageCode(conversation.learningLanguage)}_${conversation.voiceType.name}',
    learningLanguage: conversation.learningLanguage.name,
    conversationMode: conversation.conversationMode.name,
    occupationCode: conversation.scenario?.occupation.code,
    sceneId: conversation.scenario?.sceneId,
    title: null,
    createdAt: conversation.createdAt.toUtc().millisecondsSinceEpoch,
    updatedAt: conversation.updatedAt.toUtc().millisecondsSinceEpoch,
    hasRequested: conversation.hasSubmittedRequest,
  );

  MessageRow _messageRow(
    String conversationId,
    int index,
    ChatMessage message,
  ) => MessageRow(
    id: message.id,
    conversationId: conversationId,
    role: message.role.name,
    body: message.text,
    sentAt: message.createdAt.toUtc().millisecondsSinceEpoch,
    status: message.status.name,
    replyToMessageId: message.replyToMessageId,
    generationRequestId: message.generationRequestId,
    position: index,
  );

  /// アプリが知らない値を含む行は表示できないため読み飛ばす。
  ChatConversation? _restore(ConversationRow row, List<MessageRow> messages) {
    if (row.kind != 'chat') return null;
    final language = _enumByName(LearningLanguage.values, row.learningLanguage);
    final mode = _enumByName(ConversationMode.values, row.conversationMode);
    final voice = _enumByName(
      ChatVoiceType.values,
      row.partnerId.split('_').last,
    );
    if (language == null || mode == null || voice == null) return null;
    final occupationCode = row.occupationCode;
    final sceneId = row.sceneId;
    final scenario = occupationCode == null || sceneId == null
        ? null
        : ChatScenario.tryParse({
            'occupation': occupationCode,
            'sceneId': sceneId,
          });
    final restoredMessages = <ChatMessage>[];
    for (final message in messages) {
      final role = _enumByName(ChatMessageRole.values, message.role);
      final status = _enumByName(ChatMessageStatus.values, message.status);
      if (role == null || status == null) continue;
      restoredMessages.add(
        ChatMessage(
          id: message.id,
          role: role,
          text: message.body,
          createdAt: _fromMillis(message.sentAt),
          // 前回の終了時に送信中・生成中だったメッセージは中断扱いにする。
          status: switch (status) {
            ChatMessageStatus.sending => ChatMessageStatus.failed,
            ChatMessageStatus.streaming => ChatMessageStatus.interrupted,
            _ => status,
          },
          replyToMessageId: message.replyToMessageId,
          generationRequestId: message.generationRequestId,
        ),
      );
    }
    return ChatConversation(
      id: row.id,
      learningLanguage: language,
      voiceType: voice,
      conversationMode: mode,
      createdAt: _fromMillis(row.createdAt),
      updatedAt: _fromMillis(row.updatedAt),
      hasServerHistory: row.hasRequested,
      scenario: scenario,
      messages: restoredMessages,
    );
  }

  static DateTime _fromMillis(int value) =>
      DateTime.fromMillisecondsSinceEpoch(value, isUtc: true);

  static T? _enumByName<T extends Enum>(List<T> values, String name) =>
      values.where((value) => value.name == name).firstOrNull;

  static String _languageCode(LearningLanguage language) => switch (language) {
    LearningLanguage.zh => 'zh-Hans',
    _ => language.name,
  };
}
