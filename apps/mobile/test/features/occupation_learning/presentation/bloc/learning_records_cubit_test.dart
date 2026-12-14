import 'dart:async';

import 'package:bloc_test/bloc_test.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/features/occupation_learning/domain/occupation_learning.dart';
import 'package:halolang/features/occupation_learning/presentation/bloc/learning_records_cubit.dart';
import 'package:mocktail/mocktail.dart';

class _Repository extends Mock implements OccupationLearningRepository {}

LearningRecord _record(Occupation occupation, int day) => LearningRecord(
  learningLanguage: LearningLanguage.en,
  occupation: occupation,
  practicedSceneIds: const {},
  usedVocabularyIds: const {},
  presentedVocabularyIds: const {},
  hintCounts: const {},
  lastUsedAt: DateTime.utc(2026, 1, day),
);

void main() {
  late _Repository repository;
  final older = _record(Occupation.sales, 1);
  final newer = _record(Occupation.nurseCaregiver, 2);
  final salesCatalog = OccupationSceneCatalog(
    occupation: Occupation.sales,
    scenes: const [],
  );

  setUpAll(() {
    registerFallbackValue(LearningLanguage.en);
    registerFallbackValue(Occupation.sales);
  });

  setUp(() {
    repository = _Repository();
    when(
      () => repository.fetchRecords(),
    ).thenAnswer((_) async => [older, newer]);
    when(
      () => repository.fetchScenes(Occupation.sales),
    ).thenAnswer((_) async => salesCatalog);
    when(
      () => repository.fetchScenes(Occupation.nurseCaregiver),
    ).thenThrow(OccupationLearningFailure.unavailable);
  });

  test('読み込んだとき、新しい順に並べ、場面カタログの失敗は職業ごとに再試行できる', () async {
    final cubit = LearningRecordsCubit(repository);
    addTearDown(cubit.close);

    await cubit.load();

    expect(cubit.state.status, OperationStatus.success);
    expect(cubit.state.records, [newer, older]);
    expect(cubit.state.catalogs, {Occupation.sales: salesCatalog});
    expect(cubit.state.failedCatalogs, {Occupation.nurseCaregiver});

    final nurseCatalog = OccupationSceneCatalog(
      occupation: Occupation.nurseCaregiver,
      scenes: const [],
    );
    when(
      () => repository.fetchScenes(Occupation.nurseCaregiver),
    ).thenAnswer((_) async => nurseCatalog);
    await cubit.retryCatalog(Occupation.nurseCaregiver);

    expect(cubit.state.failedCatalogs, isEmpty);
    expect(cubit.state.catalogs[Occupation.nurseCaregiver], nurseCatalog);
  });

  blocTest<LearningRecordsCubit, LearningRecordsState>(
    '記録の取得に失敗したとき、失敗状態にする',
    setUp: () => when(
      () => repository.fetchRecords(),
    ).thenThrow(OccupationLearningFailure.unavailable),
    build: () => LearningRecordsCubit(repository),
    act: (cubit) => cubit.load(),
    expect: () => const [
      LearningRecordsState(status: OperationStatus.loading),
      LearningRecordsState(status: OperationStatus.failure),
    ],
  );

  final deleteCases = {
    null: LearningRecordsDeleteResult.deleted,
    OccupationLearningFailure.notFound: LearningRecordsDeleteResult.deleted,
    OccupationLearningFailure.rateLimited:
        LearningRecordsDeleteResult.rateLimited,
    OccupationLearningFailure.unavailable: LearningRecordsDeleteResult.failed,
  };
  for (final MapEntry(key: failure, value: expected) in deleteCases.entries) {
    test(
      '1件削除の結果が ${failure?.name ?? '成功'} のとき、${expected.name} を返す',
      () async {
        final request = when(() => repository.deleteRecord(any(), any()));
        if (failure == null) {
          request.thenAnswer((_) async {});
        } else {
          request.thenThrow(failure);
        }
        final cubit = LearningRecordsCubit(repository);
        addTearDown(cubit.close);
        await cubit.load();

        final result = await cubit.deleteRecord(older);

        expect(result, expected);
        expect(cubit.state.isDeleting, isFalse);
        expect(
          cubit.state.records,
          expected == LearningRecordsDeleteResult.deleted
              ? [newer]
              : [newer, older],
        );
        verify(
          () => repository.deleteRecord(LearningLanguage.en, Occupation.sales),
        ).called(1);
      },
    );
  }

  test('全削除中は他の削除を受け付けず、成功後に記録を空にする', () async {
    final pending = Completer<void>();
    when(() => repository.deleteAllRecords()).thenAnswer((_) => pending.future);
    final cubit = LearningRecordsCubit(repository);
    addTearDown(cubit.close);
    await cubit.load();

    final deletingAll = cubit.deleteAll();
    expect(cubit.state.isDeletingAll, isTrue);
    expect(
      await cubit.deleteRecord(older),
      LearningRecordsDeleteResult.ignored,
    );
    expect(await cubit.deleteAll(), LearningRecordsDeleteResult.ignored);
    pending.complete();

    expect(await deletingAll, LearningRecordsDeleteResult.deleted);
    expect(cubit.state.records, isEmpty);
    expect(cubit.state.isDeletingAll, isFalse);
    verifyNever(() => repository.deleteRecord(any(), any()));
    verify(() => repository.deleteAllRecords()).called(1);
  });

  test('全削除が利用回数の上限に達したとき、記録を残して rateLimited を返す', () async {
    when(
      () => repository.deleteAllRecords(),
    ).thenThrow(OccupationLearningFailure.rateLimited);
    final cubit = LearningRecordsCubit(repository);
    addTearDown(cubit.close);
    await cubit.load();

    expect(await cubit.deleteAll(), LearningRecordsDeleteResult.rateLimited);
    expect(cubit.state.records, [newer, older]);
  });
}
