import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/features/setting/application/save_profile_use_case.dart';
import 'package:halolang/features/setting/domain/profile_repository.dart';
import 'package:mocktail/mocktail.dart';

class _ProfileRepository extends Mock implements ProfileRepository {}

void main() {
  const profile = (
    displayName: '名前',
    learningLanguage: LearningLanguage.en,
    conversationMode: ConversationMode.daily,
    occupation: null,
    birthDate: null,
  );
  setUpAll(() => registerFallbackValue(profile));

  for (final name in [
    '',
    '   ',
    'あ' * 33,
    '😀' * 33,
    '名前\n',
    '名\t前',
    '名\u0085前',
  ]) {
    test('表示名が不正なとき、保存しない (${name.runes.length}文字)', () async {
      final repository = _ProfileRepository();
      final save = SaveProfileUseCase(repository);
      final result = await save((
        displayName: name,
        learningLanguage: profile.learningLanguage,
        conversationMode: profile.conversationMode,
        occupation: null,
        birthDate: null,
      ), confirmedPlan: null);
      expect((result as Failure<void>).kind, FailureKind.invalidInput);
      verifyNever(() => repository.save(any()));
    });
  }

  for (final name in ['  名前  ', '😀' * 32, 'a' * 32]) {
    test('有効なUnicode表示名のとき、前後の空白を除いて保存する', () async {
      final repository = _ProfileRepository();
      when(
        () => repository.save(any()),
      ).thenAnswer((_) async => const Success<void>(null));
      expect(
        await SaveProfileUseCase(repository)((
          displayName: name,
          learningLanguage: profile.learningLanguage,
          conversationMode: profile.conversationMode,
          occupation: null,
          birthDate: null,
        ), confirmedPlan: null),
        isA<Success<void>>(),
      );
      final saved =
          verify(() => repository.save(captureAny())).captured.single
              as Profile;
      expect(saved.displayName, name.trim());
    });
  }

  for (final plan in [null, ...Plan.values]) {
    for (final language in LearningLanguage.values) {
      for (final mode in ConversationMode.values) {
        test(
          '利用権($plan)で${language.name}/${mode.name}を保存するとき、確認範囲だけ許可する',
          () async {
            final repository = _ProfileRepository();
            when(
              () => repository.save(any()),
            ).thenAnswer((_) async => const Success<void>(null));
            final result = await SaveProfileUseCase(repository)((
              displayName: 'テスト',
              learningLanguage: language,
              conversationMode: mode,
              occupation: null,
              birthDate: null,
            ), confirmedPlan: plan);
            final allowed = switch (plan) {
              Plan.premium => true,
              Plan.standard => true,
              Plan.free || null =>
                mode == ConversationMode.daily &&
                    [
                      LearningLanguage.ja,
                      LearningLanguage.en,
                    ].contains(language),
            };
            if (allowed) {
              expect(result, isA<Success<void>>());
              verify(() => repository.save(any())).called(1);
            } else {
              expect(result, isA<Failure<void>>());
              verifyNever(() => repository.save(any()));
            }
          },
        );
      }
    }
  }
}
