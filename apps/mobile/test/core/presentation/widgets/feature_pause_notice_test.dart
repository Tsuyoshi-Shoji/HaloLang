import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/presentation/widgets/feature_pause_notice.dart';
import 'package:halolang/l10n/app_localizations.dart';

void main() {
  testWidgets('停止案内の表示中も他の操作を利用できる', (tester) async {
    var pressed = false;
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('en'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: Column(
            children: [
              FeaturePauseNotice(
                message: (l10n) => l10n.subscriptionSalesPaused,
              ),
              TextButton(
                onPressed: () => pressed = true,
                child: const Text('Restore'),
              ),
            ],
          ),
        ),
      ),
    );
    expect(
      find.text(
        'Paid plans are not on sale yet. You can still restore a previous purchase.',
      ),
      findsOneWidget,
    );
    await tester.tap(find.text('Restore'));
    expect(pressed, isTrue);
  });
}
