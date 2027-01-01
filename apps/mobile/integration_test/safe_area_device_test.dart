import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/app/app.dart';
import 'package:halolang/app/di/dependencies.dart';
import 'package:halolang/features/home/presentation/pages/home_screen.dart';
import 'package:halolang/features/initial_settings/presentation/pages/initial_settings_screen.dart';
import 'package:halolang/features/setting/presentation/pages/setting_screen.dart';
import 'package:halolang/features/terms/presentation/pages/external_ai_consent_screen.dart';
import 'package:halolang/features/terms/presentation/pages/terms_screen.dart';
import 'package:halolang/features/tutorial/presentation/pages/tutorial_screen.dart';
import 'package:halolang/l10n/app_localizations.dart';
import 'package:integration_test/integration_test.dart';

import '../test/support/startup_test_support.dart';

Future<void> _scrollTo(
  WidgetTester tester,
  Finder target,
  Finder scrollable,
) async {
  for (var attempt = 0; attempt < 30 && target.evaluate().isEmpty; attempt++) {
    await tester.timedDrag(
      scrollable,
      const Offset(0, -150),
      const Duration(milliseconds: 350),
    );
    await tester.pumpAndSettle();
  }
  expect(target, findsOneWidget);
  await tester.ensureVisible(target);
  await tester.pumpAndSettle();
  expect(target.hitTestable(), findsOneWidget);
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  tearDown(() {
    TestWidgetsFlutterBinding.instance.platformDispatcher
        .clearLocalesTestValue();
  });

  for (final locale in [
    const Locale('ja'),
    const Locale('en'),
    const Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hans'),
    const Locale('ko'),
  ]) {
    testWidgets('${locale.toLanguageTag()}の端末で安全領域とキーボードを含む初回・設定を操作できる', (
      tester,
    ) async {
      tester.platformDispatcher.localesTestValue = [locale];
      final storage = TestSecureStorage();
      final dependencies = createDependencies(
        storage: storage,
        assets: TestLegalBundle(),
      );
      addTearDown(dependencies.reset);
      await tester.pumpWidget(App(dependencies: dependencies));
      await tester.pump(const Duration(seconds: 4));
      await tester.pumpAndSettle();

      final context = tester.element(find.byType(TutorialScreen));
      final media = MediaQuery.of(context);
      expect(media.size.width, lessThanOrEqualTo(360));
      expect(media.size.height, lessThanOrEqualTo(700));
      expect(media.viewPadding.top, greaterThan(0));
      expect(media.viewPadding.bottom, greaterThan(0));
      expect(media.textScaler.scale(16), greaterThan(16));

      for (var page = 0; page < 3; page++) {
        await tester.fling(find.byType(PageView), const Offset(-120, 0), 1000);
        await tester.pumpAndSettle();
      }
      var l10n = AppLocalizations.of(
        tester.element(find.byType(TutorialScreen)),
      );
      await tester.tap(find.text(l10n.mockGetStarted));
      await tester.pumpAndSettle();

      l10n = AppLocalizations.of(tester.element(find.byType(TermsScreen)));
      final agree = find.text(l10n.mockAgree);
      await tester.ensureVisible(agree);
      await tester.pumpAndSettle();
      expect(agree.hitTestable(), findsOneWidget);
      await tester.tap(agree);
      await tester.pumpAndSettle();

      l10n = AppLocalizations.of(
        tester.element(find.byType(ExternalAiConsentScreen)),
      );
      final accept = find.text(l10n.externalAiConsentAccept);
      await tester.ensureVisible(accept);
      await tester.pumpAndSettle();
      expect(accept.hitTestable(), findsOneWidget);
      await tester.tap(accept);
      await tester.pumpAndSettle();

      expect(find.byType(InitialSettingsScreen), findsOneWidget);
      await tester.tap(find.byType(TextFormField));
      for (
        var attempt = 0;
        attempt < 30 && tester.view.viewInsets.bottom == 0;
        attempt++
      ) {
        await tester.pump(const Duration(milliseconds: 200));
      }
      expect(tester.view.viewInsets.bottom, greaterThan(0));
      tester
          .state<EditableTextState>(find.byType(EditableText))
          .updateEditingValue(const TextEditingValue(text: 'Test'));
      await tester.pumpAndSettle();
      expect(find.text('Test'), findsOneWidget);
      l10n = AppLocalizations.of(
        tester.element(find.byType(InitialSettingsScreen)),
      );
      final complete = find.text(l10n.mockCompleteSetup);
      final list = find
          .descendant(
            of: find.byType(InitialSettingsScreen),
            matching: find.byType(Scrollable),
          )
          .first;
      await _scrollTo(tester, complete, list);
      await SystemChannels.textInput.invokeMethod<void>('TextInput.hide');
      await tester.pumpAndSettle();
      await _scrollTo(tester, complete, list);
      await tester.tap(complete);
      await tester.pumpAndSettle();
      expect(find.byType(HomeScreen), findsOneWidget);

      l10n = AppLocalizations.of(tester.element(find.byType(HomeScreen)));
      await tester.tap(find.text(l10n.mockSettings));
      await tester.pumpAndSettle();
      expect(find.byType(SettingScreen), findsOneWidget);
      final terms = find.text(l10n.mockTerms);
      await _scrollTo(
        tester,
        terms,
        find
            .descendant(
              of: find.byType(SettingScreen),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      await tester.tap(terms);
      await tester.pumpAndSettle();
      expect(find.byType(TermsScreen), findsOneWidget);
      expect(find.text(l10n.mockAgree), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }
}
