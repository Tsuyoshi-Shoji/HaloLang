import 'package:drift/drift.dart';

part 'app_database.g.dart';

/// プロフィール・設定・同意記録などの key-value。
@DataClassName('SettingRow')
class Settings extends Table {
  TextColumn get key => text()();
  TextColumn get value => text()();

  @override
  Set<Column<Object>> get primaryKey => {key};
}

/// 職業別シナリオの学習記録（学習言語 × 職業）。会話本文は持たない。
///
/// ID 集合・ヒント回数は JSON 文字列、`lastUsedAt` は UTC のエポックミリ秒。
@DataClassName('LearningRecordRow')
class LearningRecords extends Table {
  TextColumn get learningLanguage => text()();
  TextColumn get occupationCode => text()();
  TextColumn get sceneIds => text()();
  TextColumn get presentedVocabularyIds => text()();
  TextColumn get usedVocabularyIds => text()();
  TextColumn get hintCounts => text()();
  IntColumn get lastUsedAt => integer()();

  @override
  Set<Column<Object>> get primaryKey => {learningLanguage, occupationCode};
}

/// アプリ DB（app.sqlite）。OS バックアップの対象。
///
/// 学習記録は旧版の移行元としてのみ残す。新規の記録は同じスキーマを使う
/// バックアップ除外先の learning_records.sqlite に保存する。
///
/// 段階1では暗号化しない。バックアップ復元先の端末で鍵を復元する方式が
/// 未確定のため（端末内 Keychain / Keystore の鍵はバックアップ・移行されない）。
/// 会話本文はここに保存しないこと（会話は `ConversationDatabase`）。
@DriftDatabase(tables: [Settings, LearningRecords])
class AppDatabase extends _$AppDatabase {
  AppDatabase(super.executor);

  @override
  int get schemaVersion => 1;

  Future<String?> readSetting(String key) async {
    final row = await (select(
      settings,
    )..where((row) => row.key.equals(key))).getSingleOrNull();
    return row?.value;
  }

  Future<void> writeSetting(String key, String value) =>
      into(settings).insertOnConflictUpdate(SettingRow(key: key, value: value));

  Future<void> deleteSetting(String key) =>
      (delete(settings)..where((row) => row.key.equals(key))).go();

  Future<List<LearningRecordRow>> loadLearningRecords() =>
      select(learningRecords).get();

  Future<void> saveLearningRecord(LearningRecordRow record) =>
      into(learningRecords).insertOnConflictUpdate(record);

  Future<void> deleteLearningRecord(
    String learningLanguage,
    String occupationCode,
  ) =>
      (delete(learningRecords)..where(
            (row) =>
                row.learningLanguage.equals(learningLanguage) &
                row.occupationCode.equals(occupationCode),
          ))
          .go();

  Future<void> deleteAllLearningRecords() => delete(learningRecords).go();

  /// `lastUsedAt` が [cutoff] より古い学習記録を削除し、件数を返す。
  Future<int> deleteLearningRecordsUsedBefore(DateTime cutoff) =>
      (delete(learningRecords)..where(
            (row) => row.lastUsedAt.isSmallerThanValue(
              cutoff.toUtc().millisecondsSinceEpoch,
            ),
          ))
          .go();
}
