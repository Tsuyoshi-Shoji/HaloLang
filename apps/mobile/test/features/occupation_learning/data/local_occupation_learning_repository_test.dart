import 'package:drift/drift.dart' show driftRuntimeOptions;
import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/app_database.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';
import 'package:halolang/features/occupation_learning/data/local_occupation_learning_repository.dart';
import 'package:halolang/features/occupation_learning/domain/occupation_learning.dart';

void main() {
  driftRuntimeOptions.dontWarnAboutMultipleDatabases = true;
  final now = DateTime.utc(2026, 6, 1, 9);
  final occupations = Occupation.values.where((o) => o.hasScenarios).toList();
  late AppDatabase database;
  late LocalOccupationLearningRepository repository;

  setUp(() {
    database = AppDatabase(NativeDatabase.memory());
    repository = LocalOccupationLearningRepository(database);
  });

  tearDown(() => database.close());

  LearningRecord record(
    LearningLanguage language,
    Occupation occupation,
    DateTime lastUsedAt,
  ) => LearningRecord(
    learningLanguage: language,
    occupation: occupation,
    practicedSceneIds: {'first_visit'},
    usedVocabularyIds: {'quote'},
    presentedVocabularyIds: {'quote', 'discount'},
    hintCounts: {FeedbackHint.values.first: 2},
    lastUsedAt: lastUsedAt,
  );

  test('保存した学習記録を新しい順に読み込む', () async {
    await repository.saveRecord(
      record(LearningLanguage.en, occupations.first, now),
    );
    await repository.saveRecord(
      record(
        LearningLanguage.ko,
        occupations.first,
        now.subtract(const Duration(days: 1)),
      ),
    );

    final records = await repository.fetchRecords();

    expect(records.map((r) => r.learningLanguage), [
      LearningLanguage.en,
      LearningLanguage.ko,
    ]);
    expect(records.first.reviewVocabularyIds, {'discount'});
    expect(records.first.hintCounts, {FeedbackHint.values.first: 2});
    expect(records.first.lastUsedAt, now);
  });

  test('言語×職業単位の削除と全件削除ができる', () async {
    await repository.saveRecord(
      record(LearningLanguage.en, occupations.first, now),
    );
    await repository.saveRecord(
      record(LearningLanguage.ko, occupations.first, now),
    );

    await repository.deleteRecord(LearningLanguage.en, occupations.first);
    expect(
      (await repository.fetchRecords()).single.learningLanguage,
      LearningLanguage.ko,
    );

    await repository.deleteAllRecords();
    expect(await repository.fetchRecords(), isEmpty);
  });

  test('最終利用から1年を超えた学習記録だけを自動削除する', () async {
    const retention = Duration(days: 365);
    await repository.saveRecord(
      record(LearningLanguage.en, occupations.first, now.subtract(retention)),
    );
    await repository.saveRecord(
      record(
        LearningLanguage.ko,
        occupations.first,
        now.subtract(retention + const Duration(milliseconds: 1)),
      ),
    );

    await repository.deleteExpired(now);

    expect(
      (await repository.fetchRecords()).single.learningLanguage,
      LearningLanguage.en,
    );
  });

  test('場面の取得元がなければ利用不可にする', () async {
    await expectLater(
      repository.fetchScenes(occupations.first),
      throwsA(OccupationLearningFailure.unavailable),
    );
  });
}
