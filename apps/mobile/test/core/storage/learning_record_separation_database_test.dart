import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/app_database.dart';
import 'package:halolang/core/database/database_opener.dart';
import 'package:halolang/core/storage/learning_record_separation.dart';

void main() {
  late AppDatabase source;
  late AppDatabase destination;

  setUp(() async {
    source = AppDatabase(NativeDatabase.memory());
    destination = AppDatabase(NativeDatabase.memory());
    await source.writeSetting('profile', 'kept');
    await source.writeSetting('consent', 'kept');
    await source.saveLearningRecord(
      const LearningRecordRow(
        learningLanguage: 'en',
        occupationCode: 'office',
        sceneIds: '["visit"]',
        presentedVocabularyIds: '[]',
        usedVocabularyIds: '[]',
        hintCounts: '{}',
        lastUsedAt: 1,
      ),
    );
  });

  tearDown(() async {
    await source.close();
    await destination.close();
  });

  Future<void> run() => LearningRecordSeparation(
    source: source,
    destination: destination,
    newRecordOrigin: LearningRecordOrigin.closedTest,
    scrubSource: () => scrubLegacyLearningRecords(source),
    scrubDestination: () => scrubLegacyLearningRecords(destination),
  ).run();

  test('コピー先の書込みが失敗しても元DBを維持し、再試行で設定以外だけ移す', () async {
    await destination.loadLearningRecords();
    await destination.customStatement('''
      CREATE TRIGGER reject_learning_insert BEFORE INSERT ON learning_records
      BEGIN SELECT RAISE(FAIL, 'injected'); END
    ''');

    await expectLater(run(), throwsA(isA<Object>()));

    expect(await source.loadLearningRecords(), hasLength(1));
    expect(await source.readSetting('profile'), 'kept');
    expect(
      await destination.readSetting(
        LearningRecordSeparation.destinationMarkerKey,
      ),
      isNull,
    );
    await destination.customStatement('DROP TRIGGER reject_learning_insert');
    await run();

    expect(await source.loadLearningRecords(), isEmpty);
    expect(await destination.loadLearningRecords(), hasLength(1));
    expect(await source.readSetting('consent'), 'kept');
    expect(await destination.readSetting('profile'), isNull);
  });

  test('元DBの削除失敗はロールバックされ、コピー済みデータとともに再試行できる', () async {
    await source.customStatement('''
      CREATE TRIGGER reject_learning_delete BEFORE DELETE ON learning_records
      BEGIN SELECT RAISE(FAIL, 'injected'); END
    ''');

    await expectLater(run(), throwsA(isA<Object>()));

    expect(await source.loadLearningRecords(), hasLength(1));
    expect(await destination.loadLearningRecords(), hasLength(1));
    expect(
      await source.readSetting(LearningRecordSeparation.sourceMarkerKey),
      isNull,
    );
    await source.customStatement('DROP TRIGGER reject_learning_delete');
    await run();

    expect(await source.loadLearningRecords(), isEmpty);
    expect(await destination.loadLearningRecords(), hasLength(1));
    expect(await source.readSetting('profile'), 'kept');
  });
}
