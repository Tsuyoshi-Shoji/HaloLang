import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/app_database.dart';
import 'package:halolang/core/storage/learning_record_separation.dart';
import 'package:mocktail/mocktail.dart';

class _MemoryDatabase extends Mock implements AppDatabase {
  _MemoryDatabase() {
    when(() => readSetting(any())).thenAnswer(
      (invocation) async => values[invocation.positionalArguments[0]],
    );
    when(() => writeSetting(any(), any())).thenAnswer((invocation) async {
      values[invocation.positionalArguments[0] as String] =
          invocation.positionalArguments[1] as String;
    });
    when(loadLearningRecords).thenAnswer((_) async => [...rows]);
    when(() => saveLearningRecord(any())).thenAnswer((invocation) async {
      if (failCopy) throw StateError('copy_failed');
      final row = invocation.positionalArguments[0] as LearningRecordRow;
      rows.removeWhere(
        (existing) =>
            existing.learningLanguage == row.learningLanguage &&
            existing.occupationCode == row.occupationCode,
      );
      rows.add(row);
    });
    when(deleteAllLearningRecords).thenAnswer((_) async => rows.clear());
    when(() => transaction<void>(any())).thenAnswer((invocation) async {
      final savedRows = [...rows];
      final savedValues = {...values};
      try {
        await (invocation.positionalArguments[0] as Future<void> Function())();
      } on Object {
        rows
          ..clear()
          ..addAll(savedRows);
        values
          ..clear()
          ..addAll(savedValues);
        rethrow;
      }
    });
  }

  final rows = <LearningRecordRow>[];
  final values = <String, String>{};
  bool failCopy = false;
}

const _record = LearningRecordRow(
  learningLanguage: 'en',
  occupationCode: 'office',
  sceneIds: '["visit"]',
  presentedVocabularyIds: '["quote"]',
  usedVocabularyIds: '[]',
  hintCounts: '{}',
  lastUsedAt: 1,
);

void main() {
  setUpAll(() {
    registerFallbackValue(_record);
    registerFallbackValue(() async {});
  });

  late _MemoryDatabase source;
  late _MemoryDatabase destination;
  var sourceScrubFails = false;
  var destinationScrubFails = false;

  setUp(() {
    source = _MemoryDatabase();
    destination = _MemoryDatabase();
    sourceScrubFails = false;
    destinationScrubFails = false;
    source.values['profile'] = 'kept';
    source.values['consent'] = 'kept';
  });

  Future<void> run({
    LearningRecordOrigin origin = LearningRecordOrigin.closedTest,
  }) => LearningRecordSeparation(
    source: source,
    destination: destination,
    newRecordOrigin: origin,
    scrubSource: () async {
      if (sourceScrubFails) throw StateError('source_scrub_failed');
    },
    scrubDestination: () async {
      if (destinationScrubFails) throw StateError('destination_scrub_failed');
    },
  ).run();

  test('照合済みコピー後に学習記録だけ移し、由来不明の旧記録をテスト由来と断定しない', () async {
    source.rows.add(_record);

    await run();
    await run();

    expect(source.rows, isEmpty);
    expect(destination.rows, [_record]);
    expect(source.values['profile'], 'kept');
    expect(source.values['consent'], 'kept');
    expect(
      destination.values[LearningRecordSeparation.destinationMarkerKey],
      'v1:ready:legacyUnknown',
    );
    expect(destination.values.containsKey('profile'), isFalse);
  });

  test('コピーが失敗したとき、元データを消さず次回再試行できる', () async {
    source.rows.add(_record);
    destination.failCopy = true;

    await expectLater(run(), throwsStateError);
    expect(source.rows, [_record]);
    expect(source.values[LearningRecordSeparation.sourceMarkerKey], isNull);
    expect(destination.rows, isEmpty);

    destination.failCopy = false;
    await run();
    expect(destination.rows, [_record]);
  });

  test('コピー中に旧記録が更新されたとき、新しい旧記録を消さない', () async {
    source.rows.add(_record);
    when(() => destination.saveLearningRecord(any())).thenAnswer((_) async {
      destination.rows.add(_record);
      source.rows
        ..clear()
        ..add(_record.copyWith(lastUsedAt: 2));
    });

    await expectLater(run(), throwsStateError);

    expect(source.rows.single.lastUsedAt, 2);
    expect(destination.rows, [_record]);
    expect(source.values[LearningRecordSeparation.sourceMarkerKey], isNull);
  });

  test('旧ページ整理中の中断は、コピー済み記録を残して利用前に再試行する', () async {
    source.rows.add(_record);
    sourceScrubFails = true;

    await expectLater(run(), throwsStateError);
    expect(source.rows, isEmpty);
    expect(destination.rows, [_record]);
    expect(
      destination.values[LearningRecordSeparation.destinationMarkerKey],
      startsWith('v1:copying:'),
    );

    sourceScrubFails = false;
    await run();
    expect(destination.rows, [_record]);
    expect(
      destination.values[LearningRecordSeparation.destinationMarkerKey],
      'v1:ready:legacyUnknown',
    );
  });

  test('処理中断後にコピー先の一部が欠けたとき、空の成功にしない', () async {
    source.rows.add(_record);
    sourceScrubFails = true;
    await expectLater(run(), throwsStateError);
    destination.rows.clear();
    sourceScrubFails = false;

    await expectLater(run(), throwsStateError);
    expect(
      destination.values[LearningRecordSeparation.destinationMarkerKey],
      startsWith('v1:copying:'),
    );
  });

  test('旧行削除後にコピー先とマーカーが失われたとき、空の新規DBとして再開しない', () async {
    source.rows.add(_record);
    sourceScrubFails = true;
    await expectLater(run(), throwsStateError);
    destination.rows.clear();
    destination.values.clear();
    sourceScrubFails = false;

    await expectLater(run(), throwsStateError);
    expect(destination.values, isEmpty);
    expect(source.values['profile'], 'kept');
  });

  test('未知版や由来のない既存保存先は、元記録を消さず利用を封止する', () async {
    source.rows.add(_record);
    destination.values[LearningRecordSeparation.destinationMarkerKey] =
        'v2:ready:closedTest';

    await expectLater(run(), throwsStateError);
    expect(source.rows, [_record]);

    destination.values.clear();
    destination.rows.add(_record);
    await expectLater(run(), throwsStateError);
    expect(source.rows, [_record]);

    destination.rows.clear();
    source.values[LearningRecordSeparation.sourceMarkerKey] = 'v9:complete';
    await expectLater(run(), throwsStateError);
    expect(source.rows, [_record]);
  });

  test('分離済み端末に旧記録が戻ったとき、旧記録だけ消去する', () async {
    await run();
    destination.rows.add(_record.copyWith(lastUsedAt: 10));
    source.rows.add(_record);

    await run();

    expect(source.rows, isEmpty);
    expect(destination.rows.single.lastUsedAt, 10);
    expect(source.values['profile'], 'kept');
    expect(source.values['consent'], 'kept');
  });

  test('商用移行で由来不明の旧記録を消去する', () async {
    source.rows.add(_record);

    await run(origin: LearningRecordOrigin.commercial);

    expect(source.rows, isEmpty);
    expect(destination.rows, isEmpty);
    expect(source.values['profile'], 'kept');
    expect(source.values['consent'], 'kept');
  });

  test('復元された旧行の整理に失敗したとき、新保存先を保持して再試行する', () async {
    await run();
    destination.rows.add(_record.copyWith(lastUsedAt: 10));
    source.rows.add(_record);
    sourceScrubFails = true;

    await expectLater(run(), throwsStateError);
    expect(source.rows, isEmpty);
    expect(destination.rows.single.lastUsedAt, 10);
    sourceScrubFails = false;
    await run();
    expect(destination.rows.single.lastUsedAt, 10);
    expect(source.values['profile'], 'kept');
  });

  test('商用DBへテスト構成から追記せず、商用記録の由来を混在させない', () async {
    await run(origin: LearningRecordOrigin.commercial);
    destination.rows.add(_record);

    await expectLater(run(), throwsStateError);

    expect(destination.rows, [_record]);
    await run(origin: LearningRecordOrigin.commercial);
    expect(destination.rows, [_record]);
  });

  test('テスト由来の商用消去で整理が失敗したとき、完了とせず再試行する', () async {
    await run();
    destination.rows.add(_record);
    destinationScrubFails = true;

    await expectLater(
      run(origin: LearningRecordOrigin.commercial),
      throwsStateError,
    );
    expect(destination.rows, isEmpty);
    expect(
      destination.values[LearningRecordSeparation.destinationMarkerKey],
      startsWith('v1:copying:commercial:'),
    );

    destinationScrubFails = false;
    await run(origin: LearningRecordOrigin.commercial);
    destination.rows.add(_record.copyWith(lastUsedAt: 10));
    await run(origin: LearningRecordOrigin.commercial);

    expect(destination.rows.single.lastUsedAt, 10);
    expect(source.values['profile'], 'kept');
    expect(source.values['consent'], 'kept');
  });
}
