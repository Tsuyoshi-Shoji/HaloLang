import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/features/setting/domain/contact_gateway.dart';
import 'package:halolang/features/setting/presentation/pages/contact_screen.dart';
import 'package:halolang/l10n/app_localizations.dart';

class _ContactGateway implements ContactGateway {
  final List<String> keys = [];
  final List<ContactSubmission> submissions = [];

  @override
  Future<void> submit(
    String idempotencyKey,
    ContactSubmission submission,
  ) async {
    keys.add(idempotencyKey);
    submissions.add(submission);
    if (keys.length == 1) throw ContactFailure.unavailable;
  }
}

void main() {
  testWidgets('受付確認に失敗したら入力を保持し、同じキーで再送する', (tester) async {
    final gateway = _ContactGateway();
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ja'),
        supportedLocales: AppLocalizations.supportedLocales,
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        home: ContactScreen(gateway: gateway),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byType(DropdownButtonFormField<ContactCategory>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('不具合').last);
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField).first, '問い合わせの本文');
    FocusManager.instance.primaryFocus?.unfocus();
    await tester.pumpAndSettle();
    final button = find.text('送信する').hitTestable();
    final scrollable = find
        .descendant(
          of: find.byType(ListView),
          matching: find.byType(Scrollable),
        )
        .first;
    await tester.scrollUntilVisible(button, 150, scrollable: scrollable);
    await tester.tap(button);
    await tester.pumpAndSettle();
    expect(find.text('問い合わせの本文'), findsOneWidget);
    expect(find.textContaining('同じ内容で再試行'), findsOneWidget);
    await tester.scrollUntilVisible(button, 150, scrollable: scrollable);
    await tester.tap(button);
    await tester.pumpAndSettle();
    expect(gateway.keys, hasLength(2));
    expect(gateway.keys[0], gateway.keys[1]);
    expect(gateway.submissions[1].message, '問い合わせの本文');
    expect(find.text('お問い合わせを受け付けました。'), findsOneWidget);
  });
}
