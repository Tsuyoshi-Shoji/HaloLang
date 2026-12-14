import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/app/app.dart';
import 'package:halolang/app/di/dependencies.dart';
import 'package:halolang/features/home/presentation/pages/home_screen.dart';
import 'package:halolang/features/initial_settings/presentation/pages/initial_settings_screen.dart';
import 'package:halolang/features/terms/presentation/pages/terms_screen.dart';
import 'package:halolang/features/tutorial/presentation/pages/tutorial_screen.dart';
import 'package:halolang/l10n/app_localizations.dart';
import 'package:integration_test/integration_test.dart';

Future<void> _waitFor(WidgetTester tester, Finder finder) async {
  final timeout = DateTime.now().add(const Duration(seconds: 15));
  while (finder.evaluate().isEmpty && DateTime.now().isBefore(timeout)) {
    await tester.pump(const Duration(milliseconds: 100));
  }
  expect(finder, findsOneWidget);
  await tester.pumpAndSettle();
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets(
    '初回設定を実際のセキュアストレージへ保存したとき、再生成後もホームになる',
    (tester) async {
      final namespace =
          'halolang_startup_test_${DateTime.now().microsecondsSinceEpoch}';
      final storage = FlutterSecureStorage(
        aOptions: AndroidOptions(
          storageNamespace: namespace,
          resetOnError: false,
        ),
        iOptions: IOSOptions(
          accountName: namespace,
          accessibility: KeychainAccessibility.unlocked_this_device,
        ),
      );
      // テスト専用領域だけを削除し、通常起動の設定には触れない。
      addTearDown(storage.deleteAll);
      final dependencies = createDependencies(storage: storage);
      addTearDown(dependencies.reset);
      await tester.pumpWidget(App(dependencies: dependencies));
      await _waitFor(tester, find.byType(TutorialScreen));
      for (var page = 0; page < 3; page++) {
        final width = tester.getSize(find.byType(PageView)).width;
        await tester.drag(find.byType(PageView), Offset(-width * .8, 0));
        await tester.pumpAndSettle();
      }
      var l10n = AppLocalizations.of(
        tester.element(find.byType(TutorialScreen)),
      );
      await tester.tap(find.text(l10n.mockGetStarted));
      await _waitFor(tester, find.byType(TermsScreen));
      l10n = AppLocalizations.of(tester.element(find.byType(TermsScreen)));
      await tester.tap(find.text(l10n.mockAgree));
      await _waitFor(tester, find.byType(InitialSettingsScreen));
      await tester.enterText(find.byType(TextFormField), '端末保存テスト');
      l10n = AppLocalizations.of(
        tester.element(find.byType(InitialSettingsScreen)),
      );
      final submit = find.text(l10n.mockCompleteSetup);
      await tester.scrollUntilVisible(
        submit,
        200,
        scrollable: find
            .descendant(
              of: find.byType(ListView),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      await tester.pumpAndSettle();
      await tester.tap(submit);
      await _waitFor(tester, find.byType(HomeScreen));

      await tester.pumpWidget(const SizedBox.shrink());
      final reopened = createDependencies(storage: storage);
      addTearDown(reopened.reset);
      await tester.pumpWidget(App(dependencies: reopened));
      await _waitFor(tester, find.byType(HomeScreen));
      await tester.pumpWidget(const SizedBox.shrink());
    },
    skip:
        kIsWeb ||
        ![
          TargetPlatform.android,
          TargetPlatform.iOS,
        ].contains(defaultTargetPlatform),
  );
}
