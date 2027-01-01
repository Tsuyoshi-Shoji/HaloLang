import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/chat/application/delete_chat_history_use_case.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';
import 'package:halolang/features/setting/application/edit_profile_use_case.dart';
import 'package:halolang/features/setting/application/load_profile_use_case.dart';
import 'package:halolang/features/setting/domain/profile_photo_picker.dart';
import 'package:halolang/features/setting/presentation/bloc/entitlement_cubit.dart';
import 'package:halolang/features/setting/presentation/bloc/profile_cubit.dart';
import 'package:halolang/features/setting/presentation/pages/setting_screen.dart';
import 'package:halolang/l10n/app_localizations.dart';
import 'package:mocktail/mocktail.dart';

import '../../../../support/entitlement_test_support.dart';

class _Load extends Mock implements LoadProfileUseCase {}

class _Save extends Mock implements EditProfileUseCase {}

class _Picker extends Mock implements ProfilePhotoPicker {}

class _DeleteHistory extends Mock implements DeleteChatHistoryUseCase {}

void main() {
  testWidgets('履歴削除が失敗したとき、完了でなく失敗を表示する', (tester) async {
    final load = _Load();
    when(
      load.call,
    ).thenAnswer((_) async => const Failure(FailureKind.unavailable));
    final deleteHistory = _DeleteHistory();
    when(() => deleteHistory.storesHistoryOnServer).thenReturn(false);
    when(
      deleteHistory.call,
    ).thenThrow(const ChatApiException(ChatFailureKind.unknown));
    final profileCubit = ProfileCubit(load, _Save(), _Picker());
    final entitlementCubit = EntitlementCubit(testFetchEntitlement(null));
    addTearDown(profileCubit.close);
    addTearDown(entitlementCubit.close);
    await profileCubit.load();
    await entitlementCubit.refresh();
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ja'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: MultiBlocProvider(
          providers: [
            BlocProvider.value(value: profileCubit),
            BlocProvider.value(value: entitlementCubit),
          ],
          child: SettingScreen(deleteChatHistory: deleteHistory),
        ),
      ),
    );
    final tile = find.widgetWithText(ListTile, 'トーク履歴をすべて削除');
    await tester.scrollUntilVisible(tile, 150);
    await tester.tap(tile);
    await tester.pumpAndSettle();
    await tester.tap(find.text('削除する'));
    await tester.pumpAndSettle();

    expect(find.text('チャット履歴の削除を完了できませんでした。再試行してください。'), findsOneWidget);
    expect(find.text('起動中のチャット履歴をすべて削除しました。'), findsNothing);
  });

  testWidgets('プロフィール読み込み失敗時もサブスクリプションを表示する', (tester) async {
    final load = _Load();
    when(
      load.call,
    ).thenAnswer((_) async => const Failure(FailureKind.unavailable));
    final profileCubit = ProfileCubit(load, _Save(), _Picker());
    final entitlementCubit = EntitlementCubit(testFetchEntitlement(null));
    addTearDown(profileCubit.close);
    addTearDown(entitlementCubit.close);
    await profileCubit.load();
    await entitlementCubit.refresh();
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ja'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: MultiBlocProvider(
          providers: [
            BlocProvider.value(value: profileCubit),
            BlocProvider.value(value: entitlementCubit),
          ],
          child: SettingScreen(deleteChatHistory: _DeleteHistory()),
        ),
      ),
    );
    expect(find.text('サブスクリプション'), findsOneWidget);
    expect(find.text('再試行'), findsOneWidget);
  });

  testWidgets('設定値は表示専用で、プロフィールカードから詳細を開ける', (tester) async {
    const profile = (
      displayName: 'Test name',
      learningLanguage: LearningLanguage.ko,
      conversationMode: ConversationMode.business,
      occupation: null,
    );
    final load = _Load();
    final picker = _Picker();
    when(load.call).thenAnswer((_) async => const Success(profile));
    when(load.loadPhoto).thenAnswer((_) async => const Success(null));
    final profileCubit = ProfileCubit(load, _Save(), picker);
    final entitlementCubit = EntitlementCubit(testFetchEntitlement(Plan.free));
    addTearDown(profileCubit.close);
    addTearDown(entitlementCubit.close);
    final router = GoRouter(
      initialLocation: '/setting',
      routes: [
        GoRoute(
          path: '/setting',
          builder: (_, _) => MultiBlocProvider(
            providers: [
              BlocProvider.value(value: profileCubit),
              BlocProvider.value(value: entitlementCubit),
            ],
            child: SettingScreen(deleteChatHistory: _DeleteHistory()),
          ),
        ),
        GoRoute(
          path: '/setting/profile',
          builder: (_, _) => const Scaffold(body: Text('profile destination')),
        ),
        GoRoute(
          path: '/setting/subscription',
          builder: (_, _) => const Scaffold(body: Text('plan destination')),
        ),
        GoRoute(
          path: '/setting/external-ai-consent',
          builder: (_, _) => const Scaffold(body: Text('consent destination')),
        ),
      ],
    );
    addTearDown(router.dispose);
    await profileCubit.load();
    await entitlementCubit.refresh();
    await tester.pumpWidget(
      MaterialApp.router(
        routerConfig: router,
        locale: const Locale('ja'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Test name').last);
    await tester.pumpAndSettle();
    expect(find.byType(SettingScreen), findsOneWidget);
    for (final label in ['名前', '言語', '職業', '会話モード']) {
      final tile = find.widgetWithText(ListTile, label);
      await tester.ensureVisible(tile);
      expect(tester.widget<ListTile>(tile).onTap, isNull);
    }
    expect(find.text('生年月日'), findsNothing);
    await tester.ensureVisible(find.byTooltip('プロフィール画像を変更'));
    await tester.tap(find.byTooltip('プロフィール画像を変更'));
    await tester.pumpAndSettle();
    expect(find.text('profile destination'), findsOneWidget);
    router.pop();
    await tester.pumpAndSettle();
    expect(find.byType(SettingScreen), findsOneWidget);
    final plan = find.widgetWithText(ListTile, 'サブスクリプション');
    await tester.scrollUntilVisible(plan, 150);
    await tester.ensureVisible(plan);
    await tester.pumpAndSettle();
    expect(find.text('Free'), findsOneWidget);
    await tester.tap(plan);
    await tester.pumpAndSettle();
    expect(find.text('plan destination'), findsOneWidget);
    router.pop();
    await tester.pumpAndSettle();
    final consent = find.widgetWithText(ListTile, '外部AI処理の同意');
    await tester.scrollUntilVisible(consent, 150);
    await tester.drag(find.byType(ListView), const Offset(0, -200));
    await tester.pumpAndSettle();
    await tester.tap(consent);
    await tester.pumpAndSettle();
    expect(find.text('consent destination'), findsOneWidget);
    router.pop();
    await tester.pumpAndSettle();
    final name = find.byKey(const ValueKey('setting-profile-card'));
    await tester.scrollUntilVisible(name, -150);
    await tester.ensureVisible(name);
    await tester.pumpAndSettle();
    await tester.tap(name);
    await tester.pumpAndSettle();
    expect(find.text('profile destination'), findsOneWidget);
  });
}
