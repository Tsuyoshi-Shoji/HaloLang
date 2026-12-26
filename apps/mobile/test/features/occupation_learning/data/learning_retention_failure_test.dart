import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/app_database.dart';
import 'package:halolang/features/occupation_learning/data/local_occupation_learning_repository.dart';
import 'package:mocktail/mocktail.dart';

class _Database extends Mock implements AppDatabase {}

void main() {
  setUpAll(() => registerFallbackValue(DateTime.utc(2020)));

  test('削除失敗後も期限切れ・未来・不正な学習記録を表示しない', () async {
    final now = DateTime.utc(2026, 12, 21);
    final database = _Database();
    LearningRecordRow row(String language, DateTime time) => LearningRecordRow(
      learningLanguage: language,
      occupationCode: 'student',
      sceneIds: '[]',
      presentedVocabularyIds: '[]',
      usedVocabularyIds: '[]',
      hintCounts: '{}',
      lastUsedAt: time.millisecondsSinceEpoch,
    );
    when(database.loadLearningRecords).thenAnswer(
      (_) async => [
        row('en', now.subtract(const Duration(days: 180))),
        row('ko', now.add(const Duration(seconds: 1))),
        row('ja', DateTime.fromMillisecondsSinceEpoch(0, isUtc: true)),
        row('zh', now.subtract(const Duration(days: 180, milliseconds: -1))),
      ],
    );
    when(
      () => database.deleteLearningRecordsUsedBefore(any()),
    ).thenAnswer((_) async => throw StateError('delete failed'));
    final repository = LocalOccupationLearningRepository(
      database,
      clock: () => now,
    );
    await expectLater(repository.deleteExpired(now), throwsStateError);
    final records = await repository.fetchRecords();
    expect(records.map((record) => record.learningLanguage.name), ['zh']);
    verify(
      () => database.deleteLearningRecordsUsedBefore(
        now
            .subtract(const Duration(days: 180))
            .add(const Duration(milliseconds: 1)),
      ),
    ).called(1);
  });
}
