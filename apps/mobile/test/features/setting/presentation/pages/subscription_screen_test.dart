import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/app/mock/mock_options.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/setting/domain/store_subscriptions.dart';
import 'package:halolang/features/setting/presentation/pages/mock_subscription_screen.dart';
import 'package:halolang/features/setting/presentation/pages/subscription_screen.dart';
import 'package:halolang/l10n/app_localizations.dart';
import 'package:mocktail/mocktail.dart';

import '../../../../support/entitlement_test_support.dart';

class _Subscriptions extends Mock implements StoreSubscriptions {}

void main() {
  setUpAll(() => registerFallbackValue(Plan.free));
  testWidgets('販売停止中のプラン詳細には進めるが購入できない', (tester) async {
    final subscriptions = _Subscriptions();
    when(() => subscriptions.updates).thenAnswer((_) => const Stream.empty());
    when(
      () => subscriptions.loadOffers(),
    ).thenThrow(StoreSubscriptionFailure.salesPaused);
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ja'),
        supportedLocales: AppLocalizations.supportedLocales,
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        home: SubscriptionScreen(
          subscriptions: subscriptions,
          fetchEntitlement: testFetchEntitlement(Plan.free),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('詳細を見る').first);
    await tester.pumpAndSettle();
    expect(find.text('プラン詳細'), findsOneWidget);
    expect(find.text('購入する'), findsNothing);
    verifyNever(() => subscriptions.buy(any()));
  });

  testWidgets('価格再取得に失敗したとき、古い価格と購入導線を表示しない', (tester) async {
    final subscriptions = _Subscriptions();
    var firstLoad = true;
    when(() => subscriptions.updates).thenAnswer((_) => const Stream.empty());
    when(() => subscriptions.loadOffers()).thenAnswer((_) async {
      if (firstLoad) {
        firstLoad = false;
        return [(plan: Plan.standard, price: '€12.34')];
      }
      throw StoreSubscriptionFailure.unavailable;
    });
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ja'),
        supportedLocales: AppLocalizations.supportedLocales,
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        home: SubscriptionScreen(
          subscriptions: subscriptions,
          fetchEntitlement: testFetchEntitlement(Plan.free),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('€12.34'), findsOneWidget);
    final retry = find.text('再試行');
    await tester.scrollUntilVisible(retry, 150);
    await tester.ensureVisible(retry);
    await tester.pumpAndSettle();
    await tester.tap(retry);
    await tester.pumpAndSettle();
    expect(find.textContaining('€12.34'), findsNothing);
  });

  for (final locale in AppLocalizations.supportedLocales) {
    testWidgets('${locale.toLanguageTag()} の数値条件は料金とプラン内容に限る', (tester) async {
      tester.view.physicalSize = const Size(800, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final subscriptions = _Subscriptions();
      const storePrice = '€12.34';
      when(() => subscriptions.updates).thenAnswer((_) => const Stream.empty());
      when(
        () => subscriptions.loadOffers(),
      ).thenAnswer((_) async => [(plan: Plan.standard, price: storePrice)]);
      final l10n = await AppLocalizations.delegate.load(locale);
      final digits = RegExp(r'[0-9０-９]');
      expect(l10n.chatFreeMonthlyBudget, isNot(matches(digits)));
      for (final (screen, price) in [
        (
          SubscriptionScreen(
            subscriptions: subscriptions,
            fetchEntitlement: testFetchEntitlement(Plan.free),
          ),
          l10n.subscriptionMonthlyPrice(storePrice),
        ),
        (
          const MockPlanDetailScreen(plan: MockPlan.standard),
          l10n.mockStandardPrice,
        ),
        (
          const MockPlanDetailScreen(plan: MockPlan.premium),
          l10n.mockPremiumPrice,
        ),
      ]) {
        await tester.pumpWidget(
          MaterialApp(
            locale: locale,
            supportedLocales: AppLocalizations.supportedLocales,
            localizationsDelegates: AppLocalizations.localizationsDelegates,
            home: screen,
          ),
        );
        await tester.pumpAndSettle();
        expect(find.text(price), findsOneWidget);
        final numericLabels = tester
            .widgetList<Text>(find.byType(Text))
            .map((text) => text.data ?? '')
            .where(digits.hasMatch)
            .toList();
        expect(numericLabels, contains(price));
        final allowedNumericLabels = {
          price,
          l10n.mockStandardDescription,
          l10n.mockStandardFeatures,
          l10n.mockPremiumDescription,
          l10n.mockPremiumFeatures,
        };
        expect(numericLabels.every(allowedNumericLabels.contains), isTrue);
      }
    });
  }

  testWidgets('販売停止中はプランを表示し、購入ではなく復元のみ選べる', (tester) async {
    final subscriptions = _Subscriptions();
    when(() => subscriptions.updates).thenAnswer((_) => const Stream.empty());
    when(
      () => subscriptions.loadOffers(),
    ).thenThrow(StoreSubscriptionFailure.salesPaused);
    when(() => subscriptions.restore()).thenAnswer((_) async {});
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ja'),
        supportedLocales: AppLocalizations.supportedLocales,
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        home: SubscriptionScreen(
          subscriptions: subscriptions,
          fetchEntitlement: testFetchEntitlement(Plan.free),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final l10n = AppLocalizations.of(
      tester.element(find.byType(SubscriptionScreen)),
    );
    expect(find.text(l10n.subscriptionSalesPaused), findsOneWidget);
    for (final text in [
      l10n.mockStandard,
      l10n.mockPremium,
      l10n.mockRestore,
    ]) {
      await tester.scrollUntilVisible(find.text(text), 120);
      expect(find.text(l10n.mockPurchase), findsNothing);
    }
    await tester.tap(find.text(l10n.mockRestore));
    verify(() => subscriptions.restore()).called(1);
  });
}
