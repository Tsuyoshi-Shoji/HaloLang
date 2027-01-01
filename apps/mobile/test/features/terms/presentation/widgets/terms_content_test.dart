import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/features/terms/presentation/widgets/terms_content.dart';
import 'package:halolang/l10n/app_localizations.dart';

void main() {
  testWidgets('低い画面でも閲覧専用の文書領域は空き領域を使い全文をスクロールできる', (tester) async {
    tester.view.physicalSize = const Size(400, 640);
    tester.view.devicePixelRatio = 1;
    tester.view.padding = const FakeViewPadding();
    tester.view.viewPadding = const FakeViewPadding();
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPadding);
    addTearDown(tester.view.resetViewPadding);
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: TermsContent(
          notice: 'notice',
          readOnly: true,
          terms: List.filled(80, 'terms').join('\n'),
          privacy: 'privacy end',
        ),
      ),
    );
    expect(tester.getSize(find.byType(AppCard)).height, greaterThan(450));
    await tester.drag(
      find.descendant(
        of: find.byType(AppCard),
        matching: find.byType(SingleChildScrollView),
      ),
      const Offset(0, -4000),
    );
    await tester.pumpAndSettle();
    expect(tester.getTopLeft(find.text('privacy end')).dy, lessThan(640));
    expect(find.byType(FilledButton), findsNothing);
  });

  testWidgets('規約への同意画面に年齢確認を重複表示しない', (tester) async {
    var agreementAccepted = false;

    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: TermsContent(
            notice: 'Draft',
            onAgree: () => agreementAccepted = true,
          ),
        ),
      ),
    );

    final agreeButton = find.widgetWithText(
      FilledButton,
      AppLocalizations.of(tester.element(find.byType(TermsContent))).mockAgree,
    );
    expect(tester.widget<FilledButton>(agreeButton).onPressed, isNotNull);
    expect(find.byType(CheckboxListTile), findsNothing);
    await tester.tap(agreeButton);
    expect(agreementAccepted, isTrue);
  });
}
