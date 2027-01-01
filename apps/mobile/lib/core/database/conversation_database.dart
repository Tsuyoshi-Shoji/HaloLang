import 'dart:async';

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

  int _historyGeneration = 0;
  bool _allHistoryDeletionBlocked = false;
  final _pendingIndividualDeletions = <String>{};
  final _persistedIndividualDeletions = <String>{};
  final _historyInvalidations = StreamController<void>.broadcast(sync: true);
  Future<void> _individualDeletionQueue = Future.value();

  /// 全履歴削除前に始まった生成結果の再保存を拒否する世代。
  int get historyGeneration => _historyGeneration;

  Stream<void> get historyInvalidations => _historyInvalidations.stream;

  void beginIndividualHistoryDeletion(String conversationId) {
    if (!_pendingIndividualDeletions.add(conversationId)) return;
    _historyGeneration++;
    _historyInvalidations.add(null);
  }

  Future<void> _ensurePendingDeletionTable() => customStatement('''
    CREATE TABLE IF NOT EXISTS pending_individual_history_deletions (
      conversation_id TEXT NOT NULL PRIMARY KEY
    )
  ''');

  Future<void> _createFeedbackGenerationTable() async {
    await customStatement('''
      CREATE TABLE feedback_history_generation (
        id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
        generation INTEGER NOT NULL
          CHECK (typeof(generation) = 'integer' AND generation >= 0)
      )
    ''');
    await customStatement(
      'INSERT INTO feedback_history_generation (id, generation) VALUES (1, 0)',
    );
  }

  Future<int> _readFeedbackGeneration() async {
    final rows = await customSelect('''
      SELECT generation,
        EXISTS(SELECT 1 FROM pending_individual_history_deletions) AS pending
      FROM feedback_history_generation WHERE id = 1
    ''').get();
    if (rows.length != 1) throw StateError('feedback_generation_unavailable');
    final generation = rows.single.read<int>('generation');
    if (generation < 0 || rows.single.read<int>('pending') != 0) {
      throw StateError('feedback_generation_unavailable');
    }
    return generation;
  }

  Future<int> readFeedbackGeneration() async {
    if (_allHistoryDeletionBlocked || _pendingIndividualDeletions.isNotEmpty) {
      throw StateError('history_deletion_pending');
    }
    final generation = await _readFeedbackGeneration();
    if (_allHistoryDeletionBlocked || _pendingIndividualDeletions.isNotEmpty) {
      throw StateError('history_deletion_pending');
    }
    return generation;
  }

  Future<void> _advanceFeedbackGeneration() async {
    final changed = await customUpdate('''
      UPDATE feedback_history_generation SET generation = generation + 1
      WHERE id = 1 AND generation < 9223372036854775807
    ''');
    if (changed != 1) throw StateError('feedback_generation_unavailable');
  }

  Future<void> verifyFeedbackSources(
    int expectedGeneration,
    Iterable<String> conversationIds,
  ) => transaction(() async {
    if (await readFeedbackGeneration() != expectedGeneration) {
      throw StateError('history_deleted_during_feedback_generation');
    }
    for (final id in conversationIds.toSet()) {
      final row = await (select(
        conversations,
      )..where((conversation) => conversation.id.equals(id))).getSingleOrNull();
      if (row == null) throw StateError('feedback_source_unavailable');
    }
  });

  Future<void> deleteIndividualHistoryAndDailyFeedback(String id) {
    if (!_pendingIndividualDeletions.contains(id)) {
      beginIndividualHistoryDeletion(id);
    }
    return _queueIndividualDeletion(() => _deleteIndividualHistory(id));
  }

  Future<void> persistIndividualHistoryDeletion(String id) {
    if (!_pendingIndividualDeletions.contains(id)) {
      beginIndividualHistoryDeletion(id);
    }
    return _queueIndividualDeletion(
      () => _persistIndividualHistoryDeletion(id),
    );
  }

  Future<void> _persistIndividualHistoryDeletion(String id) async {
    if (!_pendingIndividualDeletions.contains(id)) return;
    if (_persistedIndividualDeletions.contains(id)) return;
    await transaction(() async {
      final inserted = await customUpdate(
        'INSERT OR IGNORE INTO pending_individual_history_deletions '
        '(conversation_id) VALUES (?)',
        variables: [Variable.withString(id)],
      );
      if (inserted == 1) {
        await _advanceFeedbackGeneration();
      } else if (inserted != 0) {
        throw StateError('history_deletion_marker_failed');
      }
    });
    _persistedIndividualDeletions.add(id);
  }

  Future<void> _deleteIndividualHistory(String id) async {
    if (!_pendingIndividualDeletions.contains(id)) return;
    await _persistIndividualHistoryDeletion(id);
    await _completeIndividualHistoryDeletion(id);
  }

  Future<void> resumeIndividualHistoryDeletions() =>
      _queueIndividualDeletion(() async {
        final pending = await customSelect(
          'SELECT conversation_id FROM pending_individual_history_deletions',
        ).get();
        for (final row in pending) {
          final id = row.read<String>('conversation_id');
          _persistedIndividualDeletions.add(id);
          if (!_pendingIndividualDeletions.contains(id)) {
            beginIndividualHistoryDeletion(id);
          }
        }
        for (final id in _pendingIndividualDeletions.toList()) {
          await _deleteIndividualHistory(id);
        }
      });

  Future<void> _queueIndividualDeletion(Future<void> Function() action) {
    final result = Completer<void>();
    _individualDeletionQueue = _individualDeletionQueue.then((_) async {
      try {
        await action();
        result.complete();
      } on Object catch (error, stackTrace) {
        result.completeError(error, stackTrace);
      }
    });
    return result.future;
  }

  Future<void> _completeIndividualHistoryDeletion(String id) async {
    await transaction(() async {
      final pending = await customSelect(
        'SELECT conversation_id FROM pending_individual_history_deletions '
        'WHERE conversation_id = ?',
        variables: [Variable.withString(id)],
      ).getSingleOrNull();
      if (pending == null) return;
      await delete(dailyFeedbacks).go();
      await deleteConversation(id);
      await customStatement(
        'DELETE FROM pending_individual_history_deletions '
        'WHERE conversation_id = ?',
        [id],
      );
    });
    _pendingIndividualDeletions.remove(id);
    _persistedIndividualDeletions.remove(id);
    _historyGeneration++;
    _historyInvalidations.add(null);
  }

  Future<int> readStoragePolicy() async {
    final row = await customSelect('PRAGMA application_id').getSingle();
    return row.read<int>('application_id');
  }

  Future<void> writeStoragePolicy(int value) {
    if (value < 0 || value > 0x7fffffff) {
      throw ArgumentError.value(value, 'value');
    }
    return customStatement('PRAGMA application_id = $value');
  }

  Future<bool> hasHistoryData() async {
    final row = await customSelect('''
      SELECT EXISTS(SELECT 1 FROM conversations)
        OR EXISTS(SELECT 1 FROM messages)
        OR EXISTS(SELECT 1 FROM conversation_feedbacks)
        OR EXISTS(SELECT 1 FROM daily_feedbacks) AS has_history
    ''').getSingle();
    return row.read<int>('has_history') != 0;
  }

  Future<void> scrubHistoryPages() async {
    final mode = await customSelect('PRAGMA journal_mode = DELETE').getSingle();
    if (!const {'delete', 'memory'}.contains(mode.data['journal_mode'])) {
      throw StateError('conversation_journal_mode_unavailable');
    }
    await customStatement('VACUUM');
    final rows = await customSelect('PRAGMA wal_checkpoint(TRUNCATE)').get();
    if (rows.length != 1 || rows.single.data['busy'] != 0) {
      throw StateError('conversation_checkpoint_failed');
    }
  }

  @override
  int get schemaVersion => 3;

  @override
  MigrationStrategy get migration => MigrationStrategy(
    onCreate: (migrator) async {
      await migrator.createAll();
      await _ensurePendingDeletionTable();
      await _createFeedbackGenerationTable();
    },
    onUpgrade: (migrator, from, to) async {
      if (from < 2) await migrator.createTable(dailyFeedbacks);
      if (from < 3) {
        await _ensurePendingDeletionTable();
        await _createFeedbackGenerationTable();
      }
    },
    beforeOpen: (details) async {
      await customStatement('PRAGMA foreign_keys = ON');
      final rows = await customSelect(
        'SELECT generation FROM feedback_history_generation WHERE id = 1',
      ).get();
      if (rows.length != 1 || rows.single.read<int>('generation') < 0) {
        throw StateError('feedback_generation_unavailable');
      }
      await customSelect(
        'SELECT COUNT(*) AS count FROM pending_individual_history_deletions',
      ).getSingle();
    },
  );

  Future<String?> loadConversationFeedback(String conversationId) async {
    if (_allHistoryDeletionBlocked ||
        _pendingIndividualDeletions.contains(conversationId)) {
      throw StateError('individual_history_deletion_pending');
    }
    final generation = await readFeedbackGeneration();
    final row =
        await (select(conversationFeedbacks)..where(
              (feedback) => feedback.conversationId.equals(conversationId),
            ))
            .getSingleOrNull();
    if (await readFeedbackGeneration() != generation) {
      throw StateError('history_deleted_during_feedback_load');
    }
    return row?.json;
  }

  Future<void> saveConversationFeedback(
    String conversationId,
    String json,
    DateTime createdAt, {
    int? expectedHistoryGeneration,
    required int expectedPersistentGeneration,
  }) => transaction(() async {
    if (_allHistoryDeletionBlocked ||
        _pendingIndividualDeletions.contains(conversationId) ||
        (expectedHistoryGeneration != null &&
            expectedHistoryGeneration != _historyGeneration)) {
      throw StateError('history_deleted_during_feedback_generation');
    }
    if (await _readFeedbackGeneration() != expectedPersistentGeneration) {
      throw StateError('history_deleted_during_feedback_generation');
    }
    await into(conversationFeedbacks).insertOnConflictUpdate(
      ConversationFeedbackRow(
        conversationId: conversationId,
        json: json,
        createdAt: createdAt.toUtc().millisecondsSinceEpoch,
      ),
    );
  });

  Future<void> deleteConversationFeedback(String conversationId) => (delete(
    conversationFeedbacks,
  )..where((feedback) => feedback.conversationId.equals(conversationId))).go();

  Future<List<DailyFeedbackRow>> loadDailyFeedbacks(String month) async {
    if (_allHistoryDeletionBlocked || _pendingIndividualDeletions.isNotEmpty) {
      throw StateError('individual_history_deletion_pending');
    }
    final generation = await readFeedbackGeneration();
    final rows =
        await (select(dailyFeedbacks)
              ..where((feedback) => feedback.date.like('$month-%'))
              ..orderBy([(feedback) => OrderingTerm.asc(feedback.date)]))
            .get();
    if (await readFeedbackGeneration() != generation) {
      throw StateError('history_deleted_during_feedback_load');
    }
    return rows;
  }

  Future<List<DailyFeedbackRow>> loadDailyFeedbacksForRetention() =>
      select(dailyFeedbacks).get();

  /// 読込後に上書き・削除された集約を復活させず、保持起算日だけを短縮する。
  Future<void> tightenDailyFeedbackRetentionStart(
    DailyFeedbackRow previous,
    int createdAt,
  ) {
    if (createdAt <= 0 || createdAt >= previous.createdAt) {
      throw ArgumentError.value(createdAt, 'createdAt');
    }
    return (update(dailyFeedbacks)..where(
          (row) =>
              row.date.equals(previous.date) &
              row.kind.equals(previous.kind) &
              row.createdAt.equals(previous.createdAt) &
              row.json.equals(previous.json),
        ))
        .write(DailyFeedbacksCompanion(createdAt: Value(createdAt)));
  }

  Future<void> saveDailyFeedback(
    String date,
    String kind,
    String json,
    DateTime createdAt, {
    int? expectedHistoryGeneration,
    required int expectedPersistentGeneration,
  }) => transaction(() async {
    if (_allHistoryDeletionBlocked ||
        _pendingIndividualDeletions.isNotEmpty ||
        expectedHistoryGeneration != null &&
            expectedHistoryGeneration != _historyGeneration) {
      throw StateError('history_deleted_during_feedback_generation');
    }
    if (await _readFeedbackGeneration() != expectedPersistentGeneration) {
      throw StateError('history_deleted_during_feedback_generation');
    }
    await into(dailyFeedbacks).insertOnConflictUpdate(
      DailyFeedbackRow(
        date: date,
        kind: kind,
        json: json,
        createdAt: createdAt.toUtc().millisecondsSinceEpoch,
      ),
    );
  });

  Future<void> deleteDailyFeedback(String date, String kind) =>
      (delete(dailyFeedbacks)..where(
            (feedback) =>
                feedback.date.equals(date) & feedback.kind.equals(kind),
          ))
          .go();

  Future<int> deleteDailyFeedbackIfUnchanged(DailyFeedbackRow previous) =>
      (delete(dailyFeedbacks)..where(
            (row) =>
                row.date.equals(previous.date) &
                row.kind.equals(previous.kind) &
                row.createdAt.equals(previous.createdAt) &
                row.json.equals(previous.json),
          ))
          .go();

  Future<void> deleteDailyFeedbacksCreatedOnOrBefore(
    DateTime cutoff, {
    Set<String> verifiedCallDates = const {},
    Set<String> verifiedChatDates = const {},
  }) =>
      (delete(dailyFeedbacks)..where(
            (row) =>
                row.createdAt.isSmallerOrEqualValue(
                  cutoff.toUtc().millisecondsSinceEpoch,
                ) &
                ((row.kind.equals('chat') & row.date.isIn(verifiedChatDates)) |
                    (row.kind.equals('call') &
                        row.date.isIn(verifiedCallDates))),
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

  Future<void> deleteAllConversations() async {
    _allHistoryDeletionBlocked = true;
    _historyGeneration++;
    _historyInvalidations.add(null);
    await transaction(() async {
      await _advanceFeedbackGeneration();
      await delete(dailyFeedbacks).go();
      await delete(conversationFeedbacks).go();
      await delete(messages).go();
      await delete(conversations).go();
    });
    _allHistoryDeletionBlocked = false;
    _historyGeneration++;
    _historyInvalidations.add(null);
  }

  @override
  Future<void> close() async {
    await _individualDeletionQueue;
    await _historyInvalidations.close();
    await super.close();
  }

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
