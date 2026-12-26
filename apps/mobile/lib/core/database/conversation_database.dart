import 'package:drift/drift.dart';

part 'conversation_database.g.dart';

/// 会話（チャット・通話）。日時は UTC のエポックミリ秒。
@DataClassName('ConversationRow')
class Conversations extends Table {
  TextColumn get id => text()();

  /// `chat` または `call`。
  TextColumn get kind => text()();
  TextColumn get partnerId => text()();
  TextColumn get learningLanguage => text()();
  TextColumn get conversationMode => text()();
  TextColumn get occupationCode => text().nullable()();
  TextColumn get sceneId => text().nullable()();
  TextColumn get title => text().nullable()();
  IntColumn get createdAt => integer()();
  IntColumn get updatedAt => integer()();

  /// 利用者が1回以上 AI に送信したか（設定変更の制限に使う）。
  BoolColumn get hasRequested => boolean()();

  @override
  Set<Column<Object>> get primaryKey => {id};
}

@DataClassName('MessageRow')
@TableIndex(name: 'messages_conversation_id', columns: {#conversationId})
class Messages extends Table {
  TextColumn get id => text()();
  TextColumn get conversationId =>
      text().references(Conversations, #id, onDelete: KeyAction.cascade)();
  TextColumn get role => text()();
  TextColumn get body => text().named('text')();
  IntColumn get sentAt => integer()();
  TextColumn get status => text()();
  TextColumn get replyToMessageId => text().nullable()();
  TextColumn get generationRequestId => text().nullable()();

  /// 会話内での表示順。
  IntColumn get position => integer()();

  @override
  Set<Column<Object>> get primaryKey => {id};
}

@DataClassName('ConversationFeedbackRow')
class ConversationFeedbacks extends Table {
  TextColumn get conversationId =>
      text().references(Conversations, #id, onDelete: KeyAction.cascade)();
  TextColumn get json => text()();
  IntColumn get createdAt => integer()();

  @override
  Set<Column<Object>> get primaryKey => {conversationId};
}

@DataClassName('DailyFeedbackRow')
class DailyFeedbacks extends Table {
  TextColumn get date => text()();
  TextColumn get kind => text()();
  TextColumn get json => text()();
  IntColumn get createdAt => integer()();

  @override
  Set<Column<Object>> get primaryKey => {date, kind};
}

/// 会話 DB（conversations.sqlite）。
///
/// SQLCipher で暗号化し、OS バックアップ対象外の場所に置く（`openConversationDatabase`）。
@DriftDatabase(
  tables: [Conversations, Messages, ConversationFeedbacks, DailyFeedbacks],
)
class ConversationDatabase extends _$ConversationDatabase {
  ConversationDatabase(super.executor);

  @override
  int get schemaVersion => 2;

  @override
  MigrationStrategy get migration => MigrationStrategy(
    onUpgrade: (migrator, from, to) async {
      if (from < 2) await migrator.createTable(dailyFeedbacks);
    },
    beforeOpen: (details) async {
      await customStatement('PRAGMA foreign_keys = ON');
    },
  );

  Future<String?> loadConversationFeedback(String conversationId) async {
    final row =
        await (select(conversationFeedbacks)..where(
              (feedback) => feedback.conversationId.equals(conversationId),
            ))
            .getSingleOrNull();
    return row?.json;
  }

  Future<void> saveConversationFeedback(
    String conversationId,
    String json,
    DateTime createdAt,
  ) => into(conversationFeedbacks).insertOnConflictUpdate(
    ConversationFeedbackRow(
      conversationId: conversationId,
      json: json,
      createdAt: createdAt.toUtc().millisecondsSinceEpoch,
    ),
  );

  Future<void> deleteConversationFeedback(String conversationId) => (delete(
    conversationFeedbacks,
  )..where((feedback) => feedback.conversationId.equals(conversationId))).go();

  Future<List<DailyFeedbackRow>> loadDailyFeedbacks(String month) =>
      (select(dailyFeedbacks)
            ..where((feedback) => feedback.date.like('$month-%'))
            ..orderBy([(feedback) => OrderingTerm.asc(feedback.date)]))
          .get();

  Future<void> saveDailyFeedback(
    String date,
    String kind,
    String json,
    DateTime createdAt,
  ) => into(dailyFeedbacks).insertOnConflictUpdate(
    DailyFeedbackRow(
      date: date,
      kind: kind,
      json: json,
      createdAt: createdAt.toUtc().millisecondsSinceEpoch,
    ),
  );

  Future<void> deleteDailyFeedback(String date, String kind) =>
      (delete(dailyFeedbacks)..where(
            (feedback) =>
                feedback.date.equals(date) & feedback.kind.equals(kind),
          ))
          .go();

  Future<List<(ConversationRow, List<MessageRow>)>> loadConversations() async {
    final conversationRows = await select(conversations).get();
    final messageRows =
        await (select(messages)..orderBy([
              (row) => OrderingTerm.asc(row.conversationId),
              (row) => OrderingTerm.asc(row.position),
            ]))
            .get();
    final byConversation = <String, List<MessageRow>>{};
    for (final message in messageRows) {
      (byConversation[message.conversationId] ??= []).add(message);
    }
    return [
      for (final conversation in conversationRows)
        (conversation, byConversation[conversation.id] ?? const []),
    ];
  }

  /// 会話と全メッセージを1トランザクションで置き換える。
  Future<void> saveConversation(
    ConversationRow conversation,
    List<MessageRow> conversationMessages,
  ) => transaction(() async {
    await into(conversations).insertOnConflictUpdate(conversation);
    await (delete(
      messages,
    )..where((row) => row.conversationId.equals(conversation.id))).go();
    await batch((batch) => batch.insertAll(messages, conversationMessages));
  });

  /// 会話・メッセージ・フィードバックを1トランザクションで削除する。
  Future<bool> deleteConversation(String id) => transaction(() async {
    await (delete(
      conversationFeedbacks,
    )..where((row) => row.conversationId.equals(id))).go();
    await (delete(
      messages,
    )..where((row) => row.conversationId.equals(id))).go();
    final deleted = await (delete(
      conversations,
    )..where((row) => row.id.equals(id))).go();
    return deleted > 0;
  });

  Future<void> deleteAllConversations() => transaction(() async {
    await delete(conversationFeedbacks).go();
    await delete(messages).go();
    await delete(conversations).go();
  });

  /// 空き領域を詰めたうえで、DB 全体を [keyHex] の鍵で暗号化し直す。
  Future<void> rekey(String keyHex) async {
    if (!RegExp(r'^[0-9a-f]{64}$').hasMatch(keyHex)) {
      throw ArgumentError('Invalid database key.');
    }
    await customStatement('VACUUM');
    await customStatement("PRAGMA rekey = \"x'$keyHex'\";");
  }

  /// `updatedAt` が [cutoff] より古い会話を削除し、削除した会話 ID を返す。
  Future<List<String>> deleteConversationsUpdatedBefore(DateTime cutoff) =>
      transaction(() async {
        final cutoffMs = cutoff.toUtc().millisecondsSinceEpoch;
        final expired =
            await (selectOnly(conversations)
                  ..addColumns([conversations.id])
                  ..where(conversations.updatedAt.isSmallerThanValue(cutoffMs)))
                .map((row) => row.read(conversations.id)!)
                .get();
        if (expired.isEmpty) return expired;
        await (delete(
          conversationFeedbacks,
        )..where((row) => row.conversationId.isIn(expired))).go();
        await (delete(
          messages,
        )..where((row) => row.conversationId.isIn(expired))).go();
        await (delete(
          conversations,
        )..where((row) => row.id.isIn(expired))).go();
        return expired;
      });
}
