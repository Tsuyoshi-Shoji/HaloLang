import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/core/storage/settings_store.dart';
import 'package:halolang/features/splash/presentation/bloc/startup_bloc.dart';
import 'package:halolang/features/terms/presentation/bloc/external_ai_consent_cubit.dart';
import 'package:halolang/features/terms/presentation/pages/external_ai_consent_screen.dart';
import 'package:halolang/l10n/app_localizations.dart';
import 'package:mocktail/mocktail.dart';

class _StartupBloc extends MockBloc<StartupEvent, StartupState>
    implements StartupBloc {}

class _Store implements SettingsStore {
  final values = <String, String>{};
  bool failWrite = false;

  @override
  Future<Result<String?>> read(String key) async => Success(values[key]);

  @override
  Future<Result<void>> write(String key, String value) async {
    if (failWrite) return const Failure(FailureKind.storage);
    values[key] = value;
    return const Success(null);
  }

  @override
  Future<Result<void>> delete(String key) async {
    values.remove(key);
    return const Success(null);
  }
}

void main() {
  setUpAll(() => registerFallbackValue(const StartupEvent.requested()));

  late _Store store;
  late _StartupBloc startup;

  setUp(() {
    store = _Store();
    startup = _StartupBloc();
    when(() => startup.state).thenReturn(const StartupState.initializing());
  });

  Future<void> pumpStartup(
    WidgetTester tester, {
    Locale locale = const Locale('en'),
  }) async {
    final cubit = ExternalAiConsentCubit(ExternalAiConsent(store));
    addTearDown(cubit.close);
    await tester.pumpWidget(
      MaterialApp(
        locale: locale,
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: MultiBlocProvider(
          providers: [
            BlocProvider<StartupBloc>.value(value: startup),
            BlocProvider.value(value: cubit),
          ],
          child: const ExternalAiConsentScreen(),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  group('起動時の一括同意', () {
    for (final language in ['ja', 'en', 'ko', 'zh']) {
      testWidgets('再起動後の再確認を案内する（$language）', (tester) async {
        await pumpStartup(tester, locale: Locale(language));
        final l10n = AppLocalizations.of(
          tester.element(find.byType(ExternalAiConsentScreen)),
        );
        expect(find.text(l10n.externalAiConsentSessionNotice), findsOneWidget);
      });
    }

    testWidgets('同意すると現行版の同意を保存して次の起動ステップへ進む', (tester) async {
      await pumpStartup(tester);
      expect(find.text('About processing by external AI'), findsOneWidget);
      expect(
        find.text(
          'After you agree, we will ask for your consent again when the app restarts.',
        ),
        findsOneWidget,
      );

      await tester.tap(find.text('Agree'));
      await tester.pumpAndSettle();

      expect(store.values, {
        ExternalAiConsent.storageKey: ExternalAiConsent.noticeVersion,
      });
      verify(() => startup.add(const StartupEvent.stepCompleted())).called(1);
      expect(await ExternalAiConsent(store).allowsExternalSend(), isTrue);
    });

    testWidgets('拒否しても先へ進み、外部AIへの送信は許可しない', (tester) async {
      await pumpStartup(tester);

      await tester.tap(find.text('Continue without agreeing'));
      await tester.pumpAndSettle();

      expect(store.values[ExternalAiConsent.storageKey], 'declined:1');
      verify(() => startup.add(const StartupEvent.stepCompleted())).called(1);
      expect(await ExternalAiConsent(store).allowsExternalSend(), isFalse);
    });

    testWidgets('保存に失敗すると先へ進まず、再試行で保存できる', (tester) async {
      store.failWrite = true;
      await pumpStartup(tester);

      await tester.tap(find.text('Agree'));
      await tester.pumpAndSettle();

      expect(
        find.text('Your answer could not be saved. Please try again.'),
        findsOneWidget,
      );
      verifyNever(() => startup.add(any()));
      expect(await ExternalAiConsent(store).allowsExternalSend(), isFalse);

      store.failWrite = false;
      await tester.tap(find.text('Agree'));
      await tester.pumpAndSettle();
      verify(() => startup.add(const StartupEvent.stepCompleted())).called(1);
      expect(await ExternalAiConsent(store).allowsExternalSend(), isTrue);
    });
  });

  group('チャット・通話からの再確認', () {
    Future<List<bool?>> pumpReview(WidgetTester tester) async {
      final results = <bool?>[];
      final router = GoRouter(
        routes: [
          GoRoute(
            path: '/',
            builder: (context, _) => Scaffold(
              body: TextButton(
                onPressed: () async => results.add(
                  await context.push<bool>('/external-ai-consent-review'),
                ),
                child: const Text('open'),
              ),
            ),
          ),
          GoRoute(
            path: '/external-ai-consent-review',
            builder: (_, _) => BlocProvider(
              create: (_) => ExternalAiConsentCubit(ExternalAiConsent(store)),
              child: const ExternalAiConsentScreen(review: true),
            ),
          ),
        ],
      );
      addTearDown(router.dispose);
      await tester.pumpWidget(
        MaterialApp.router(
          routerConfig: router,
          locale: const Locale('en'),
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      return results;
    }

    testWidgets('同意せずに戻ると false を返し、拒否の記録を変えない', (tester) async {
      store.values[ExternalAiConsent.storageKey] = 'declined:1';
      final results = await pumpReview(tester);

      expect(find.text('Continue without agreeing'), findsNothing);
      await tester.tap(find.text('Go back without agreeing'));
      await tester.pumpAndSettle();

      expect(results, [false]);
      expect(store.values[ExternalAiConsent.storageKey], 'declined:1');
    });

    testWidgets('同意すると現行版の同意を保存して true を返す', (tester) async {
      store.values[ExternalAiConsent.storageKey] = 'declined:1';
      final results = await pumpReview(tester);

      await tester.tap(find.text('Agree'));
      await tester.pumpAndSettle();

      expect(results, [true]);
      expect(
        store.values[ExternalAiConsent.storageKey],
        ExternalAiConsent.noticeVersion,
      );
    });
  });
}
