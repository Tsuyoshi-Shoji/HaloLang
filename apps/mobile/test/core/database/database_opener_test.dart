import 'dart:io';

import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/conversation_database.dart';
import 'package:halolang/core/database/database_opener.dart';
import 'package:path/path.dart' as p;

void main() {
  group('isNotADatabaseError', () {
    test('SQLITE_NOTADB のとき、true になる', () {
      expect(
        isNotADatabaseError(
          SqliteException(
            extendedResultCode: 26,
            message: 'file is not a database',
          ),
        ),
        isTrue,
      );
    });

    test('ほかの SQLite エラーや例外のとき、false になる', () {
      expect(
        isNotADatabaseError(
          SqliteException(extendedResultCode: 5, message: 'database is locked'),
        ),
        isFalse,
      );
      expect(isNotADatabaseError(StateError('other')), isFalse);
    });
  });

  group('振り返りの共有世代', () {
    late Directory directory;
    late File file;
    final opened = <ConversationDatabase>[];
    final key = List.filled(32, '01').join();

    ConversationDatabase open() {
      final database = ConversationDatabase(
        NativeDatabase(
          file,
          setup: (connection) => configureEncryptedDatabase(connection, key),
        ),
      );
      opened.add(database);
      return database;
    }

    setUp(() async {
      directory = Directory(
        p.join(
          Directory.current.path,
          '.dart_tool',
          'feedback_guard_${pid}_${DateTime.now().microsecondsSinceEpoch}',
        ),
      );
      if (await directory.exists()) throw StateError('fixture_exists');
      await directory.create(recursive: true);
      file = File(p.join(directory.path, conversationDatabaseFileName));
    });

    tearDown(() async {
      for (final database in opened.reversed) {
        await database.close();
      }
      opened.clear();
      if (await directory.exists()) await directory.delete(recursive: true);
    });

    test('別接続の個別削除保留・完了後とも古い世代の保存を拒否する', () async {
      final first = open();
      final second = open();
      final now = DateTime.utc(2027, 1, 2);
      await first.saveConversation(
        ConversationRow(
          id: 'keep',
          kind: 'chat',
          partnerId: 'en_male',
          learningLanguage: 'en',
          conversationMode: 'daily',
          occupationCode: null,
          sceneId: null,
          title: null,
          createdAt: now.millisecondsSinceEpoch,
          updatedAt: now.millisecondsSinceEpoch,
          hasRequested: true,
        ),
        [],
      );
      final oldGeneration = await second.readFeedbackGeneration();
      first.beginIndividualHistoryDeletion('removed');
      await first.persistIndividualHistoryDeletion('removed');

      await expectLater(second.readFeedbackGeneration(), throwsStateError);
      await expectLater(
        second.saveDailyFeedback(
          '2027-01-02',
          'call',
          '{}',
          now,
          expectedPersistentGeneration: oldGeneration,
        ),
        throwsStateError,
      );
      await first.deleteIndividualHistoryAndDailyFeedback('removed');
      final currentGeneration = await second.readFeedbackGeneration();
      expect(currentGeneration, greaterThan(oldGeneration));
      await expectLater(
        second.verifyFeedbackSources(currentGeneration, ['removed']),
        throwsStateError,
      );
      await second.verifyFeedbackSources(currentGeneration, ['keep']);
      await expectLater(
        second.saveConversationFeedback(
          'keep',
          '{}',
          now,
          expectedPersistentGeneration: oldGeneration,
        ),
        throwsStateError,
      );
      await expectLater(
        second.saveDailyFeedback(
          '2027-01-02',
          'chat',
          '{}',
          now,
          expectedPersistentGeneration: oldGeneration,
        ),
        throwsStateError,
      );
      await second.saveConversationFeedback(
        'keep',
        '{}',
        now,
        expectedPersistentGeneration: currentGeneration,
      );
      expect(await second.loadConversationFeedback('keep'), '{}');
      expect(await second.loadConversations(), hasLength(1));
    });

    test('削除失敗の保留は別接続と再起動後も封止し、再試行できる', () async {
      final first = open();
      final second = open();
      final oldGeneration = await second.readFeedbackGeneration();
      first.beginIndividualHistoryDeletion('removed');
      await first.persistIndividualHistoryDeletion('removed');
      await first.customStatement('''
        CREATE TRIGGER reject_marker_delete
        BEFORE DELETE ON pending_individual_history_deletions
        BEGIN SELECT RAISE(FAIL, 'injected'); END
      ''');
      await expectLater(
        first.deleteIndividualHistoryAndDailyFeedback('removed'),
        throwsA(isA<Object>()),
      );
      await first.close();
      opened.remove(first);
      final reopened = open();
      await expectLater(reopened.readFeedbackGeneration(), throwsStateError);
      await expectLater(second.readFeedbackGeneration(), throwsStateError);
      await reopened.customStatement('DROP TRIGGER reject_marker_delete');
      await reopened.resumeIndividualHistoryDeletions();
      expect(await second.readFeedbackGeneration(), greaterThan(oldGeneration));
    });

    test('別接続の重複した削除完了は、新しく作られた日次結果を消さない', () async {
      final first = open();
      final second = open();
      final third = open();
      final now = DateTime.utc(2027, 1, 2);
      await third.readFeedbackGeneration();
      first.beginIndividualHistoryDeletion('removed');
      await first.persistIndividualHistoryDeletion('removed');
      second.beginIndividualHistoryDeletion('removed');
      await second.persistIndividualHistoryDeletion('removed');
      await first.deleteIndividualHistoryAndDailyFeedback('removed');

      final generation = await third.readFeedbackGeneration();
      await third.saveDailyFeedback(
        '2027-01-02',
        'chat',
        '{}',
        now,
        expectedPersistentGeneration: generation,
      );
      await second.deleteIndividualHistoryAndDailyFeedback('removed');
      expect(await third.loadDailyFeedbacks('2027-01'), hasLength(1));
      expect(await third.readFeedbackGeneration(), generation);
    });

    test('世代更新に失敗したとき、保留登録もロールバックされ再試行できる', () async {
      final first = open();
      final second = open();
      final generation = await second.readFeedbackGeneration();
      await first.customStatement('''
        CREATE TRIGGER reject_generation
        BEFORE UPDATE ON feedback_history_generation
        BEGIN SELECT RAISE(FAIL, 'injected'); END
      ''');
      first.beginIndividualHistoryDeletion('removed');
      await expectLater(
        first.persistIndividualHistoryDeletion('removed'),
        throwsA(isA<Object>()),
      );
      expect(await second.readFeedbackGeneration(), generation);
      expect(
        await second
            .customSelect(
              'SELECT conversation_id FROM pending_individual_history_deletions',
            )
            .get(),
        isEmpty,
      );
      await first.customStatement('DROP TRIGGER reject_generation');
      await first.persistIndividualHistoryDeletion('removed');
      await expectLater(second.readFeedbackGeneration(), throwsStateError);
      await first.deleteIndividualHistoryAndDailyFeedback('removed');
      expect(await second.readFeedbackGeneration(), greaterThan(generation));
    });

    test('全履歴削除も別接続の旧世代を無効にする', () async {
      final first = open();
      final second = open();
      final oldGeneration = await second.readFeedbackGeneration();
      await first.deleteAllConversations();
      await expectLater(
        second.saveDailyFeedback(
          '2027-01-02',
          'chat',
          '{}',
          DateTime.utc(2027, 1, 2),
          expectedPersistentGeneration: oldGeneration,
        ),
        throwsStateError,
      );
    });

    test('WAL接続でも個別削除後の旧世代を拒否する', () async {
      final first = open();
      final second = open();
      await first.readFeedbackGeneration();
      final mode = await first
          .customSelect('PRAGMA journal_mode = WAL')
          .getSingle();
      expect(mode.read<String>('journal_mode').toLowerCase(), 'wal');
      final oldGeneration = await second.readFeedbackGeneration();
      first.beginIndividualHistoryDeletion('removed');
      await first.persistIndividualHistoryDeletion('removed');
      await first.deleteIndividualHistoryAndDailyFeedback('removed');

      await expectLater(
        second.saveDailyFeedback(
          '2027-01-02',
          'call',
          '{}',
          DateTime.utc(2027, 1, 2),
          expectedPersistentGeneration: oldGeneration,
        ),
        throwsStateError,
      );
    });

    test('版2からの移行は既存日次記録を維持し、新しい世代を作る', () async {
      final first = open();
      final oldGeneration = await first.readFeedbackGeneration();
      await first.saveDailyFeedback(
        '2027-01-02',
        'chat',
        '{}',
        DateTime.utc(2027, 1, 2),
        expectedPersistentGeneration: oldGeneration,
      );
      await first.customStatement('DROP TABLE feedback_history_generation');
      await first.customStatement('PRAGMA user_version = 2');
      await first.close();
      opened.remove(first);
      final reopened = open();

      expect(await reopened.readFeedbackGeneration(), 0);
      expect(await reopened.loadDailyFeedbacks('2027-01'), hasLength(1));
    });

    test('版3の世代表が欠損したとき、再作成せず利用を拒否する', () async {
      final first = open();
      await first.readFeedbackGeneration();
      await first.customStatement('DROP TABLE feedback_history_generation');
      await first.close();
      opened.remove(first);
      final reopened = open();

      await expectLater(
        reopened.readFeedbackGeneration(),
        throwsA(isA<Object>()),
      );
    });
  });
}
