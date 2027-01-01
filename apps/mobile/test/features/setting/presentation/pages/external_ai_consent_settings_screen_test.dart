import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/core/storage/settings_store.dart';
import 'package:halolang/features/setting/presentation/pages/external_ai_consent_settings_screen.dart';
import 'package:halolang/features/terms/presentation/bloc/external_ai_consent_cubit.dart';
import 'package:halolang/features/terms/presentation/pages/external_ai_consent_screen.dart';
import 'package:halolang/l10n/app_localizations.dart';
import 'package:mocktail/mocktail.dart';

class _SettingsStore extends Mock implements SettingsStore {}

void main() {
  testWidgets('撤回の保存に失敗したとき、同意済みを表示せず再試行できる', (tester) async {
    final store = _SettingsStore();
    var saved = ExternalAiConsent.noticeVersion;
    var fail = true;
    when(
      () => store.read(ExternalAiConsent.storageKey),
    ).thenAnswer((_) async => Success(saved));
    when(() => store.write(ExternalAiConsent.storageKey, any())).thenAnswer((
      invocation,
    ) async {
      if (fail) return const Failure(FailureKind.storage);
      saved = invocation.positionalArguments[1] as String;
      return const Success<void>(null);
    });
    final cubit = ExternalAiConsentCubit(ExternalAiConsent(store));
    addTearDown(cubit.close);
    await cubit.loadStatus();
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ja'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: BlocProvider.value(
          value: cubit,
          child: const ExternalAiConsentSettingsScreen(),
        ),
      ),
    );

    await tester.tap(find.text('外部AIへの同意を撤回する'));
    await tester.pumpAndSettle();
    expect(find.text('同意済み'), findsNothing);
    expect(find.text('回答を保存できませんでした。もう一度お試しください。'), findsOneWidget);
    expect(find.text('外部AIへの同意を撤回する'), findsOneWidget);

    fail = false;
    await tester.tap(find.text('外部AIへの同意を撤回する'));
    await tester.pumpAndSettle();
    expect(find.text('同意していません'), findsOneWidget);
  });

  testWidgets('撤回後に再同意したとき、設定画面から再び撤回できる', (tester) async {
    final store = _SettingsStore();
    var savedConsent = ExternalAiConsent.noticeVersion;
    when(
      () => store.read(ExternalAiConsent.storageKey),
    ).thenAnswer((_) async => Success(savedConsent));
    when(() => store.write(ExternalAiConsent.storageKey, any())).thenAnswer((
      invocation,
    ) async {
      savedConsent = invocation.positionalArguments[1] as String;
      return const Success<void>(null);
    });
    final consent = ExternalAiConsent(store);
    final cubit = ExternalAiConsentCubit(consent);
    addTearDown(cubit.close);
    await cubit.loadStatus();
    final router = GoRouter(
      routes: [
        GoRoute(
          path: '/',
          builder: (_, _) => BlocProvider.value(
            value: cubit,
            child: const ExternalAiConsentSettingsScreen(),
          ),
        ),
        GoRoute(
          path: '/external-ai-consent-review',
          builder: (_, _) => BlocProvider(
            create: (_) => ExternalAiConsentCubit(consent),
            child: const ExternalAiConsentScreen(review: true),
          ),
        ),
      ],
    );
    addTearDown(router.dispose);
    await tester.pumpWidget(
      MaterialApp.router(
        routerConfig: router,
        locale: const Locale('ja'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
      ),
    );

    await tester.tap(find.text('外部AIへの同意を撤回する'));
    await tester.pumpAndSettle();
    expect(await consent.allowsExternalSend(), isFalse);

    await tester.tap(find.text('外部AI処理の説明を確認する'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('同意する'));
    await tester.pumpAndSettle();
    expect(await consent.allowsExternalSend(), isTrue);

    await tester.tap(find.text('外部AIへの同意を撤回する'));
    await tester.pumpAndSettle();
    expect(await consent.allowsExternalSend(), isFalse);
    expect(find.text('同意していません'), findsOneWidget);
  });

  testWidgets('同意を撤回したとき、今後の送信を停止しローカル履歴を保持する', (tester) async {
    final store = _SettingsStore();
    var savedConsent = ExternalAiConsent.noticeVersion;
    when(
      () => store.read(ExternalAiConsent.storageKey),
    ).thenAnswer((_) async => Success(savedConsent));
    when(() => store.write(ExternalAiConsent.storageKey, any())).thenAnswer((
      invocation,
    ) async {
      savedConsent = invocation.positionalArguments[1] as String;
      return const Success<void>(null);
    });
    final consent = ExternalAiConsent(store);
    final cubit = ExternalAiConsentCubit(consent);
    addTearDown(cubit.close);
    await cubit.loadStatus();

    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ja'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: BlocProvider.value(
          value: cubit,
          child: const ExternalAiConsentSettingsScreen(),
        ),
      ),
    );

    expect(find.text('同意済み'), findsOneWidget);
    expect(find.textContaining('端末内の会話履歴や振り返り結果は保持され'), findsOneWidget);
    expect(await consent.allowsExternalSend(), isTrue);

    await tester.tap(find.text('外部AIへの同意を撤回する'));
    await tester.pumpAndSettle();

    expect(savedConsent, 'declined:${ExternalAiConsent.noticeVersion}');
    expect(find.text('同意していません'), findsOneWidget);
    expect(await consent.allowsExternalSend(), isFalse);
  });
}
