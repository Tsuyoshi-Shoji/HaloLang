import 'dart:async';

import 'package:bloc_test/bloc_test.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/features/initial_settings/presentation/bloc/initial_settings_cubit.dart';
import 'package:halolang/features/setting/application/save_profile_use_case.dart';
import 'package:mocktail/mocktail.dart';

class _SaveProfile extends Mock implements SaveProfileUseCase {}

void main() {
  const profile = (
    displayName: 'テスト',
    learningLanguage: LearningLanguage.en,
    conversationMode: ConversationMode.daily,
    occupation: null,
    birthDate: null,
  );
  late _SaveProfile save;
  setUp(() => save = _SaveProfile());

  blocTest<InitialSettingsCubit, InitialSettingsState>(
    '保存中の連打や編集が起きたとき、一回だけ保存して失敗時は入力を保つ',
    build: () {
      when(
        () => save(profile, confirmedPlan: null),
      ).thenAnswer((_) async => const Failure(FailureKind.storage));
      return InitialSettingsCubit(save);
    },
    act: (cubit) async {
      cubit.changeName('テスト');
      final submitted = cubit.submit(confirmedPlan: null);
      cubit.changeName('保存中に変更');
      await cubit.submit(confirmedPlan: null);
      await submitted;
    },
    expect: () => [
      const InitialSettingsState(name: 'テスト'),
      const InitialSettingsState(name: 'テスト', status: OperationStatus.loading),
      const InitialSettingsState(
        name: 'テスト',
        status: OperationStatus.failure,
        failure: FailureKind.storage,
      ),
    ],
    verify: (_) => verify(() => save(profile, confirmedPlan: null)).called(1),
  );

  blocTest<InitialSettingsCubit, InitialSettingsState>(
    '職業を選んだとき、プロフィールに職業を保存する',
    build: () {
      when(
        () => save((
          displayName: 'テスト',
          learningLanguage: LearningLanguage.en,
          conversationMode: ConversationMode.business,
          occupation: Occupation.sales,
          birthDate: null,
        ), confirmedPlan: Plan.standard),
      ).thenAnswer((_) async => const Success(null));
      return InitialSettingsCubit(save);
    },
    act: (cubit) => cubit
      ..changeName('テスト')
      ..changeMode(ConversationMode.business)
      ..changeOccupation(Occupation.sales)
      ..submit(confirmedPlan: Plan.standard),
    skip: 3,
    expect: () => [
      const InitialSettingsState(
        name: 'テスト',
        mode: ConversationMode.business,
        occupation: Occupation.sales,
        status: OperationStatus.loading,
      ),
      const InitialSettingsState(
        name: 'テスト',
        mode: ConversationMode.business,
        occupation: Occupation.sales,
        status: OperationStatus.success,
      ),
    ],
  );

  test('保存中に画面が破棄されたとき、閉じたCubitへ状態を通知しない', () async {
    final pending = Completer<Result<void>>();
    when(
      () => save(profile, confirmedPlan: null),
    ).thenAnswer((_) => pending.future);
    final cubit = InitialSettingsCubit(save)..changeName('テスト');
    final submitted = cubit.submit(confirmedPlan: null);
    await cubit.close();
    pending.complete(const Success(null));
    await expectLater(submitted, completes);
  });
}
