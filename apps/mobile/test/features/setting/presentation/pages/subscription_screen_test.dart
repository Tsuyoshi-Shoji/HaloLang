import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/app/mock/mock_options.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/setting/application/fetch_entitlement_use_case.dart';
import 'package:halolang/features/setting/domain/entitlement_repository.dart';
import 'package:halolang/features/setting/domain/store_subscriptions.dart';
import 'package:halolang/features/setting/presentation/pages/mock_subscription_screen.dart';
import 'package:halolang/features/setting/presentation/pages/subscription_screen.dart';
import 'package:halolang/l10n/app_localizations.dart';
import 'package:mocktail/mocktail.dart';

import '../../../../support/entitlement_test_support.dart';

class _Subscriptions extends Mock implements StoreSubscriptions {}

Future<void> _ensureVisible(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
}

Future<void> _withTargetPlatform(
  TargetPlatform platform,
  Future<void> Function() action,
) async {
  final previousPlatform = debugDefaultTargetPlatformOverride;
  debugDefaultTargetPlatformOverride = platform;
  try {
    await action();
  } finally {
    debugDefaultTargetPlatformOverride = previousPlatform;
  }
}

void _useTallViewport(WidgetTester tester) {
  tester.view.physicalSize = const Size(800, 1600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
}

void main() {
  setUpAll(() => registerFallbackValue(Plan.free));

  for (final (platform, managementUrl, refundUrl) in [
    (
      TargetPlatform.iOS,
      'https://apps.apple.com/account/subscriptions',
      'https://reportaproblem.apple.com/',
    ),
    (
      TargetPlatform.android,
      'https://play.google.com/store/account/subscriptions',
      'https://support.google.com/googleplay/answer/2479637',
    ),
  ]) {
    testWidgets('$platform ではストア案内のURLを表示し、利用者の操作後にだけ開く', (tester) async {
      await _withTargetPlatform(platform, () async {
        _useTallViewport(tester);
        final subscriptions = _Subscriptions();
        when(
          () => subscriptions.updates,
        ).thenAnswer((_) => const Stream.empty());
        when(
          () => subscriptions.loadOffers(),
        ).thenThrow(StoreSubscriptionFailure.salesPaused);
        when(() => subscriptions.restore()).thenAnswer((_) async {});
        final requests = <Uri>[];
        await tester.pumpWidget(
          MaterialApp(
            locale: const Locale('ja'),
            supportedLocales: AppLocalizations.supportedLocales,
            localizationsDelegates: AppLocalizations.localizationsDelegates,
            home: SubscriptionScreen(
              subscriptions: subscriptions,
              fetchEntitlement: testFetchEntitlement(Plan.standard),
              launchStoreUrl: (url) async {
                requests.add(url);
                return true;
              },
            ),
          ),
        );
        await tester.pumpAndSettle();
        final l10n = AppLocalizations.of(
          tester.element(find.byType(SubscriptionScreen)),
        );
        expect(find.text(l10n.subscriptionSalesPaused), findsOneWidget);
        expect(find.text(l10n.subscriptionDeletionNotice), findsOneWidget);
        expect(find.text(l10n.subscriptionRefundNotice), findsOneWidget);
        expect(
          find.text(l10n.subscriptionExternalDestination(managementUrl)),
          findsOneWidget,
        );
        expect(
          find.text(l10n.subscriptionExternalDestination(refundUrl)),
          findsOneWidget,
        );
        expect(requests, isEmpty);

        final manageButton = find.text(l10n.subscriptionManageInStore);
        await _ensureVisible(tester, manageButton);
        await tester.tap(manageButton);
        await tester.pumpAndSettle();
        expect(requests, [Uri.parse(managementUrl)]);

        final refundButton = find.text(l10n.subscriptionRequestRefund);
        await _ensureVisible(tester, refundButton);
        await tester.tap(refundButton);
        await tester.pumpAndSettle();
        expect(requests, [Uri.parse(managementUrl), Uri.parse(refundUrl)]);

        await _ensureVisible(tester, find.text(l10n.mockRestore));
        await tester.tap(find.text(l10n.mockRestore));
        verify(() => subscriptions.restore()).called(1);
      });
    });
  }

  testWidgets('外部リンクを開けないとき、ブラウザーでの手順を案内する', (tester) async {
    await _withTargetPlatform(TargetPlatform.iOS, () async {
      _useTallViewport(tester);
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
            launchStoreUrl: (_) async => false,
          ),
        ),
      );
      await tester.pumpAndSettle();
      final l10n = AppLocalizations.of(
        tester.element(find.byType(SubscriptionScreen)),
      );
      final manageButton = find.text(l10n.subscriptionManageInStore);
      await _ensureVisible(tester, manageButton);
      await tester.tap(manageButton);
      await tester.pumpAndSettle();
      expect(find.text(l10n.subscriptionStoreOpenFailed), findsOneWidget);
    });
  });

  testWidgets('外部リンク起動のプラットフォーム例外時もブラウザーでの手順を案内する', (tester) async {
    await _withTargetPlatform(TargetPlatform.android, () async {
      _useTallViewport(tester);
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
            launchStoreUrl: (_) async =>
                throw PlatformException(code: 'link_unavailable'),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final l10n = AppLocalizations.of(
        tester.element(find.byType(SubscriptionScreen)),
      );
      final refundButton = find.text(l10n.subscriptionRequestRefund);
      await _ensureVisible(tester, refundButton);
      await tester.tap(refundButton);
      await tester.pumpAndSettle();
      expect(find.text(l10n.subscriptionStoreOpenFailed), findsOneWidget);
    });
  });

  for (final plan in [Plan.free, Plan.standard, Plan.premium]) {
    testWidgets('販売停止中は $plan から詳細に進めるが購入も変更もできない', (tester) async {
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
            fetchEntitlement: testFetchEntitlement(plan),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(
        plan == Plan.premium
            ? find.text('詳細を見る').at(1)
            : find.text('詳細を見る').last,
      );
      await tester.pumpAndSettle();
      expect(find.text('プラン詳細'), findsOneWidget);
      expect(find.text('購入'), findsNothing);
      final l10n = await AppLocalizations.delegate.load(const Locale('ja'));
      expect(find.text(l10n.subscriptionChangePlan), findsNothing);
      verifyNever(() => subscriptions.changePlan(any()));
      verifyNever(() => subscriptions.buy(any()));
    });
  }
  testWidgets('無料体験のあるプラン詳細に体験後の月額と自動更新を表示する', (tester) async {
    final subscriptions = _Subscriptions();
    when(() => subscriptions.updates).thenAnswer((_) => const Stream.empty());
    when(() => subscriptions.loadOffers()).thenAnswer(
      (_) async => [(plan: Plan.premium, price: '€12.34', hasTrial: true)],
    );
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
    await tester.tap(find.text('詳細を見る').last);
    await tester.pumpAndSettle();
    final l10n = await AppLocalizations.delegate.load(const Locale('ja'));
    expect(find.text(l10n.subscriptionTrialNotice), findsOneWidget);
    expect(find.text(l10n.subscriptionMonthlyPrice('€12.34')), findsOneWidget);
    expect(find.text(l10n.mockRenewalNotice), findsOneWidget);
  });

  for (final (currentPlan, targetPlan) in [
    (Plan.free, Plan.premium),
    (Plan.standard, Plan.premium),
    (Plan.premium, Plan.standard),
  ]) {
    testWidgets('$currentPlan から $targetPlan への操作は保留中でなければストアに渡す', (
      tester,
    ) async {
      final subscriptions = _Subscriptions();
      when(() => subscriptions.updates).thenAnswer((_) => const Stream.empty());
      when(() => subscriptions.loadOffers()).thenAnswer(
        (_) async => [(plan: targetPlan, price: '¥1,480', hasTrial: false)],
      );
      when(() => subscriptions.buy(any())).thenAnswer((_) async {});
      when(() => subscriptions.changePlan(any())).thenAnswer((_) async {});
      await tester.pumpWidget(
        MaterialApp(
          locale: const Locale('ja'),
          supportedLocales: AppLocalizations.supportedLocales,
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          home: SubscriptionScreen(
            subscriptions: subscriptions,
            fetchEntitlement: testFetchEntitlement(currentPlan),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final l10n = await AppLocalizations.delegate.load(const Locale('ja'));
      final (actionLabel, otherLabel) = currentPlan == Plan.free
          ? (l10n.mockPurchase, l10n.subscriptionChangePlan)
          : (l10n.subscriptionChangePlan, l10n.mockPurchase);
      final details = find.text('詳細を見る');
      await tester.tap(
        targetPlan == Plan.premium ? details.last : details.at(1),
      );
      await tester.pumpAndSettle();
      expect(find.text(otherLabel), findsNothing);
      await tester.tap(find.text(actionLabel));
      await tester.pump();

      if (currentPlan == Plan.free) {
        verify(() => subscriptions.buy(targetPlan)).called(1);
        verifyNever(() => subscriptions.changePlan(any()));
      } else {
        verify(() => subscriptions.changePlan(targetPlan)).called(1);
        verifyNever(() => subscriptions.buy(any()));
      }
    });

    testWidgets('$currentPlan から $targetPlan の詳細表示中に保留通知を受けたら購入を開始しない', (
      tester,
    ) async {
      final updates = StreamController<SubscriptionUpdate>.broadcast();
      addTearDown(updates.close);
      final subscriptions = _Subscriptions();
      when(() => subscriptions.updates).thenAnswer((_) => updates.stream);
      when(() => subscriptions.loadOffers()).thenAnswer(
        (_) async => [(plan: targetPlan, price: '¥1,480', hasTrial: false)],
      );
      await tester.pumpWidget(
        MaterialApp(
          locale: const Locale('ja'),
          supportedLocales: AppLocalizations.supportedLocales,
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          home: SubscriptionScreen(
            subscriptions: subscriptions,
            fetchEntitlement: testFetchEntitlement(currentPlan),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final l10n = await AppLocalizations.delegate.load(const Locale('ja'));
      final actionLabel = currentPlan == Plan.free
          ? l10n.mockPurchase
          : l10n.subscriptionChangePlan;
      final details = find.text('詳細を見る');
      await tester.tap(
        targetPlan == Plan.premium ? details.last : details.at(1),
      );
      await tester.pumpAndSettle();
      expect(find.text(actionLabel), findsOneWidget);

      updates.add(SubscriptionUpdate.pending);
      await tester.pump();
      await tester.tap(find.text(actionLabel));
      await tester.pumpAndSettle();

      verifyNever(() => subscriptions.buy(any()));
      verifyNever(() => subscriptions.changePlan(any()));
    });
  }

  testWidgets('価格再取得に失敗したとき、古い価格と購入導線を表示しない', (tester) async {
    _useTallViewport(tester);
    final subscriptions = _Subscriptions();
    var firstLoad = true;
    when(() => subscriptions.updates).thenAnswer((_) => const Stream.empty());
    when(() => subscriptions.loadOffers()).thenAnswer((_) async {
      if (firstLoad) {
        firstLoad = false;
        return [(plan: Plan.standard, price: '€12.34', hasTrial: false)];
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
    await _ensureVisible(tester, retry);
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
      when(() => subscriptions.loadOffers()).thenAnswer(
        (_) async => [
          (plan: Plan.standard, price: storePrice, hasTrial: false),
        ],
      );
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
          l10n.subscriptionExternalDestination(
            'https://apps.apple.com/account/subscriptions',
          ),
          l10n.subscriptionExternalDestination(
            'https://reportaproblem.apple.com/',
          ),
          l10n.subscriptionExternalDestination(
            'https://play.google.com/store/account/subscriptions',
          ),
          l10n.subscriptionExternalDestination(
            'https://support.google.com/googleplay/answer/2479637',
          ),
        };
        expect(numericLabels.every(allowedNumericLabels.contains), isTrue);
      }
    });
  }

  testWidgets('販売停止中はプランを表示し、購入ではなく復元のみ選べる', (tester) async {
    _useTallViewport(tester);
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
      await _ensureVisible(tester, find.text(text));
      expect(find.text(l10n.mockPurchase), findsNothing);
    }
    await tester.tap(find.text(l10n.mockRestore));
    verify(() => subscriptions.restore()).called(1);
  });

  testWidgets('販売停止中に復元が失敗したとき、販売停止の表示を保ち失敗を案内する', (tester) async {
    _useTallViewport(tester);
    final subscriptions = _Subscriptions();
    when(() => subscriptions.updates).thenAnswer((_) => const Stream.empty());
    when(
      () => subscriptions.loadOffers(),
    ).thenThrow(StoreSubscriptionFailure.salesPaused);
    when(
      () => subscriptions.restore(),
    ).thenThrow(StoreSubscriptionFailure.unavailable);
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

    await _ensureVisible(tester, find.text(l10n.mockRestore));
    await tester.tap(find.text(l10n.mockRestore));
    await tester.pumpAndSettle();

    verify(() => subscriptions.restore()).called(1);
    expect(find.text(l10n.subscriptionSalesPaused), findsOneWidget);
    expect(find.text(l10n.chatServiceUnavailable), findsOneWidget);
    expect(find.text(l10n.subscriptionRestoreWaiting), findsNothing);
    expect(find.text(l10n.mockPurchase), findsNothing);
    verifyNever(() => subscriptions.buy(any()));
  });

  testWidgets('販売停止中に復元がサーバー検証されたとき、権利を再取得して契約状態を更新する', (tester) async {
    _useTallViewport(tester);
    final updates = StreamController<SubscriptionUpdate>.broadcast();
    addTearDown(updates.close);
    final subscriptions = _Subscriptions();
    when(() => subscriptions.updates).thenAnswer((_) => updates.stream);
    when(
      () => subscriptions.loadOffers(),
    ).thenThrow(StoreSubscriptionFailure.salesPaused);
    when(() => subscriptions.restore()).thenAnswer((_) async {});
    final entitlement = _MutableEntitlementRepository(Plan.free);
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ja'),
        supportedLocales: AppLocalizations.supportedLocales,
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        home: SubscriptionScreen(
          subscriptions: subscriptions,
          fetchEntitlement: FetchEntitlementUseCase(entitlement),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final l10n = AppLocalizations.of(
      tester.element(find.byType(SubscriptionScreen)),
    );

    await _ensureVisible(tester, find.text(l10n.mockRestore));
    await tester.tap(find.text(l10n.mockRestore));
    await tester.pumpAndSettle();
    expect(find.text(l10n.subscriptionRestoreWaiting), findsOneWidget);
    // 契約状態とプラン一覧の両方に Free が表示される。
    expect(find.text(l10n.mockFree), findsNWidgets(2));
    expect(find.text(l10n.mockStandard), findsOneWidget);

    entitlement.plan = Plan.standard;
    updates.add(SubscriptionUpdate.verified);
    await tester.pumpAndSettle();

    expect(find.text(l10n.subscriptionVerified), findsOneWidget);
    expect(find.text(l10n.subscriptionRestoreWaiting), findsNothing);
    expect(find.text(l10n.subscriptionSalesPaused), findsOneWidget);
    expect(find.text(l10n.mockPurchase), findsNothing);
    expect(find.text(l10n.mockFree), findsOneWidget);
    expect(find.text(l10n.mockStandard), findsNWidgets(2));
    verifyNever(() => subscriptions.buy(any()));
    verifyNever(() => subscriptions.changePlan(any()));
  });
}

class _MutableEntitlementRepository implements EntitlementRepository {
  _MutableEntitlementRepository(this.plan);

  Plan plan;

  @override
  Future<Result<Plan>> fetchPlan() async => Success(plan);
}
