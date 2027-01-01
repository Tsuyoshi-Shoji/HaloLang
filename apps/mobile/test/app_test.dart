import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/app/app.dart';
import 'package:halolang/app/di/dependencies.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:halolang/features/chat/application/chat_cubit.dart';
import 'package:halolang/features/chat/application/delete_chat_history_use_case.dart';
import 'package:halolang/features/chat/data/dio_ai_chat_client.dart';
import 'package:halolang/features/chat/domain/chat_session_repository.dart';
import 'package:halolang/features/chat_list/application/chat_list_cubit.dart';
import 'package:halolang/features/error/presentation/pages/feature_unavailable_screen.dart';
import 'package:halolang/features/error/presentation/pages/startup_error_screen.dart';
import 'package:halolang/features/home/presentation/pages/home_screen.dart';
import 'package:halolang/features/initial_settings/presentation/pages/initial_settings_screen.dart';
import 'package:halolang/features/setting/data/local_profile_repository.dart';
import 'package:halolang/features/setting/data/local_call_preferences_repository.dart';
import 'package:halolang/features/setting/domain/profile_repository.dart';
import 'package:halolang/features/setting/domain/profile_photo_picker.dart';
import 'package:halolang/features/setting/domain/privacy_request_gateway.dart';
import 'package:halolang/features/setting/presentation/bloc/call_preferences_cubit.dart';
import 'package:halolang/features/setting/presentation/bloc/profile_cubit.dart';
import 'package:halolang/features/setting/presentation/pages/profile_screen.dart';
import 'package:halolang/features/setting/presentation/pages/privacy_request_screen.dart';
import 'package:halolang/features/setting/presentation/pages/setting_screen.dart';
import 'package:halolang/features/setting/presentation/pages/subscription_screen.dart';
import 'package:halolang/features/splash/data/local_startup_repository.dart';
import 'package:halolang/features/splash/presentation/pages/splash_screen.dart';
import 'package:halolang/features/terms/domain/legal_documents.dart';
import 'package:halolang/features/setting/presentation/bloc/entitlement_cubit.dart';
import 'package:halolang/features/terms/presentation/pages/external_ai_consent_screen.dart';
import 'package:halolang/features/terms/presentation/pages/terms_screen.dart';
import 'package:halolang/features/tutorial/presentation/pages/tutorial_screen.dart';
import 'package:halolang/features/tutorial/presentation/pages/tutorial_read_only_screen.dart';
import 'package:halolang/l10n/app_localizations.dart';
import 'package:image/image.dart' as image;
import 'package:mocktail/mocktail.dart';

import 'support/startup_test_support.dart';

class _PhotoPicker implements ProfilePhotoPicker {
  const _PhotoPicker([this.photo]);
  final String? photo;

  @override
  Future<Result<String?>> pick(ProfilePhotoSource source) async =>
      Success(photo);

  @override
  Future<Result<String?>> takeRecovered() async => const Success(null);
}

class _RealtimeCallClient extends Mock implements RealtimeCallClient {}

class _PrivacyRequestGateway extends Mock implements PrivacyRequestGateway {}

Future<void> _open(
  WidgetTester tester,
  TestSecureStorage storage, {
  TestLegalBundle? documents,
  ProfilePhotoPicker photoPicker = const _PhotoPicker(),
  RealtimeCallClient? realtimeCallClient,
  PrivacyRequestGateway? privacyRequests,
  bool confirmExistingConsent = true,
}) async {
  final needsReconfirmation =
      storage.values[LocalStartupRepository.tutorialKey] == 'true' &&
      storage.values[LocalStartupRepository.consentKey] ==
          currentLegalVersion &&
      storage.values[ExternalAiConsent.storageKey] ==
          ExternalAiConsent.noticeVersion &&
      !storage.failReads;
  final dependencies = createDependencies(
    storage: storage,
    assets: documents ?? TestLegalBundle(),
    profilePhotoPicker: photoPicker,
    realtimeCallClient: realtimeCallClient,
  );
  if (privacyRequests != null) {
    dependencies.registerSingleton<PrivacyRequestGateway>(privacyRequests);
  }
  addTearDown(dependencies.reset);
  await tester.pumpWidget(App(key: UniqueKey(), dependencies: dependencies));
  await tester.pump(const Duration(seconds: 3));
  await tester.pumpAndSettle();
  if (needsReconfirmation && confirmExistingConsent) {
    expect(find.byType(ExternalAiConsentScreen), findsOneWidget);
    await _acceptExternalAi(tester);
  }
}

Future<void> _finishTutorial(WidgetTester tester) async {
  for (var page = 0; page < 3; page++) {
    await tester.fling(find.byType(PageView), const Offset(-120, 0), 1000);
    await tester.pumpAndSettle();
  }
}

Future<void> _scrollUntilVisible(
  WidgetTester tester,
  Finder target,
  Finder scrollable, {
  double delta = 160,
}) async {
  for (var i = 0; i < 50 && target.evaluate().isEmpty; i++) {
    await tester.timedDrag(
      scrollable,
      Offset(0, -delta),
      const Duration(milliseconds: 350),
    );
    await tester.pumpAndSettle();
  }
  expect(target, findsOneWidget);
  await tester.ensureVisible(target);
  await tester.pumpAndSettle();
}

Future<void> _submitSettings(WidgetTester tester) async {
  final l10n = AppLocalizations.of(
    tester.element(find.byType(InitialSettingsScreen)),
  );
  final button = find.text(l10n.mockCompleteSetup);
  await _scrollUntilVisible(
    tester,
    button,
    find
        .descendant(
          of: find.byType(ListView),
          matching: find.byType(Scrollable),
        )
        .first,
  );
  await tester.pumpAndSettle();
  await tester.tap(button);
  await tester.pumpAndSettle();
}

Future<void> _agreeToTerms(WidgetTester tester) async {
  final l10n = AppLocalizations.of(tester.element(find.byType(TermsScreen)));
  final agreeButton = find.text(l10n.mockAgree);
  await tester.ensureVisible(agreeButton);
  await tester.pumpAndSettle();
  await tester.tap(agreeButton);
  await tester.pumpAndSettle();
}

/// 規約同意の次に表示される外部 AI 処理の一括同意画面で同意する。
Future<void> _acceptExternalAi(WidgetTester tester) async {
  final l10n = AppLocalizations.of(
    tester.element(find.byType(ExternalAiConsentScreen)),
  );
  final accept = find.text(l10n.externalAiConsentAccept);
  await tester.ensureVisible(accept);
  await tester.pumpAndSettle();
  await tester.tap(accept);
  await tester.pumpAndSettle();
}

void main() {
  setUp(() {
    final binding = TestWidgetsFlutterBinding.ensureInitialized();
    binding.platformDispatcher.localesTestValue = [const Locale('ja')];
    binding.platformDispatcher.views.first.physicalSize = const Size(390, 844);
    binding.platformDispatcher.views.first.devicePixelRatio = 1;
  });

  tearDown(() {
    final binding = TestWidgetsFlutterBinding.instance;
    binding.platformDispatcher.clearLocalesTestValue();
    binding.platformDispatcher.clearTextScaleFactorTestValue();
    binding.platformDispatcher.views.first.resetPhysicalSize();
    binding.platformDispatcher.views.first.resetDevicePixelRatio();
  });

  testWidgets('年齢確認なしでチュートリアルへ進む', (tester) async {
    final storage = TestSecureStorage();
    final dependencies = createDependencies(storage: storage);
    addTearDown(dependencies.reset);
    await tester.pumpWidget(App(dependencies: dependencies));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 2999));
    expect(find.byType(SplashScreen), findsOneWidget);
    expect(find.byType(TutorialScreen), findsNothing);
    await tester.pump(const Duration(milliseconds: 1));
    await tester.pumpAndSettle();
    expect(find.byType(TutorialScreen), findsOneWidget);
  });

  testWidgets('旧プロフィールの生年月日を復元時に消去し、以後の更新でも保存しない', (tester) async {
    final storage = TestSecureStorage()
      ..values[LocalStartupRepository.tutorialKey] = 'true'
      ..values[LocalStartupRepository.consentKey] = currentLegalVersion
      ..values[ExternalAiConsent.storageKey] = ExternalAiConsent.noticeVersion
      ..values[LocalProfileRepository.profileKey] =
          '{"schemaVersion":1,"setupCompleted":true,"displayName":"名前","learningLanguage":"en","conversationMode":"daily","birthDate":"2000-02-29"}';
    await _open(tester, storage);
    expect(
      storage.values[LocalProfileRepository.profileKey],
      isNot(contains('"birthDate"')),
    );
    await tester.tap(find.text('設定'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('setting-profile-card')));
    await tester.pumpAndSettle();
    final occupation = find.byType(DropdownButtonFormField<Occupation?>);
    await tester.ensureVisible(occupation);
    await tester.tap(occupation);
    await tester.pumpAndSettle();
    await _scrollUntilVisible(
      tester,
      find.text('官公庁・公務員（外交官・海外勤務含む）'),
      find.byType(Scrollable).last,
    );
    await tester.tap(find.text('官公庁・公務員（外交官・海外勤務含む）').last);
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('profile-birth-date')), findsNothing);
    final save = find.text('保存する');
    await _scrollUntilVisible(
      tester,
      save,
      find
          .descendant(
            of: find.byType(ProfileScreen),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.pumpAndSettle();
    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(
      storage.values[LocalProfileRepository.profileKey],
      contains('"occupation":"government_public_service"'),
    );
    expect(
      storage.values[LocalProfileRepository.profileKey],
      isNot(contains('"birthDate"')),
    );

    await _open(tester, storage);
    await tester.tap(find.text('設定'));
    await tester.pumpAndSettle();
    expect(find.text('官公庁・公務員（外交官・海外勤務含む）'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('setting-profile-card')));
    await tester.pumpAndSettle();
    await tester.ensureVisible(occupation);
    await tester.tap(occupation);
    await tester.pumpAndSettle();
    await _scrollUntilVisible(
      tester,
      find.text('選択しない'),
      find.byType(Scrollable).last,
      delta: -160,
    );
    await tester.tap(find.text('選択しない').last);
    await tester.pumpAndSettle();
    await _scrollUntilVisible(
      tester,
      save,
      find
          .descendant(
            of: find.byType(ProfileScreen),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.pumpAndSettle();
    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(
      storage.values[LocalProfileRepository.profileKey],
      isNot(contains('"occupation"')),
    );
    expect(
      storage.values[LocalProfileRepository.profileKey],
      isNot(contains('"birthDate"')),
    );
  });

  testWidgets('課金未設定でもプラン画面を開き、利用不可を表示する', (tester) async {
    final storage = TestSecureStorage()
      ..values[LocalStartupRepository.tutorialKey] = 'true'
      ..values[LocalStartupRepository.consentKey] = currentLegalVersion
      ..values[ExternalAiConsent.storageKey] = ExternalAiConsent.noticeVersion
      ..values[LocalProfileRepository.profileKey] =
          '{"schemaVersion":1,"setupCompleted":true,"displayName":"名前","learningLanguage":"en","conversationMode":"daily"}';
    await _open(tester, storage);
    final writesBeforeNavigation = storage.writeCount;
    await tester.tap(find.text('設定'));
    await tester.pumpAndSettle();
    expect(find.text('サブスクリプション'), findsOneWidget);
    GoRouter.of(
      tester.element(find.byType(SettingScreen)),
    ).go('/setting/subscription');
    await tester.pumpAndSettle();
    expect(find.byType(SubscriptionScreen), findsOneWidget);
    expect(find.text('現在サービスを利用できません。時間をおいて再試行してください。'), findsWidgets);
    expect(storage.writeCount, writesBeforeNavigation);
  });

  testWidgets('通話設定を変更したとき、確認後に保存され再起動後も保持される', (tester) async {
    final calling = _RealtimeCallClient();
    final storage = TestSecureStorage()
      ..values[LocalStartupRepository.tutorialKey] = 'true'
      ..values[LocalStartupRepository.consentKey] = currentLegalVersion
      ..values[ExternalAiConsent.storageKey] = ExternalAiConsent.noticeVersion
      ..values[LocalProfileRepository.profileKey] =
          '{"schemaVersion":1,"setupCompleted":true,"displayName":"名前","learningLanguage":"en","conversationMode":"daily"}';
    await _open(tester, storage, realtimeCallClient: calling);
    await tester.tap(find.text('設定'));
    await tester.pumpAndSettle();
    final subtitles = find.widgetWithText(SwitchListTile, '字幕');
    final feedback = find.widgetWithText(SwitchListTile, '通話終了後に振り返る');
    final list = find
        .descendant(
          of: find.byType(SettingScreen),
          matching: find.byType(Scrollable),
        )
        .first;
    await tester.scrollUntilVisible(subtitles, 180, scrollable: list);
    await tester.pumpAndSettle();
    await tester.tap(subtitles);
    await tester.pumpAndSettle();
    await tester.ensureVisible(feedback);
    await tester.tap(feedback);
    await tester.pumpAndSettle();
    expect(find.textContaining('通話終了後にOpenAIへ送って'), findsOneWidget);
    await tester.tap(find.text('閉じる'));
    await tester.pumpAndSettle();
    expect(tester.widget<SwitchListTile>(feedback).value, isFalse);
    await tester.tap(feedback);
    await tester.pumpAndSettle();
    await tester.tap(find.text('設定をオンにする'));
    await tester.pumpAndSettle();
    expect(
      storage.values[LocalCallPreferencesRepository.key],
      contains('"feedback":true'),
    );

    await _open(tester, storage, realtimeCallClient: calling);
    await tester.tap(find.text('設定'));
    await tester.pumpAndSettle();
    final reopenedList = find
        .descendant(
          of: find.byType(SettingScreen),
          matching: find.byType(Scrollable),
        )
        .first;
    await tester.scrollUntilVisible(subtitles, 180, scrollable: reopenedList);
    await tester.pumpAndSettle();
    expect(tester.widget<SwitchListTile>(subtitles).value, isFalse);
    expect(tester.widget<SwitchListTile>(feedback).value, isTrue);
    storage.failWrites = true;
    final translation = find.widgetWithText(SwitchListTile, '翻訳');
    await tester.tap(translation);
    await tester.pumpAndSettle();
    expect(tester.widget<SwitchListTile>(translation).value, isTrue);
    expect(find.textContaining('保存できませんでした'), findsOneWidget);
  });

  testWidgets('設定でプロフィールを変更したとき、保存後に設定画面へ反映される', (tester) async {
    final storage = TestSecureStorage()
      ..values[LocalStartupRepository.tutorialKey] = 'true'
      ..values[LocalStartupRepository.consentKey] = currentLegalVersion
      ..values[ExternalAiConsent.storageKey] = ExternalAiConsent.noticeVersion
      ..values[LocalProfileRepository.profileKey] =
          '{"schemaVersion":1,"setupCompleted":true,"displayName":"元の名前","learningLanguage":"en","conversationMode":"daily"}';
    await _open(tester, storage);
    await tester.tap(find.text('設定'));
    await tester.pumpAndSettle();
    expect(find.byType(SettingScreen), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('setting-profile-card')));
    await tester.pumpAndSettle();
    expect(find.byType(ProfileScreen), findsOneWidget);
    await tester.enterText(find.byType(TextFormField), '新しい名前');
    FocusManager.instance.primaryFocus?.unfocus();
    await tester.pumpAndSettle();
    final save = find.text('保存する');
    await tester.scrollUntilVisible(
      save,
      200,
      scrollable: find
          .descendant(
            of: find.descendant(
              of: find.byType(ProfileScreen),
              matching: find.byType(ListView),
            ),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.pumpAndSettle();
    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(find.byType(SettingScreen), findsOneWidget);
    expect(
      storage.values[LocalProfileRepository.profileKey],
      contains('新しい名前'),
    );
    expect(find.text('新しい名前'), findsWidgets);
  });

  testWidgets('設定のアイコンを押すと、詳細画面から写真を変更できる', (tester) async {
    final photo = base64Encode(
      image.encodeJpg(image.Image(width: 4, height: 4)),
    );
    final storage = TestSecureStorage()
      ..values[LocalStartupRepository.tutorialKey] = 'true'
      ..values[LocalStartupRepository.consentKey] = currentLegalVersion
      ..values[ExternalAiConsent.storageKey] = ExternalAiConsent.noticeVersion
      ..values[LocalProfileRepository.profileKey] =
          '{"schemaVersion":1,"setupCompleted":true,"displayName":"名前","learningLanguage":"en","conversationMode":"daily"}';
    await _open(tester, storage, photoPicker: _PhotoPicker(photo));
    await tester.tap(find.text('設定'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('プロフィール画像を変更'));
    await tester.pumpAndSettle();
    expect(find.byType(ProfileScreen), findsOneWidget);
    await tester.tap(find.byTooltip('プロフィール画像を変更'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('写真を選ぶ'));
    await tester.pumpAndSettle();
    expect(find.byType(ProfileScreen), findsOneWidget);
    expect(
      storage.values[LocalProfileRepository.profileKey],
      isNot(contains(photo)),
    );
  });

  testWidgets('写真を選択したとき、保存後に再起動しても表示され削除できる', (tester) async {
    final photo = base64Encode(
      image.encodeJpg(image.Image(width: 4, height: 4)),
    );
    final storage = TestSecureStorage()
      ..values[LocalStartupRepository.tutorialKey] = 'true'
      ..values[LocalStartupRepository.consentKey] = currentLegalVersion
      ..values[ExternalAiConsent.storageKey] = ExternalAiConsent.noticeVersion
      ..values[LocalProfileRepository.profileKey] =
          '{"schemaVersion":1,"setupCompleted":true,"displayName":"名前","learningLanguage":"en","conversationMode":"daily"}';
    await _open(tester, storage, photoPicker: _PhotoPicker(photo));
    await tester.tap(find.text('設定'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('setting-profile-card')));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('プロフィール画像を変更'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('写真を選ぶ'));
    await tester.pumpAndSettle();
    expect(
      storage.values[LocalProfileRepository.profileKey],
      isNot(contains(photo)),
    );
    final save = find.text('保存する');
    await tester.scrollUntilVisible(
      save,
      200,
      scrollable: find
          .descendant(
            of: find.byType(ProfileScreen),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.pumpAndSettle();
    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(storage.values[LocalProfileRepository.profileKey], contains(photo));
    await _open(tester, storage, photoPicker: _PhotoPicker(photo));
    await tester.tap(find.text('設定'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('setting-profile-card')));
    await tester.pumpAndSettle();
    final remove = find.text('画像を削除');
    await tester.scrollUntilVisible(
      remove,
      200,
      scrollable: find
          .descendant(
            of: find.byType(ProfileScreen),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.pumpAndSettle();
    await tester.tap(remove);
    await tester.pumpAndSettle();
    await tester.ensureVisible(save);
    await tester.pumpAndSettle();
    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(
      storage.values[LocalProfileRepository.profileKey],
      isNot(contains(photo)),
    );
  });

  testWidgets('保存に失敗したとき、編集内容を保持して再試行できる', (tester) async {
    final storage = TestSecureStorage()
      ..values[LocalStartupRepository.tutorialKey] = 'true'
      ..values[LocalStartupRepository.consentKey] = currentLegalVersion
      ..values[ExternalAiConsent.storageKey] = ExternalAiConsent.noticeVersion
      ..values[LocalProfileRepository.profileKey] =
          '{"schemaVersion":1,"setupCompleted":true,"displayName":"元の名前","learningLanguage":"en","conversationMode":"daily"}';
    await _open(tester, storage);
    await tester.tap(find.text('設定'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('setting-profile-card')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField), '編集した名前');
    FocusManager.instance.primaryFocus?.unfocus();
    await tester.pumpAndSettle();
    final save = find.text('保存する');
    await tester.scrollUntilVisible(
      save,
      200,
      scrollable: find
          .descendant(
            of: find.descendant(
              of: find.byType(ProfileScreen),
              matching: find.byType(ListView),
            ),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.pumpAndSettle();
    storage.failWrites = true;
    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(find.byType(ProfileScreen), findsOneWidget);
    expect(find.textContaining('保存できませんでした'), findsOneWidget);
    expect(storage.values[LocalProfileRepository.profileKey], contains('元の名前'));
    storage.failWrites = false;
    await tester.ensureVisible(save);
    await tester.pumpAndSettle();
    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(find.byType(SettingScreen), findsOneWidget);
    expect(
      storage.values[LocalProfileRepository.profileKey],
      contains('編集した名前'),
    );
  });

  testWidgets('未保存の編集から戻るとき、破棄確認で編集を継続できる', (tester) async {
    final storage = TestSecureStorage()
      ..values[LocalStartupRepository.tutorialKey] = 'true'
      ..values[LocalStartupRepository.consentKey] = currentLegalVersion
      ..values[ExternalAiConsent.storageKey] = ExternalAiConsent.noticeVersion
      ..values[LocalProfileRepository.profileKey] =
          '{"schemaVersion":1,"setupCompleted":true,"displayName":"元の名前","learningLanguage":"en","conversationMode":"daily"}';
    await _open(tester, storage);
    await tester.tap(find.text('設定'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('setting-profile-card')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField), '編集した名前');
    await tester.tap(find.byTooltip('戻る'));
    await tester.pumpAndSettle();
    expect(find.text('保存していない変更を破棄しますか？'), findsOneWidget);
    await tester.tap(find.text('閉じる'));
    await tester.pumpAndSettle();
    expect(find.text('編集した名前'), findsOneWidget);
    await tester.tap(find.byTooltip('戻る'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('破棄する'));
    await tester.pumpAndSettle();
    expect(find.byType(SettingScreen), findsOneWidget);
    expect(storage.values[LocalProfileRepository.profileKey], contains('元の名前'));
  });

  testWidgets('設定の表示値は遷移せず、名前とサブスクリプションから各画面を開ける', (tester) async {
    final storage = TestSecureStorage()
      ..values[LocalStartupRepository.tutorialKey] = 'true'
      ..values[LocalStartupRepository.consentKey] = currentLegalVersion
      ..values[ExternalAiConsent.storageKey] = ExternalAiConsent.noticeVersion
      ..values[LocalProfileRepository.profileKey] =
          '{"schemaVersion":1,"setupCompleted":true,"displayName":"元の名前","learningLanguage":"en","conversationMode":"daily"}';
    await _open(tester, storage);
    await tester.tap(find.text('設定'));
    await tester.pumpAndSettle();
    for (final label in ['名前', '言語', '職業', '会話モード']) {
      final tile = find.widgetWithText(ListTile, label);
      await tester.ensureVisible(tile);
      await tester.tap(tile);
      await tester.pumpAndSettle();
      expect(find.byType(SettingScreen), findsOneWidget);
    }
    expect(find.text('生年月日'), findsNothing);
    final subscription = find.widgetWithText(ListTile, 'サブスクリプション');
    await _scrollUntilVisible(
      tester,
      subscription,
      find
          .descendant(
            of: find.byType(SettingScreen),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.tap(subscription);
    await tester.pumpAndSettle();
    expect(find.text('現在サービスを利用できません。時間をおいて再試行してください。'), findsWidgets);
    await tester.tap(find.byTooltip('戻る'));
    await tester.pumpAndSettle();
    final name = find.byKey(const ValueKey('setting-profile-card'));
    await _scrollUntilVisible(
      tester,
      name,
      find
          .descendant(
            of: find.byType(SettingScreen),
            matching: find.byType(Scrollable),
          )
          .first,
      delta: -160,
    );
    await tester.ensureVisible(name);
    await tester.pumpAndSettle();
    await tester.tap(name);
    await tester.pumpAndSettle();
    expect(find.byType(ProfileScreen), findsOneWidget);
  });

  testWidgets('設定から法務文書を開くとき、再同意せずに閲覧できる', (tester) async {
    final storage = TestSecureStorage()
      ..values[LocalStartupRepository.tutorialKey] = 'true'
      ..values[LocalStartupRepository.consentKey] = currentLegalVersion
      ..values[ExternalAiConsent.storageKey] = ExternalAiConsent.noticeVersion
      ..values[LocalProfileRepository.profileKey] =
          '{"schemaVersion":1,"setupCompleted":true,"displayName":"名前","learningLanguage":"en","conversationMode":"daily"}';
    await _open(tester, storage);
    final writesBeforeNavigation = storage.writeCount;
    await tester.tap(find.text('設定'));
    await tester.pumpAndSettle();
    final legal = find.text('利用規約');
    await _scrollUntilVisible(
      tester,
      legal,
      find
          .descendant(
            of: find.byType(SettingScreen),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.pumpAndSettle();
    await tester.tap(legal);
    await tester.pumpAndSettle();
    expect(find.byType(TermsScreen), findsOneWidget);
    expect(find.text('同意して続ける'), findsNothing);
    expect(storage.writeCount, writesBeforeNavigation);
    await tester.tap(find.byTooltip('戻る'));
    await tester.pumpAndSettle();
    expect(find.byType(SettingScreen), findsOneWidget);
  });

  testWidgets('トーク履歴の全削除は確認後に一覧へ反映され、設定は保持される', (tester) async {
    final storage = TestSecureStorage()
      ..values[LocalStartupRepository.tutorialKey] = 'true'
      ..values[LocalStartupRepository.consentKey] = currentLegalVersion
      ..values[ExternalAiConsent.storageKey] = ExternalAiConsent.noticeVersion
      ..values[LocalProfileRepository.profileKey] =
          '{"schemaVersion":1,"setupCompleted":true,"displayName":"名前","learningLanguage":"en","conversationMode":"daily"}';
    final savedSettings = Map.of(storage.values);
    final dependencies = createDependencies(
      storage: storage,
      assets: TestLegalBundle(),
      aiChatClient: const UnavailableAiChatClient(),
    );
    addTearDown(dependencies.reset);
    final firstChat = dependencies<ChatCubit>();
    final secondChat = dependencies<ChatCubit>();
    final chatList = dependencies<ChatListCubit>();
    addTearDown(firstChat.close);
    addTearDown(secondChat.close);
    addTearDown(chatList.close);
    await firstChat.loadProfile();
    await secondChat.loadProfile();
    await firstChat.sendMessage('会話1');
    await secondChat.sendMessage('会話2');
    await chatList.load();
    expect(chatList.state.conversations, hasLength(2));

    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ja'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: MultiBlocProvider(
          providers: [
            BlocProvider(create: (_) => dependencies<ProfileCubit>()..load()),
            BlocProvider(
              create: (_) => dependencies<EntitlementCubit>()..refresh(),
            ),
            BlocProvider(
              create: (_) => dependencies<CallPreferencesCubit>()..load(),
            ),
          ],
          child: SettingScreen(
            deleteChatHistory: dependencies<DeleteChatHistoryUseCase>(),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final deleteHistory = find.text('トーク履歴をすべて削除');
    await tester.scrollUntilVisible(
      deleteHistory,
      200,
      scrollable: find
          .descendant(
            of: find.byType(SettingScreen),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.pumpAndSettle();
    await tester.tap(deleteHistory);
    await tester.pumpAndSettle();
    final cancel = MaterialLocalizations.of(
      tester.element(find.byType(AlertDialog)),
    ).cancelButtonLabel;
    await tester.tap(find.widgetWithText(TextButton, cancel));
    await tester.pumpAndSettle();
    expect(chatList.state.conversations, hasLength(2));

    await tester.tap(deleteHistory);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, '削除する'));
    await tester.pumpAndSettle();
    expect(find.text('起動中のチャット履歴をすべて削除しました。'), findsOneWidget);
    expect(chatList.state.conversations, isEmpty);
    await firstChat.sendMessage('削除した会話は再作成されない');
    expect(dependencies<ChatSessionRepository>().getConversations(), isEmpty);
    expect(storage.values, savedSettings);
  });

  testWidgets('商用 API 未設定なら問い合わせ・アカウント・通話の導線を表示しない', (tester) async {
    final storage = TestSecureStorage()
      ..values[LocalStartupRepository.tutorialKey] = 'true'
      ..values[LocalStartupRepository.consentKey] = currentLegalVersion
      ..values[ExternalAiConsent.storageKey] = ExternalAiConsent.noticeVersion
      ..values[LocalProfileRepository.profileKey] =
          '{"schemaVersion":1,"setupCompleted":true,"displayName":"名前","learningLanguage":"en","conversationMode":"daily"}';
    await _open(tester, storage);
    final writesBeforeNavigation = storage.writeCount;
    await tester.tap(find.text('設定'));
    await tester.pumpAndSettle();
    expect(find.text('お問い合わせ'), findsNothing);
    expect(find.text('サーバーアカウントを削除'), findsNothing);
    expect(find.text('通話'), findsNothing);
    final router = GoRouter.of(tester.element(find.byType(SettingScreen)));
    for (final path in [
      '/setting/contact',
      '/setting/account-deletion',
      '/calls',
    ]) {
      router.go(path);
      await tester.pumpAndSettle();
      expect(find.byType(FeatureUnavailableScreen), findsOneWidget);
    }
    expect(storage.writeCount, writesBeforeNavigation);
  });

  testWidgets('問い合わせ導線は外部フォームを案内し、URL 未設定なら失敗を表示する', (tester) async {
    final storage = TestSecureStorage()
      ..values[LocalStartupRepository.tutorialKey] = 'true'
      ..values[LocalStartupRepository.consentKey] = currentLegalVersion
      ..values[ExternalAiConsent.storageKey] = ExternalAiConsent.noticeVersion
      ..values[LocalProfileRepository.profileKey] =
          '{"schemaVersion":1,"setupCompleted":true,"displayName":"名前","learningLanguage":"en","conversationMode":"daily"}';
    await _open(tester, storage, privacyRequests: _PrivacyRequestGateway());
    await tester.tap(find.text('設定'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.text('お問い合わせ'),
      200,
      scrollable: find
          .descendant(
            of: find.byType(SettingScreen),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.ensureVisible(find.text('お問い合わせ'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('お問い合わせ'));
    await tester.pumpAndSettle();
    expect(find.byType(PrivacyRequestScreen), findsOneWidget);
    await tester.tap(find.text('問い合わせフォームを開く'));
    await tester.pumpAndSettle();
    expect(find.text('利用できません。時間をおいて再試行してください。'), findsOneWidget);
  });

  testWidgets('設定からチュートリアルを開くとき、完了状態を変更せず戻れる', (tester) async {
    final storage = TestSecureStorage()
      ..values[LocalStartupRepository.tutorialKey] = 'true'
      ..values[LocalStartupRepository.consentKey] = currentLegalVersion
      ..values[ExternalAiConsent.storageKey] = ExternalAiConsent.noticeVersion
      ..values[LocalProfileRepository.profileKey] =
          '{"schemaVersion":1,"setupCompleted":true,"displayName":"名前","learningLanguage":"en","conversationMode":"daily"}';
    await _open(tester, storage);
    final writesBeforeNavigation = storage.writeCount;
    await tester.tap(find.text('設定'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('チュートリアル'));
    await tester.pumpAndSettle();
    expect(find.byType(TutorialReadOnlyScreen), findsOneWidget);
    expect(storage.writeCount, writesBeforeNavigation);
    await tester.tap(find.byTooltip('戻る'));
    await tester.pumpAndSettle();
    expect(find.byType(SettingScreen), findsOneWidget);
  });

  testWidgets('初回起動を完了したとき、暗号化保存を経由して再起動後もホームになる', (tester) async {
    final storage = TestSecureStorage();
    await _open(tester, storage);
    expect(find.byType(TutorialScreen), findsOneWidget);
    expect(find.text('さっそく始める'), findsNothing);
    expect(storage.values, isEmpty);

    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.byType(TutorialScreen), findsOneWidget);
    await _finishTutorial(tester);
    await tester.tap(find.text('さっそく始める'));
    await tester.pumpAndSettle();
    expect(find.byType(TermsScreen), findsOneWidget);
    expect(storage.values[LocalStartupRepository.tutorialKey], 'true');

    await _open(tester, storage);
    expect(find.byType(TermsScreen), findsOneWidget);
    await _agreeToTerms(tester);

    await _acceptExternalAi(tester);
    expect(find.byType(InitialSettingsScreen), findsOneWidget);
    expect(
      storage.values[LocalStartupRepository.consentKey],
      currentLegalVersion,
    );

    await _open(tester, storage, confirmExistingConsent: false);
    expect(find.byType(ExternalAiConsentScreen), findsOneWidget);
    await _acceptExternalAi(tester);
    expect(find.byType(InitialSettingsScreen), findsOneWidget);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.byType(InitialSettingsScreen), findsOneWidget);
    await tester.enterText(find.byType(TextFormField), '  テスト利用者  ');
    await _submitSettings(tester);
    expect(find.byType(HomeScreen), findsOneWidget);

    final dependencies = createDependencies(storage: storage);
    addTearDown(dependencies.reset);
    final result = await dependencies<ProfileRepository>().load();
    expect(result, isA<Success<Profile?>>());
    expect((result as Success<Profile?>).value, (
      displayName: 'テスト利用者',
      learningLanguage: LearningLanguage.en,
      conversationMode: ConversationMode.daily,
      occupation: null,
    ));
    await _open(tester, storage, confirmExistingConsent: false);
    expect(find.byType(ExternalAiConsentScreen), findsOneWidget);
    await _acceptExternalAi(tester);
    expect(find.byType(HomeScreen), findsOneWidget);
    expect(storage.writeCount, 6);
  });

  testWidgets('保存失敗のとき、各画面に留まり入力を保持して再試行できる', (tester) async {
    final storage = TestSecureStorage()..failWrites = true;
    await _open(tester, storage);
    await _finishTutorial(tester);
    await tester.tap(find.text('さっそく始める'));
    await tester.pumpAndSettle();
    expect(find.byType(TutorialScreen), findsOneWidget);
    expect(storage.values, isEmpty);
    expect(find.textContaining('保存できませんでした'), findsOneWidget);

    storage.failWrites = false;
    await tester.tap(find.text('さっそく始める'));
    await tester.pumpAndSettle();
    storage.failWrites = true;
    await _agreeToTerms(tester);
    expect(find.byType(TermsScreen), findsOneWidget);
    expect(
      storage.values.containsKey(LocalStartupRepository.consentKey),
      isFalse,
    );
    storage.failWrites = false;
    await _agreeToTerms(tester);

    await _acceptExternalAi(tester);

    await _submitSettings(tester);
    expect(find.byType(InitialSettingsScreen), findsOneWidget);
    expect(
      storage.values.containsKey(LocalProfileRepository.profileKey),
      isFalse,
    );
    await tester.drag(find.byType(ListView), const Offset(0, 1200));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField), '保存を再試行');
    storage.failWrites = true;
    await _submitSettings(tester);
    expect(find.byType(InitialSettingsScreen), findsOneWidget);
    expect(find.textContaining('保存できませんでした'), findsOneWidget);
    expect(
      storage.values.containsKey(LocalProfileRepository.profileKey),
      isFalse,
    );

    storage.failWrites = false;
    await _submitSettings(tester);
    expect(find.byType(HomeScreen), findsOneWidget);
    expect(
      storage.values[LocalProfileRepository.profileKey],
      contains('保存を再試行'),
    );
  });

  testWidgets('起動時の読み込み失敗のとき、エラーから再試行できる', (tester) async {
    final storage = TestSecureStorage()..failReads = true;
    await _open(tester, storage);
    expect(find.byType(StartupErrorScreen), findsOneWidget);
    expect(storage.values, isEmpty);
    storage.failReads = false;
    await tester.tap(find.text('再試行'));
    await tester.pumpAndSettle();
    expect(find.byType(TutorialScreen), findsOneWidget);
  });

  testWidgets('文書が空または読み込めないとき、同意を無効化して再読込できる', (tester) async {
    final storage = TestSecureStorage()
      ..values[LocalStartupRepository.tutorialKey] = 'true';
    final bundle = TestLegalBundle()..emptyPrivacy = true;
    await _open(tester, storage, documents: bundle);
    expect(
      tester
          .widget<FilledButton>(find.widgetWithText(FilledButton, '同意して続ける'))
          .onPressed,
      isNull,
    );
    bundle
      ..emptyPrivacy = false
      ..failLoads = true;
    await tester.tap(find.text('再試行'));
    await tester.pumpAndSettle();
    expect(find.textContaining('文書を読み込めませんでした'), findsOneWidget);
    expect(
      storage.values.containsKey(LocalStartupRepository.consentKey),
      isFalse,
    );
    bundle.failLoads = false;
    await tester.tap(find.text('再試行'));
    await tester.pumpAndSettle();
    await _agreeToTerms(tester);

    await _acceptExternalAi(tester);
    expect(find.byType(InitialSettingsScreen), findsOneWidget);
  });

  testWidgets('Androidで同意しないか戻る操作をしたとき、同意を保存せず終了する', (tester) async {
    final storage = TestSecureStorage()
      ..values[LocalStartupRepository.tutorialKey] = 'true';
    var closeCount = 0;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'SystemNavigator.pop') closeCount++;
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        null,
      ),
    );
    await _open(tester, storage);
    await tester.tap(find.text('同意しない'));
    await tester.pumpAndSettle();
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(closeCount, 2);
    expect(
      storage.values.containsKey(LocalStartupRepository.consentKey),
      isFalse,
    );
  });

  testWidgets('未完了状態で後続ルートを直接開いたとき、未完了の画面に戻される', (tester) async {
    final storage = TestSecureStorage();
    await _open(tester, storage);
    var router = GoRouter.of(tester.element(find.byType(TutorialScreen)));
    for (final path in ['/home', '/terms', '/initial-settings', '/chats/new']) {
      router.go(path);
      await tester.pumpAndSettle();
      expect(find.byType(TutorialScreen), findsOneWidget, reason: path);
    }
    storage.values[LocalStartupRepository.tutorialKey] = 'true';
    await _open(tester, storage);
    router = GoRouter.of(tester.element(find.byType(TermsScreen)));
    router.go('/home');
    await tester.pumpAndSettle();
    expect(find.byType(TermsScreen), findsOneWidget);
    storage.values[LocalStartupRepository.consentKey] = currentLegalVersion;

    storage.values[ExternalAiConsent.storageKey] =
        ExternalAiConsent.noticeVersion;
    await _open(tester, storage, confirmExistingConsent: false);
    router = GoRouter.of(tester.element(find.byType(ExternalAiConsentScreen)));
    router.go('/home');
    await tester.pumpAndSettle();
    expect(find.byType(ExternalAiConsentScreen), findsOneWidget);
    await _acceptExternalAi(tester);
    router = GoRouter.of(tester.element(find.byType(InitialSettingsScreen)));
    router.go('/home');
    await tester.pumpAndSettle();
    expect(find.byType(InitialSettingsScreen), findsOneWidget);
  });

  testWidgets('利用権未確認のとき、有料選択を変更せず再試行後も入力を保つ', (tester) async {
    final storage = TestSecureStorage()
      ..values[LocalStartupRepository.tutorialKey] = 'true'
      ..values[LocalStartupRepository.consentKey] = currentLegalVersion
      ..values[ExternalAiConsent.storageKey] = ExternalAiConsent.noticeVersion;
    await _open(tester, storage);
    await tester.enterText(find.byType(TextFormField), '入力保持');
    await tester.ensureVisible(find.byKey(const ValueKey('language-ko')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('language-ko')));
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsOneWidget);
    expect(
      tester
          .widget<Semantics>(find.byKey(const ValueKey('language-en')))
          .properties
          .selected,
      isTrue,
    );
    await tester.tap(find.text('閉じる'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.text('再試行'),
      180,
      scrollable: find
          .descendant(
            of: find.byType(ListView),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('再試行'));
    await tester.pumpAndSettle();
    expect(find.textContaining('現在のプランが変更されたわけではありません'), findsOneWidget);
    await tester.drag(find.byType(ListView), const Offset(0, 1600));
    await tester.pumpAndSettle();
    expect(find.text('入力保持'), findsOneWidget);
  });

  testWidgets('保存中に完了を連打したとき、保存は一回だけで完了まで遷移しない', (tester) async {
    final storage = TestSecureStorage()..writeBarrier = Completer<void>();
    await _open(tester, storage);
    await _finishTutorial(tester);
    await tester.tap(find.text('さっそく始める'));
    await tester.tap(find.text('さっそく始める'));
    await tester.pump();
    expect(find.byType(TutorialScreen), findsOneWidget);
    expect(find.text('保存中…'), findsOneWidget);
    expect(storage.writeCount, 1);
    storage.writeBarrier?.complete();
    await tester.pumpAndSettle();
    expect(find.byType(TermsScreen), findsOneWidget);
  });

  for (final locale in [
    const Locale('ja'),
    const Locale('en'),
    const Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hans'),
    const Locale('ko'),
  ]) {
    testWidgets('${locale.toLanguageTag()}の小画面で文字拡大したとき、初回フローを完了できる', (
      tester,
    ) async {
      tester.platformDispatcher.localesTestValue = [locale];
      tester.platformDispatcher.textScaleFactorTestValue = 1.5;
      tester.view.physicalSize = const Size(320, 640);
      final storage = TestSecureStorage();
      await _open(tester, storage);
      await _finishTutorial(tester);
      var l10n = AppLocalizations.of(
        tester.element(find.byType(TutorialScreen)),
      );
      await tester.tap(find.text(l10n.mockGetStarted));
      await tester.pumpAndSettle();
      await _agreeToTerms(tester);

      await _acceptExternalAi(tester);
      expect(find.byType(InitialSettingsScreen), findsOneWidget);
      await tester.enterText(find.byType(TextFormField), 'テスト');
      await tester.drag(find.byType(ListView), const Offset(0, -400));
      await tester.pumpAndSettle();
      l10n = AppLocalizations.of(
        tester.element(find.byType(InitialSettingsScreen)),
      );
      await tester.ensureVisible(find.byKey(const ValueKey('language-ja')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('language-ja')));
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<Semantics>(find.byKey(const ValueKey('language-ja')))
            .properties
            .selected,
        isTrue,
      );
      expect(
        Localizations.localeOf(
          tester.element(find.byType(InitialSettingsScreen)),
        ).languageCode,
        locale.languageCode,
      );
      await _submitSettings(tester);
      expect(find.byType(HomeScreen), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }
}
