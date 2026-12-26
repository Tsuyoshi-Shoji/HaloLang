import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/core/storage/settings_store.dart';
import 'package:halolang/features/setting/domain/profile_repository.dart';
import 'package:halolang/features/splash/application/resolve_startup_step_use_case.dart';
import 'package:halolang/features/splash/domain/startup_repository.dart';
import 'package:halolang/features/terms/domain/legal_documents.dart';
import 'package:mocktail/mocktail.dart';

class _StartupRepository extends Mock implements StartupRepository {}

class _ProfileRepository extends Mock implements ProfileRepository {}

class _SettingsStore extends Mock implements SettingsStore {}

void main() {
  late _StartupRepository startup;
  late _ProfileRepository profiles;
  late _SettingsStore settings;
  late ResolveStartupStepUseCase resolve;
  const profile = (
    displayName: 'テスト',
    learningLanguage: LearningLanguage.en,
    conversationMode: ConversationMode.daily,
    occupation: null,
  );

  setUp(() {
    startup = _StartupRepository();
    profiles = _ProfileRepository();
    settings = _SettingsStore();
    when(
      () => settings.read(ExternalAiConsent.storageKey),
    ).thenAnswer((_) async => const Success(ExternalAiConsent.noticeVersion));
    resolve = ResolveStartupStepUseCase(
      startup,
      profiles,
      ExternalAiConsent(settings),
    );
  });

  for (final tutorialCompleted in [false, true]) {
    for (final version in [null, 'old-version', currentLegalVersion]) {
      for (final profileCompleted in [false, true]) {
        test(
          '完了状態が($tutorialCompleted, $version, $profileCompleted)のとき、最初の未完了へ進む',
          () async {
            when(
              startup.loadTutorialCompleted,
            ).thenAnswer((_) async => Success(tutorialCompleted));
            when(
              startup.loadAcceptedLegalVersion,
            ).thenAnswer((_) async => Success(version));
            when(profiles.load).thenAnswer(
              (_) async => Success(profileCompleted ? profile : null),
            );
            final expected = !tutorialCompleted
                ? StartupStep.tutorial
                : version != currentLegalVersion
                ? StartupStep.terms
                : !profileCompleted
                ? StartupStep.initialSettings
                : StartupStep.home;
            expect((await resolve() as Success<StartupStep>).value, expected);
            verify(startup.loadTutorialCompleted).called(1);
            if (!tutorialCompleted) {
              verifyNever(startup.loadAcceptedLegalVersion);
              verifyNever(profiles.load);
            } else {
              verify(startup.loadAcceptedLegalVersion).called(1);
              if (version != currentLegalVersion) {
                verifyNever(profiles.load);
              } else {
                verify(profiles.load).called(1);
              }
            }
          },
        );
      }
    }
  }

  test('チュートリアル読み込み失敗のとき、後続を読まず失敗を返す', () async {
    when(
      startup.loadTutorialCompleted,
    ).thenAnswer((_) async => const Failure<bool>(FailureKind.storage));
    expect((await resolve() as Failure<StartupStep>).kind, FailureKind.storage);
    verifyNever(startup.loadAcceptedLegalVersion);
    verifyNever(profiles.load);
  });

  for (final version in ['development-3', 'development-5', 'development-6']) {
    test('$version に同意済みでも、新しい文書に同意するまで先へ進めない', () async {
      when(
        startup.loadTutorialCompleted,
      ).thenAnswer((_) async => const Success(true));
      when(
        startup.loadAcceptedLegalVersion,
      ).thenAnswer((_) async => Success(version));
      expect(
        (await resolve() as Success<StartupStep>).value,
        StartupStep.terms,
      );
      verifyNever(profiles.load);
    });
  }

  test('同意読み込み失敗のとき、プロフィールを読まず失敗を返す', () async {
    when(
      startup.loadTutorialCompleted,
    ).thenAnswer((_) async => const Success(true));
    when(
      startup.loadAcceptedLegalVersion,
    ).thenAnswer((_) async => const Failure<String?>(FailureKind.storage));
    expect((await resolve() as Failure<StartupStep>).kind, FailureKind.storage);
    verifyNever(profiles.load);
  });

  test('完了済みプロフィールが破損したとき、初期設定やホームへ進まない', () async {
    when(
      startup.loadTutorialCompleted,
    ).thenAnswer((_) async => const Success(true));
    when(
      startup.loadAcceptedLegalVersion,
    ).thenAnswer((_) async => const Success(currentLegalVersion));
    when(
      profiles.load,
    ).thenAnswer((_) async => const Failure<Profile?>(FailureKind.corruptData));
    expect(
      (await resolve() as Failure<StartupStep>).kind,
      FailureKind.corruptData,
    );
  });

  group('外部 AI 処理の一括同意', () {
    setUp(() {
      when(
        startup.loadTutorialCompleted,
      ).thenAnswer((_) async => const Success(true));
      when(
        startup.loadAcceptedLegalVersion,
      ).thenAnswer((_) async => const Success(currentLegalVersion));
      when(profiles.load).thenAnswer((_) async => const Success(null));
    });

    for (final (label, stored) in [
      ('未回答', null),
      ('旧版への同意のみ', '0'),
      ('旧版の拒否のみ', 'declined:0'),
    ]) {
      test('$labelのとき、規約の後に同意画面へ進みプロフィールを読まない', () async {
        when(
          () => settings.read(ExternalAiConsent.storageKey),
        ).thenAnswer((_) async => Success(stored));
        expect(
          (await resolve() as Success<StartupStep>).value,
          StartupStep.externalAiConsent,
        );
        verifyNever(profiles.load);
      });
    }

    test('現行版を拒否済みのとき、同意画面を出さず先へ進む', () async {
      when(
        () => settings.read(ExternalAiConsent.storageKey),
      ).thenAnswer((_) async => const Success('declined:1'));
      expect(
        (await resolve() as Success<StartupStep>).value,
        StartupStep.initialSettings,
      );
    });

    test('同意状態の読み込み失敗のとき、失敗を返す', () async {
      when(
        () => settings.read(ExternalAiConsent.storageKey),
      ).thenAnswer((_) async => const Failure<String?>(FailureKind.storage));
      expect(
        (await resolve() as Failure<StartupStep>).kind,
        FailureKind.storage,
      );
      verifyNever(profiles.load);
    });

    test('規約が未同意のとき、同意状態を読まない', () async {
      when(
        startup.loadAcceptedLegalVersion,
      ).thenAnswer((_) async => const Success(null));
      expect(
        (await resolve() as Success<StartupStep>).value,
        StartupStep.terms,
      );
      verifyNever(() => settings.read(ExternalAiConsent.storageKey));
    });
  });
}
