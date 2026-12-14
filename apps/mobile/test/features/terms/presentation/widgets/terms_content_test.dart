import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/features/terms/presentation/widgets/terms_content.dart';
import 'package:halolang/l10n/app_localizations.dart';

void main() {
  testWidgets('低い画面でも閲覧専用の文書領域は空き領域を使い全文をスクロールできる', (tester) async {
    tester.view.physicalSize = const Size(400, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: TermsContent(
          notice: 'notice',
          adultConfirmationLabel: 'adult',
          isAdultConfirmed: false,
          onAdultConfirmationChanged: (_) {},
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

  testWidgets('18歳以上を確認するまで同意できない', (tester) async {
    var isAdultConfirmed = false;
    var agreementAccepted = false;

    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: StatefulBuilder(
          builder: (context, setState) => Scaffold(
            body: TermsContent(
              notice: 'Draft',
              adultConfirmationLabel: AppLocalizations.of(
                context,
              ).termsAdultConfirmation,
              isAdultConfirmed: isAdultConfirmed,
              onAdultConfirmationChanged: (value) =>
                  setState(() => isAdultConfirmed = value),
              onAgree: () => agreementAccepted = true,
            ),
          ),
        ),
      ),
    );

    final agreeButton = find.widgetWithText(
      FilledButton,
      AppLocalizations.of(tester.element(find.byType(TermsContent))).mockAgree,
    );
    expect(tester.widget<FilledButton>(agreeButton).onPressed, isNull);

    await tester.tap(find.byType(CheckboxListTile));
    await tester.pump();

    expect(tester.widget<FilledButton>(agreeButton).onPressed, isNotNull);
    await tester.tap(agreeButton);
    expect(agreementAccepted, isTrue);
  });
}
