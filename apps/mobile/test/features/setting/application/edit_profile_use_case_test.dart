import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/features/setting/application/edit_profile_use_case.dart';
import 'package:halolang/features/setting/domain/profile_repository.dart';
import 'package:mocktail/mocktail.dart';

class _ProfileRepository extends Mock implements ProfileRepository {}

void main() {
  const original = (
    displayName: '名前',
    learningLanguage: LearningLanguage.zh,
    conversationMode: ConversationMode.business,
    occupation: null,
    birthDate: null,
  );
  setUpAll(() => registerFallbackValue(original));

  test('利用権が未確認でも保存済みの選択を変更しないとき、名前を保存できる', () async {
    final repository = _ProfileRepository();
    when(repository.load).thenAnswer((_) async => const Success(original));
    when(
      () => repository.saveWithPhoto(any(), any()),
    ).thenAnswer((_) async => const Success(null));
    final result = await EditProfileUseCase(repository)((
      displayName: ' 新しい名前 ',
      learningLanguage: original.learningLanguage,
      conversationMode: original.conversationMode,
      occupation: null,
      birthDate: null,
    ), confirmedPlan: null);
    expect(result, isA<Success<void>>());
    final saved =
        verify(
              () => repository.saveWithPhoto(captureAny(), any()),
            ).captured.single
            as Profile;
    expect(saved.displayName, '新しい名前');
    expect(saved.learningLanguage, LearningLanguage.zh);
    expect(saved.conversationMode, ConversationMode.business);
  });

  for (final plan in [null, ...Plan.values]) {
    for (final language in LearningLanguage.values) {
      for (final mode in ConversationMode.values) {
        test('$planで未保存の${language.name}/${mode.name}を選ぶとき、利用権を確認する', () async {
          final repository = _ProfileRepository();
          when(repository.load).thenAnswer(
            (_) async => const Success((
              displayName: '名前',
              learningLanguage: LearningLanguage.en,
              conversationMode: ConversationMode.daily,
              occupation: null,
              birthDate: null,
            )),
          );
          when(
            () => repository.saveWithPhoto(any(), any()),
          ).thenAnswer((_) async => const Success(null));
          final result = await EditProfileUseCase(repository)((
            displayName: '名前',
            learningLanguage: language,
            conversationMode: mode,
            occupation: null,
            birthDate: null,
          ), confirmedPlan: plan);
          if (canSelectPreferences(plan, language, mode)) {
            expect(result, isA<Success<void>>());
          } else {
            expect(result, isA<Failure<void>>());
            verifyNever(() => repository.saveWithPhoto(any(), any()));
          }
        });
      }
    }
  }

  test('読み込み失敗のとき、保存しない', () async {
    final repository = _ProfileRepository();
    when(
      repository.load,
    ).thenAnswer((_) async => const Failure(FailureKind.storage));
    final result = await EditProfileUseCase(repository)(
      original,
      confirmedPlan: Plan.premium,
    );
    expect((result as Failure<void>).kind, FailureKind.storage);
    verifyNever(() => repository.saveWithPhoto(any(), any()));
  });

  test('端末の日付が戻ったとき、保存済みの生年月日を保って名前を変更できる', () async {
    final repository = _ProfileRepository();
    final futureDate = DateTime.now().add(const Duration(days: 2));
    final date = DateTime(futureDate.year, futureDate.month, futureDate.day);
    final stored = (
      displayName: '名前',
      learningLanguage: LearningLanguage.en,
      conversationMode: ConversationMode.daily,
      occupation: Occupation.student,
      birthDate: date,
    );
    when(repository.load).thenAnswer((_) async => Success(stored));
    when(
      () => repository.saveWithPhoto(any(), any()),
    ).thenAnswer((_) async => const Success(null));
    final result = await EditProfileUseCase(repository)((
      displayName: '変更',
      learningLanguage: stored.learningLanguage,
      conversationMode: stored.conversationMode,
      occupation: stored.occupation,
      birthDate: stored.birthDate,
    ), confirmedPlan: null);
    expect(result, isA<Success<void>>());
  });

  test('未来の生年月日を新たに選択したとき、保存しない', () async {
    final repository = _ProfileRepository();
    when(repository.load).thenAnswer((_) async => const Success(original));
    final futureDate = DateTime.now().add(const Duration(days: 2));
    final result = await EditProfileUseCase(repository)((
      displayName: original.displayName,
      learningLanguage: original.learningLanguage,
      conversationMode: original.conversationMode,
      occupation: null,
      birthDate: DateTime(futureDate.year, futureDate.month, futureDate.day),
    ), confirmedPlan: null);
    expect(result, isA<Failure<void>>());
    verifyNever(() => repository.saveWithPhoto(any(), any()));
  });
}
