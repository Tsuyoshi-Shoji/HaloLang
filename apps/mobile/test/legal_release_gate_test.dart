import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/app/app.dart';
import 'package:halolang/l10n/app_localizations.dart';
import 'package:halolang/main.dart' as app;

void main() {
  testWidgets('未承認のリリース版では通常のアプリを起動せず理由を表示する', (tester) async {
    await tester.pumpWidget(app.buildStartupApp(releaseMode: true));
    await tester.pumpAndSettle();

    final context = tester.element(find.byType(Scaffold));
    expect(
      find.text(AppLocalizations.of(context).legalReleaseUnavailable),
      findsOneWidget,
    );
    expect(find.byType(App), findsNothing);
  });
}
