import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/features/setting/data/dio_store_subscriptions.dart';
import 'package:halolang/features/setting/domain/pending_plan_change_store.dart';
import 'package:halolang/features/setting/domain/store_subscriptions.dart';
import 'package:in_app_purchase/in_app_purchase.dart';
import 'package:in_app_purchase_android/billing_client_wrappers.dart';
import 'package:in_app_purchase_android/in_app_purchase_android.dart';
import 'package:in_app_purchase_storekit/in_app_purchase_storekit.dart';
import 'package:in_app_purchase_storekit/store_kit_2_wrappers.dart';
import 'package:mocktail/mocktail.dart';

class _Api extends Mock implements ApiClient {}

class _Store extends Mock implements InAppPurchase {}

class _Product extends Mock implements SK2Product {}

class _AppStoreProduct extends Mock implements AppStoreProduct2Details {}

class _AndroidAddition extends Mock
    implements InAppPurchaseAndroidPlatformAddition {}

class _GooglePurchase extends Mock implements GooglePlayPurchaseDetails {}

class _VerificationData extends Mock implements PurchaseVerificationData {}

class _PendingChangeStore implements PendingPlanChangeStore {
  String? value;
  Object? readError;
  Object? deleteError;
  int? failOnWriteNumber;
  var _writeCount = 0;

  @override
  Future<String?> read() async {
    if (readError != null) throw readError!;
    return value;
  }

  @override
  Future<void> write(String value) async {
    if (++_writeCount == failOnWriteNumber) {
      throw StateError('secure storage write failed');
    }
    this.value = value;
  }

  @override
  Future<void> delete() async {
    if (deleteError != null) throw deleteError!;
    value = null;
  }
}

ProductDetails _appleProduct(
  String id,
  SK2SubscriptionPeriodUnit unit, {
  List<SK2SubscriptionOffer> offers = const [],
  String groupId = 'group',
}) {
  final product = _Product();
  when(() => product.type).thenReturn(SK2ProductType.autoRenewable);
  when(() => product.subscription).thenReturn(
    SK2SubscriptionInfo(
      subscriptionGroupID: groupId,
      promotionalOffers: offers,
      subscriptionPeriod: SK2SubscriptionPeriod(value: 1, unit: unit),
    ),
  );
  final details = _AppStoreProduct();
  when(() => details.id).thenReturn(id);
  when(() => details.price).thenReturn('€12.34');
  when(() => details.sk2Product).thenReturn(product);
  return details;
}

List<ProductDetails> _googleProducts(String id, List<String> periods) =>
    GooglePlayProductDetails.fromProductDetails(
      ProductDetailsWrapper(
        description: '',
        name: id,
        title: id,
        productId: id,
        productType: ProductType.subs,
        subscriptionOfferDetails: [
          for (final period in periods)
            SubscriptionOfferDetailsWrapper(
              basePlanId: period,
              offerTags: const [],
              offerIdToken: period,
              pricingPhases: [
                PricingPhaseWrapper(
                  billingCycleCount: 0,
                  billingPeriod: period,
                  formattedPrice: period == 'P1M' ? '€12.34' : '€123.40',
                  priceAmountMicros: period == 'P1M' ? 12340000 : 123400000,
                  priceCurrencyCode: 'EUR',
                  recurrenceMode: RecurrenceMode.infiniteRecurring,
                ),
              ],
            ),
        ],
      ),
    );

List<ProductDetails> _googleTrialProducts(
  String id, {
  String trialPeriod = 'P3D',
  int renewalMicros = 12340000,
  RecurrenceMode trialMode = RecurrenceMode.finiteRecurring,
}) {
  const monthly = PricingPhaseWrapper(
    billingCycleCount: 0,
    billingPeriod: 'P1M',
    formattedPrice: '€12.34',
    priceAmountMicros: 12340000,
    priceCurrencyCode: 'EUR',
    recurrenceMode: RecurrenceMode.infiniteRecurring,
  );
  return GooglePlayProductDetails.fromProductDetails(
    ProductDetailsWrapper(
      description: '',
      name: id,
      title: id,
      productId: id,
      productType: ProductType.subs,
      subscriptionOfferDetails: [
        const SubscriptionOfferDetailsWrapper(
          basePlanId: 'monthly',
          offerTags: [],
          offerIdToken: 'base',
          pricingPhases: [monthly],
        ),
        SubscriptionOfferDetailsWrapper(
          basePlanId: 'monthly',
          offerId: 'trial',
          offerTags: const [],
          offerIdToken: 'trial-token',
          pricingPhases: [
            PricingPhaseWrapper(
              billingCycleCount: trialMode == RecurrenceMode.finiteRecurring
                  ? 1
                  : 0,
              billingPeriod: trialPeriod,
              formattedPrice: '€0.00',
              priceAmountMicros: 0,
              priceCurrencyCode: 'EUR',
              recurrenceMode: trialMode,
            ),
            PricingPhaseWrapper(
              billingCycleCount: 0,
              billingPeriod: 'P1M',
              formattedPrice: '€12.34',
              priceAmountMicros: renewalMicros,
              priceCurrencyCode: 'EUR',
              recurrenceMode: RecurrenceMode.infiniteRecurring,
            ),
          ],
        ),
      ],
    ),
  );
}

void main() {
  test('課金SDKなしで認証済みの利用権を照会し、失敗時に無料扱いしない', () async {
    final api = _Api();
    final repository = DioEntitlementRepository(api);
    const path = '/v1/billing/entitlement';
    for (final (status, code) in [
      (200, 'free'),
      (200, 'invalid'),
      (503, 'free'),
    ]) {
      when(() => api.request('GET', path)).thenAnswer(
        (_) async => Response<Object?>(
          requestOptions: RequestOptions(path: path),
          statusCode: status,
          data: {'plan': code},
        ),
      );
      final result = await repository.fetchPlan();
      if (status == 200 && code == 'free') {
        expect((result as Success<Plan>).value, Plan.free);
      } else {
        expect(result, isA<Failure<Plan>>());
      }
    }
    when(() => api.request('GET', path)).thenThrow(ApiAuthFailure.expired);
    expect(await repository.fetchPlan(), isA<Failure<Plan>>());
  });

  setUpAll(() {
    registerFallbackValue(
      PurchaseParam(productDetails: _googleTrialProducts('p').first),
    );
  });

  for (final isApple in [true, false]) {
    final platform = isApple ? 'apple' : 'google';
    test('$platform の返した通常月額商品だけを、その現地価格で表示する', () async {
      final api = _Api();
      final store = _Store();
      when(() => store.purchaseStream).thenAnswer((_) => const Stream.empty());
      when(() => store.isAvailable()).thenAnswer((_) async => true);
      when(
        () => api.request(
          'GET',
          '/v1/billing/catalog',
          query: {'store': platform},
        ),
      ).thenAnswer(
        (_) async => Response<Object?>(
          requestOptions: RequestOptions(path: '/v1/billing/catalog'),
          statusCode: 200,
          data: {
            'salesOpen': true,
            'accountBinding': 'owner',
            'products': {'standard': 's', 'premium': 'p'},
          },
        ),
      );
      final products = [
        if (isApple) ...[
          _appleProduct('s', SK2SubscriptionPeriodUnit.month),
          _appleProduct('p', SK2SubscriptionPeriodUnit.year),
        ] else ...[
          ..._googleProducts('s', ['P1Y', 'P1M']),
          ..._googleProducts('p', ['P1Y']),
        ],
      ];
      when(() => store.queryProductDetails({'s', 'p'})).thenAnswer(
        (_) async => ProductDetailsResponse(
          productDetails: products,
          notFoundIDs: const [],
        ),
      );
      final subscriptions = DioStoreSubscriptions(
        api,
        store,
        isApple: isApple,
        supportsCommercialCalls: true,
        pendingPlanChangeStore: _PendingChangeStore(),
      );
      addTearDown(subscriptions.dispose);
      expect(await subscriptions.loadOffers(), [
        (plan: Plan.standard, price: '€12.34', hasTrial: false),
      ]);
    });
  }

  test('Google の3日無料体験は通常月額を表示し、体験オファーで購入する', () async {
    final api = _Api();
    final store = _Store();
    when(() => store.purchaseStream).thenAnswer((_) => const Stream.empty());
    when(() => store.isAvailable()).thenAnswer((_) async => true);
    when(
      () =>
          api.request('GET', '/v1/billing/catalog', query: {'store': 'google'}),
    ).thenAnswer(
      (_) async => Response<Object?>(
        requestOptions: RequestOptions(path: '/v1/billing/catalog'),
        statusCode: 200,
        data: {
          'salesOpen': true,
          'accountBinding': 'owner',
          'products': {'standard': 's', 'premium': 'p'},
        },
      ),
    );
    when(() => api.request('GET', '/v1/billing/entitlement')).thenAnswer(
      (_) async => Response<Object?>(
        requestOptions: RequestOptions(path: '/v1/billing/entitlement'),
        statusCode: 200,
        data: {'plan': 'free'},
      ),
    );
    var products = _googleTrialProducts('p');
    when(() => store.queryProductDetails(any())).thenAnswer(
      (_) async => ProductDetailsResponse(
        productDetails: products,
        notFoundIDs: const [],
      ),
    );
    when(
      () => store.buyNonConsumable(purchaseParam: any(named: 'purchaseParam')),
    ).thenAnswer((_) async => true);
    final subscriptions = DioStoreSubscriptions(
      api,
      store,
      isApple: false,
      supportsCommercialCalls: true,
      pendingPlanChangeStore: _PendingChangeStore(),
    );
    addTearDown(subscriptions.dispose);

    expect(await subscriptions.loadOffers(), [
      (plan: Plan.premium, price: '€12.34', hasTrial: true),
    ]);
    await subscriptions.buy(Plan.premium);
    final param =
        verify(
              () => store.buyNonConsumable(
                purchaseParam: captureAny(named: 'purchaseParam'),
              ),
            ).captured.single
            as PurchaseParam;
    expect(
      (param.productDetails as GooglePlayProductDetails).offerToken,
      'trial-token',
    );

    products = _googleTrialProducts('p', trialPeriod: 'P7D');
    await expectLater(
      subscriptions.buy(Plan.premium),
      throwsA(StoreSubscriptionFailure.unavailable),
    );
    verifyNever(
      () => store.buyNonConsumable(purchaseParam: any(named: 'purchaseParam')),
    );
    expect(await subscriptions.loadOffers(), [
      (plan: Plan.premium, price: '€12.34', hasTrial: false),
    ]);
    products = _googleTrialProducts('p', renewalMicros: 9990000);
    expect(await subscriptions.loadOffers(), [
      (plan: Plan.premium, price: '€12.34', hasTrial: false),
    ]);
    products = _googleTrialProducts(
      'p',
      trialMode: RecurrenceMode.nonRecurring,
    );
    expect(await subscriptions.loadOffers(), [
      (plan: Plan.premium, price: '€12.34', hasTrial: true),
    ]);
  });

  test('Apple の無料体験は3日間の Premium だけを案内する', () async {
    final api = _Api();
    final store = _Store();
    when(() => store.purchaseStream).thenAnswer((_) => const Stream.empty());
    when(() => store.isAvailable()).thenAnswer((_) async => true);
    when(
      () =>
          api.request('GET', '/v1/billing/catalog', query: {'store': 'apple'}),
    ).thenAnswer(
      (_) async => Response<Object?>(
        requestOptions: RequestOptions(path: '/v1/billing/catalog'),
        statusCode: 200,
        data: {
          'salesOpen': true,
          'accountBinding': 'owner',
          'products': {'standard': 's', 'premium': 'p'},
        },
      ),
    );
    final trial = SK2SubscriptionOffer(
      price: 0,
      type: SK2SubscriptionOfferType.introductory,
      period: const SK2SubscriptionPeriod(
        value: 3,
        unit: SK2SubscriptionPeriodUnit.day,
      ),
      periodCount: 1,
      paymentMode: SK2SubscriptionOfferPaymentMode.freeTrial,
    );
    when(() => store.queryProductDetails({'s', 'p'})).thenAnswer(
      (_) async => ProductDetailsResponse(
        productDetails: [
          _appleProduct('s', SK2SubscriptionPeriodUnit.month, offers: [trial]),
          _appleProduct('p', SK2SubscriptionPeriodUnit.month, offers: [trial]),
        ],
        notFoundIDs: const [],
      ),
    );
    final subscriptions = DioStoreSubscriptions(
      api,
      store,
      isApple: true,
      supportsCommercialCalls: true,
      pendingPlanChangeStore: _PendingChangeStore(),
    );
    addTearDown(subscriptions.dispose);
    expect(await subscriptions.loadOffers(), [
      (plan: Plan.premium, price: '€12.34', hasTrial: true),
    ]);
  });

  for (final (label, supported, catalog) in [
    ('販売停止中', true, {'salesOpen': false, 'accountBinding': 'owner'}),
    (
      '販売状態のない旧 API',
      true,
      {
        'accountBinding': 'owner',
        'products': {'standard': 's', 'premium': 'p'},
      },
    ),
    (
      '販売開始後も商用通話非対応のアプリ',
      false,
      {
        'salesOpen': true,
        'accountBinding': 'owner',
        'products': {'standard': 's', 'premium': 'p'},
      },
    ),
  ]) {
    for (final storeName in ['apple', 'google']) {
      test('$storeName で $label のとき、購入を開始せず本人の復元はストアへ渡す', () async {
        final api = _Api();
        final store = _Store();
        when(
          () => store.purchaseStream,
        ).thenAnswer((_) => const Stream.empty());
        when(
          () => api.request(
            'GET',
            '/v1/billing/catalog',
            query: {'store': storeName},
          ),
        ).thenAnswer(
          (_) async => Response<Object?>(
            requestOptions: RequestOptions(path: '/v1/billing/catalog'),
            statusCode: 200,
            data: catalog,
          ),
        );
        final subscriptions = DioStoreSubscriptions(
          api,
          store,
          isApple: storeName == 'apple',
          supportsCommercialCalls: supported,
          pendingPlanChangeStore: _PendingChangeStore(),
        );
        addTearDown(subscriptions.dispose);
        await expectLater(
          subscriptions.loadOffers(),
          throwsA(StoreSubscriptionFailure.salesPaused),
        );
        await expectLater(
          subscriptions.buy(Plan.standard),
          throwsA(StoreSubscriptionFailure.salesPaused),
        );
        verifyNever(() => store.isAvailable());
        when(() => store.isAvailable()).thenAnswer((_) async => true);
        when(
          () => store.restorePurchases(applicationUserName: 'owner'),
        ).thenAnswer((_) async {});
        await subscriptions.restore();
        verify(
          () => store.restorePurchases(applicationUserName: 'owner'),
        ).called(1);
      });
    }
  }

  test('商用通話非対応の配布版では、販売開始の応答でもプラン変更を API とストアへ渡さない', () async {
    final api = _Api();
    final store = _Store();
    when(() => store.purchaseStream).thenAnswer((_) => const Stream.empty());
    final subscriptions = DioStoreSubscriptions(
      api,
      store,
      isApple: false,
      supportsCommercialCalls: false,
      pendingPlanChangeStore: _PendingChangeStore(),
    );
    addTearDown(subscriptions.dispose);

    for (final target in [Plan.standard, Plan.premium]) {
      await expectLater(
        subscriptions.changePlan(target),
        throwsA(StoreSubscriptionFailure.unavailable),
      );
    }
    verifyNever(
      () => api.request(
        any(),
        any(),
        query: any(named: 'query'),
        data: any(named: 'data'),
        idempotencyKey: any(named: 'idempotencyKey'),
      ),
    );
    verifyNever(
      () => store.buyNonConsumable(purchaseParam: any(named: 'purchaseParam')),
    );
  });

  for (final (label, catalogStatus, storeAvailable) in [
    ('販売状態を取得できない', 503, true),
    ('ストアを利用できない', 200, false),
  ]) {
    test('$label とき、復元をストアへ渡さず利用不可を返す', () async {
      final api = _Api();
      final store = _Store();
      when(() => store.purchaseStream).thenAnswer((_) => const Stream.empty());
      when(
        () => api.request(
          'GET',
          '/v1/billing/catalog',
          query: {'store': 'google'},
        ),
      ).thenAnswer(
        (_) async => Response<Object?>(
          requestOptions: RequestOptions(path: '/v1/billing/catalog'),
          statusCode: catalogStatus,
          data: {'salesOpen': false, 'accountBinding': 'owner'},
        ),
      );
      when(() => store.isAvailable()).thenAnswer((_) async => storeAvailable);
      final subscriptions = DioStoreSubscriptions(
        api,
        store,
        isApple: false,
        supportsCommercialCalls: false,
        pendingPlanChangeStore: _PendingChangeStore(),
      );
      addTearDown(subscriptions.dispose);

      await expectLater(
        subscriptions.restore(),
        throwsA(StoreSubscriptionFailure.unavailable),
      );
      verifyNever(
        () => store.restorePurchases(
          applicationUserName: any(named: 'applicationUserName'),
        ),
      );
    });
  }

  test('ストアの購入通知だけでは完了せず、サーバー検証後だけ StoreKit を完了する', () async {
    final api = _Api();
    final store = _Store();
    final stream = StreamController<List<PurchaseDetails>>();
    when(() => store.purchaseStream).thenAnswer((_) => stream.stream);
    final purchase = PurchaseDetails(
      purchaseID: '12345',
      productID: 'configured-product',
      verificationData: PurchaseVerificationData(
        localVerificationData: '',
        serverVerificationData: '',
        source: 'app_store',
      ),
      transactionDate: null,
      status: PurchaseStatus.purchased,
    )..pendingCompletePurchase = true;
    when(() => store.completePurchase(purchase)).thenAnswer((_) async {});
    var status = 403;
    when(
      () => api.request(
        'POST',
        '/v1/billing/purchases',
        data: any(named: 'data'),
      ),
    ).thenAnswer(
      (_) async => Response<Object?>(
        requestOptions: RequestOptions(path: '/v1/billing/purchases'),
        statusCode: status,
      ),
    );
    final subscriptions = DioStoreSubscriptions(
      api,
      store,
      isApple: true,
      supportsCommercialCalls: false,
      pendingPlanChangeStore: _PendingChangeStore(),
    );
    addTearDown(() async {
      await subscriptions.dispose();
      await stream.close();
    });

    final rejected = subscriptions.updates.first;
    stream.add([purchase]);
    expect(await rejected, SubscriptionUpdate.unverified);
    verifyNever(() => store.completePurchase(purchase));
    status = 204;
    final verified = subscriptions.updates.first;
    stream.add([purchase]);
    expect(await verified, SubscriptionUpdate.verified);
    verify(() => store.completePurchase(purchase)).called(1);
  });

  test('Google Play はサーバー検証と acknowledge 後に二重 acknowledge しない', () async {
    final api = _Api();
    final store = _Store();
    final stream = StreamController<List<PurchaseDetails>>();
    when(() => store.purchaseStream).thenAnswer((_) => stream.stream);
    final purchase = PurchaseDetails(
      purchaseID: null,
      productID: 'configured-product',
      verificationData: PurchaseVerificationData(
        localVerificationData: '',
        serverVerificationData: 'opaque-purchase-token',
        source: 'google_play',
      ),
      transactionDate: null,
      status: PurchaseStatus.purchased,
    )..pendingCompletePurchase = true;
    when(() => store.completePurchase(purchase)).thenAnswer((_) async {});
    var status = 503;
    when(
      () => api.request(
        'POST',
        '/v1/billing/purchases',
        data: any(named: 'data'),
      ),
    ).thenAnswer(
      (_) async => Response<Object?>(
        requestOptions: RequestOptions(path: '/v1/billing/purchases'),
        statusCode: status,
      ),
    );
    final subscriptions = DioStoreSubscriptions(
      api,
      store,
      isApple: false,
      supportsCommercialCalls: false,
      pendingPlanChangeStore: _PendingChangeStore(),
    );
    addTearDown(() async {
      await subscriptions.dispose();
      await stream.close();
    });

    final unavailable = subscriptions.updates.first;
    stream.add([purchase]);
    expect(await unavailable, SubscriptionUpdate.unavailable);
    verifyNever(() => store.completePurchase(purchase));

    status = 204;
    final verified = subscriptions.updates.first;
    stream.add([purchase]);
    expect(await verified, SubscriptionUpdate.verified);
    verify(
      () => api.request(
        'POST',
        '/v1/billing/purchases',
        data: {'store': 'google', 'reference': 'opaque-purchase-token'},
      ),
    ).called(2);
    verifyNever(() => store.completePurchase(purchase));
  });

  for (final (status, update) in [
    (PurchaseStatus.pending, SubscriptionUpdate.pending),
    (PurchaseStatus.canceled, SubscriptionUpdate.canceled),
    (PurchaseStatus.error, SubscriptionUpdate.unavailable),
  ]) {
    test('$status の購入はサーバー検証や完了処理をせず状態を通知する', () async {
      final api = _Api();
      final store = _Store();
      final stream = StreamController<List<PurchaseDetails>>();
      when(() => store.purchaseStream).thenAnswer((_) => stream.stream);
      final subscriptions = DioStoreSubscriptions(
        api,
        store,
        isApple: true,
        supportsCommercialCalls: false,
        pendingPlanChangeStore: _PendingChangeStore(),
      );
      addTearDown(() async {
        await subscriptions.dispose();
        await stream.close();
      });
      final result = subscriptions.updates.first;
      final purchase = PurchaseDetails(
        purchaseID: '12345',
        productID: 'configured-product',
        verificationData: PurchaseVerificationData(
          localVerificationData: '',
          serverVerificationData: '',
          source: 'app_store',
        ),
        transactionDate: null,
        status: status,
      )..pendingCompletePurchase = true;
      stream.add([purchase]);
      expect(await result, update);
      verifyNever(
        () => api.request(
          'POST',
          '/v1/billing/purchases',
          data: any(named: 'data'),
        ),
      );
      verifyNever(() => store.completePurchase(purchase));
    });
  }

  test('Google Play の変更で現行購入を結び、方向別の変更方式を選ぶ', () async {
    for (final (currentPlan, targetPlan, replacementMode) in [
      (Plan.standard, Plan.premium, ReplacementMode.chargeProratedPrice),
      (Plan.premium, Plan.standard, ReplacementMode.deferred),
    ]) {
      final api = _Api();
      final store = _Store();
      final stream = StreamController<List<PurchaseDetails>>();
      when(() => store.purchaseStream).thenAnswer((_) => stream.stream);
      when(() => store.isAvailable()).thenAnswer((_) async => true);
      final products = [
        ..._googleProducts('standard-product', ['P1M']),
        ..._googleProducts('premium-product', ['P1M']),
      ];
      when(
        () =>
            store.queryProductDetails({'standard-product', 'premium-product'}),
      ).thenAnswer(
        (_) async => ProductDetailsResponse(
          productDetails: products,
          notFoundIDs: const [],
        ),
      );
      var intentStatus = 'issued';
      var intentExpiresAtMs = DateTime.now()
          .add(const Duration(minutes: 5))
          .millisecondsSinceEpoch;
      var entitlementPlan = currentPlan;
      var accountBinding = 'owner';
      final pendingChangeStore = _PendingChangeStore();
      var catalogRequestCount = 0;
      final changePlanCatalogStarted = Completer<void>();
      final continueChangePlanCatalog = Completer<void>();
      when(
        () => api.request(
          'GET',
          '/v1/billing/catalog',
          query: {'store': 'google'},
        ),
      ).thenAnswer((_) async {
        catalogRequestCount++;
        if (catalogRequestCount == 2) {
          changePlanCatalogStarted.complete();
          await continueChangePlanCatalog.future;
        }
        return Response<Object?>(
          requestOptions: RequestOptions(path: '/v1/billing/catalog'),
          statusCode: 200,
          data: {
            'salesOpen': true,
            'accountBinding': accountBinding,
            'products': {
              'standard': 'standard-product',
              'premium': 'premium-product',
            },
          },
        );
      });
      when(() => api.request('GET', '/v1/billing/entitlement')).thenAnswer(
        (_) async => Response<Object?>(
          requestOptions: RequestOptions(path: '/v1/billing/entitlement'),
          statusCode: 200,
          data: {
            'store': 'google',
            'plan': entitlementPlan.name,
            'entitled': true,
            'nextChange': {'status': 'none'},
          },
        ),
      );
      when(
        () => api.request(
          'POST',
          '/v1/billing/plan-change-intents',
          data: {'targetPlan': targetPlan.name},
          idempotencyKey: any(named: 'idempotencyKey'),
        ),
      ).thenAnswer(
        (_) async => Response<Object?>(
          requestOptions: RequestOptions(
            path: '/v1/billing/plan-change-intents',
          ),
          statusCode: 200,
          data: {
            'intentId': 'i' * 43,
            'status': intentStatus,
            'expiresAtMs': intentExpiresAtMs,
          },
        ),
      );
      when(
        () => api.request(
          'POST',
          '/v1/billing/plan-change-intents/awaiting-store',
          data: {'intentId': 'i' * 43},
        ),
      ).thenAnswer(
        (_) async => Response<Object?>(
          requestOptions: RequestOptions(
            path: '/v1/billing/plan-change-intents/awaiting-store',
          ),
          statusCode: 204,
        ),
      );
      final oldPurchase = _GooglePurchase();
      final verificationData = _VerificationData();
      when(() => oldPurchase.productID).thenReturn(
        currentPlan == Plan.standard ? 'standard-product' : 'premium-product',
      );
      when(() => oldPurchase.status).thenReturn(PurchaseStatus.purchased);
      when(() => oldPurchase.verificationData).thenReturn(verificationData);
      when(
        () => verificationData.serverVerificationData,
      ).thenReturn('old-token');
      final addition = _AndroidAddition();
      when(
        () => addition.queryPastPurchases(applicationUserName: 'owner'),
      ).thenAnswer(
        (_) async => QueryPurchaseDetailsResponse(pastPurchases: [oldPurchase]),
      );
      when(
        () => store.getPlatformAddition<InAppPurchaseAndroidPlatformAddition>(),
      ).thenReturn(addition);
      when(
        () =>
            store.buyNonConsumable(purchaseParam: any(named: 'purchaseParam')),
      ).thenAnswer((_) async => true);
      when(
        () => store.restorePurchases(applicationUserName: 'owner'),
      ).thenAnswer((_) async {});

      final subscriptions = DioStoreSubscriptions(
        api,
        store,
        isApple: false,
        supportsCommercialCalls: true,
        pendingPlanChangeStore: pendingChangeStore,
      );
      addTearDown(subscriptions.dispose);
      addTearDown(stream.close);
      await subscriptions.loadOffers();
      final changePlanRequest = subscriptions.changePlan(targetPlan);
      await changePlanCatalogStarted.future;
      await expectLater(
        subscriptions.buy(targetPlan),
        throwsA(StoreSubscriptionFailure.unavailable),
      );
      await subscriptions.restore();
      continueChangePlanCatalog.complete();
      await changePlanRequest;
      final persistedIntent =
          jsonDecode(pendingChangeStore.value!) as Map<String, dynamic>;
      expect(persistedIntent['intentId'], 'i' * 43);
      expect(persistedIntent['idempotencyKey'], isA<String>());
      expect(persistedIntent['binding'], 'owner');
      expect(persistedIntent['storeOutcomeUnknown'], isTrue);
      expect(pendingChangeStore.value, isNot(contains('old-token')));
      expect(
        pendingChangeStore.value,
        isNot(contains('serverVerificationData')),
      );
      entitlementPlan = Plan.free;
      await expectLater(
        subscriptions.buy(targetPlan),
        throwsA(StoreSubscriptionFailure.unavailable),
      );
      entitlementPlan = currentPlan;
      await expectLater(
        subscriptions.changePlan(targetPlan),
        throwsA(StoreSubscriptionFailure.unavailable),
      );
      await expectLater(
        subscriptions.changePlan(currentPlan),
        throwsA(StoreSubscriptionFailure.unavailable),
      );
      final canceledUpdate = subscriptions.updates.firstWhere(
        (update) => update == SubscriptionUpdate.canceled,
      );
      stream.add([
        PurchaseDetails(
          purchaseID: null,
          productID: targetPlan == Plan.premium
              ? 'premium-product'
              : 'standard-product',
          verificationData: PurchaseVerificationData(
            localVerificationData: '',
            serverVerificationData: '',
            source: 'google_play',
          ),
          transactionDate: null,
          status: PurchaseStatus.canceled,
        ),
      ]);
      await canceledUpdate;
      final canceledState =
          jsonDecode(pendingChangeStore.value!) as Map<String, dynamic>;
      expect(canceledState['storeOutcomeUnknown'], isTrue);
      intentStatus = 'awaiting_store';
      await expectLater(
        subscriptions.changePlan(targetPlan),
        throwsA(StoreSubscriptionFailure.unavailable),
      );

      final restoredStore = _Store();
      when(
        () => restoredStore.purchaseStream,
      ).thenAnswer((_) => const Stream.empty());
      final restoredSubscriptions = DioStoreSubscriptions(
        api,
        restoredStore,
        isApple: false,
        supportsCommercialCalls: true,
        pendingPlanChangeStore: pendingChangeStore,
      );
      addTearDown(restoredSubscriptions.dispose);
      accountBinding = 'different-device';
      await expectLater(
        restoredSubscriptions.changePlan(targetPlan),
        throwsA(StoreSubscriptionFailure.unavailable),
      );
      expect(pendingChangeStore.value, isNotNull);
      accountBinding = 'owner';
      intentStatus = 'reconcile_required';
      intentExpiresAtMs = DateTime.now()
          .subtract(const Duration(seconds: 1))
          .millisecondsSinceEpoch;
      await expectLater(
        restoredSubscriptions.changePlan(targetPlan),
        throwsA(StoreSubscriptionFailure.unavailable),
      );
      intentStatus = 'completed';
      entitlementPlan = targetPlan;
      pendingChangeStore.deleteError = StateError(
        'secure storage delete failed',
      );
      await expectLater(
        restoredSubscriptions.changePlan(targetPlan),
        throwsA(StoreSubscriptionFailure.unavailable),
      );
      expect(pendingChangeStore.value, isNotNull);
      pendingChangeStore.deleteError = null;
      await restoredSubscriptions.changePlan(targetPlan);
      expect(pendingChangeStore.value, isNull);
      verifyNever(
        () => restoredStore.buyNonConsumable(
          purchaseParam: any(named: 'purchaseParam'),
        ),
      );

      final purchaseParams = verify(
        () => store.buyNonConsumable(
          purchaseParam: captureAny(named: 'purchaseParam'),
        ),
      ).captured;
      expect(purchaseParams, hasLength(1));
      final captured = purchaseParams.last as GooglePlayPurchaseParam;
      expect(
        captured.changeSubscriptionParam?.oldPurchaseDetails,
        same(oldPurchase),
      );
      expect(
        captured.changeSubscriptionParam?.replacementMode,
        replacementMode,
      );
      final idempotencyKeys = verify(
        () => api.request(
          'POST',
          '/v1/billing/plan-change-intents',
          data: {'targetPlan': targetPlan.name},
          idempotencyKey: captureAny(named: 'idempotencyKey'),
        ),
      ).captured.cast<String>();
      expect(idempotencyKeys, hasLength(6));
      expect(idempotencyKeys.toSet(), hasLength(1));
    }
  });

  test('変更予定が unknown の場合は intent を発行せずストアを起動しない', () async {
    final api = _Api();
    final store = _Store();
    when(() => store.purchaseStream).thenAnswer((_) => const Stream.empty());
    when(() => store.isAvailable()).thenAnswer((_) async => true);
    final products = [
      ..._googleProducts('standard-product', ['P1M']),
      ..._googleProducts('premium-product', ['P1M']),
    ];
    when(
      () => store.queryProductDetails({'standard-product', 'premium-product'}),
    ).thenAnswer(
      (_) async => ProductDetailsResponse(
        productDetails: products,
        notFoundIDs: const [],
      ),
    );
    when(
      () =>
          api.request('GET', '/v1/billing/catalog', query: {'store': 'google'}),
    ).thenAnswer(
      (_) async => Response<Object?>(
        requestOptions: RequestOptions(path: '/v1/billing/catalog'),
        statusCode: 200,
        data: {
          'salesOpen': true,
          'accountBinding': 'owner',
          'products': {
            'standard': 'standard-product',
            'premium': 'premium-product',
          },
        },
      ),
    );
    when(() => api.request('GET', '/v1/billing/entitlement')).thenAnswer(
      (_) async => Response<Object?>(
        requestOptions: RequestOptions(path: '/v1/billing/entitlement'),
        statusCode: 200,
        data: {
          'store': 'google',
          'plan': 'standard',
          'entitled': true,
          'nextChange': {'status': 'unknown'},
        },
      ),
    );
    final subscriptions = DioStoreSubscriptions(
      api,
      store,
      isApple: false,
      supportsCommercialCalls: true,
      pendingPlanChangeStore: _PendingChangeStore(),
    );
    addTearDown(subscriptions.dispose);
    await subscriptions.loadOffers();

    await expectLater(
      subscriptions.changePlan(Plan.premium),
      throwsA(StoreSubscriptionFailure.unavailable),
    );
    verifyNever(
      () => api.request(
        'POST',
        '/v1/billing/plan-change-intents',
        data: any(named: 'data'),
        idempotencyKey: any(named: 'idempotencyKey'),
      ),
    );
    verifyNever(
      () => store.buyNonConsumable(purchaseParam: any(named: 'purchaseParam')),
    );
  });

  test('通常購入中の変更は排他し、失敗後も復元を許可する', () async {
    final api = _Api();
    final store = _Store();
    when(() => store.purchaseStream).thenAnswer((_) => const Stream.empty());
    when(() => store.isAvailable()).thenAnswer((_) async => true);
    when(
      () => store.restorePurchases(applicationUserName: 'owner'),
    ).thenAnswer((_) async {});
    final catalogStarted = Completer<void>();
    final continueCatalog = Completer<void>();
    var catalogRequestCount = 0;
    when(
      () =>
          api.request('GET', '/v1/billing/catalog', query: {'store': 'apple'}),
    ).thenAnswer((_) async {
      catalogRequestCount++;
      if (catalogRequestCount == 1) {
        catalogStarted.complete();
        await continueCatalog.future;
      }
      return Response<Object?>(
        requestOptions: RequestOptions(path: '/v1/billing/catalog'),
        statusCode: 200,
        data: {'salesOpen': false, 'accountBinding': 'owner'},
      );
    });
    final subscriptions = DioStoreSubscriptions(
      api,
      store,
      isApple: true,
      supportsCommercialCalls: true,
      pendingPlanChangeStore: _PendingChangeStore(),
    );
    addTearDown(subscriptions.dispose);

    final buyRequest = subscriptions.buy(Plan.premium);
    await catalogStarted.future;
    await expectLater(
      subscriptions.changePlan(Plan.premium),
      throwsA(StoreSubscriptionFailure.unavailable),
    );
    await subscriptions.restore();
    verify(
      () => store.restorePurchases(applicationUserName: 'owner'),
    ).called(1);

    continueCatalog.complete();
    await expectLater(
      buyRequest,
      throwsA(StoreSubscriptionFailure.salesPaused),
    );
    await expectLater(
      subscriptions.changePlan(Plan.premium),
      throwsA(StoreSubscriptionFailure.salesPaused),
    );
    expect(catalogRequestCount, 3);
    verifyNever(
      () => store.buyNonConsumable(purchaseParam: any(named: 'purchaseParam')),
    );
  });

  test('変更許可の発行または起動を拒否されたとき、ストアを起動せず復元できる', () async {
    for (final rejectIssue in [true, false]) {
      final api = _Api();
      final store = _Store();
      when(() => store.purchaseStream).thenAnswer((_) => const Stream.empty());
      when(() => store.isAvailable()).thenAnswer((_) async => true);
      when(
        () => store.restorePurchases(applicationUserName: 'owner'),
      ).thenAnswer((_) async {});
      when(
        () =>
            store.queryProductDetails({'standard-product', 'premium-product'}),
      ).thenAnswer(
        (_) async => ProductDetailsResponse(
          productDetails: [
            _appleProduct('standard-product', SK2SubscriptionPeriodUnit.month),
            _appleProduct('premium-product', SK2SubscriptionPeriodUnit.month),
          ],
          notFoundIDs: const [],
        ),
      );
      when(
        () => api.request(
          'GET',
          '/v1/billing/catalog',
          query: {'store': 'apple'},
        ),
      ).thenAnswer(
        (_) async => Response<Object?>(
          requestOptions: RequestOptions(path: '/v1/billing/catalog'),
          statusCode: 200,
          data: {
            'salesOpen': true,
            'accountBinding': 'owner',
            'products': {
              'standard': 'standard-product',
              'premium': 'premium-product',
            },
          },
        ),
      );
      when(() => api.request('GET', '/v1/billing/entitlement')).thenAnswer(
        (_) async => Response<Object?>(
          requestOptions: RequestOptions(path: '/v1/billing/entitlement'),
          statusCode: 200,
          data: {
            'store': 'apple',
            'plan': 'standard',
            'entitled': true,
            'nextChange': {'status': 'none'},
          },
        ),
      );
      when(
        () => api.request(
          'POST',
          '/v1/billing/plan-change-intents',
          data: {'targetPlan': 'premium'},
          idempotencyKey: any(named: 'idempotencyKey'),
        ),
      ).thenAnswer(
        (_) async => Response<Object?>(
          requestOptions: RequestOptions(
            path: '/v1/billing/plan-change-intents',
          ),
          statusCode: rejectIssue ? 503 : 200,
          data: rejectIssue
              ? null
              : {
                  'intentId': 'i' * 43,
                  'status': 'issued',
                  'expiresAtMs': DateTime.now()
                      .add(const Duration(minutes: 5))
                      .millisecondsSinceEpoch,
                },
        ),
      );
      when(
        () => api.request(
          'POST',
          '/v1/billing/plan-change-intents/awaiting-store',
          data: {'intentId': 'i' * 43},
        ),
      ).thenAnswer(
        (_) async => Response<Object?>(
          requestOptions: RequestOptions(
            path: '/v1/billing/plan-change-intents/awaiting-store',
          ),
          statusCode: 503,
        ),
      );
      final subscriptions = DioStoreSubscriptions(
        api,
        store,
        isApple: true,
        supportsCommercialCalls: true,
        pendingPlanChangeStore: _PendingChangeStore(),
      );
      addTearDown(subscriptions.dispose);
      await subscriptions.loadOffers();
      await expectLater(
        subscriptions.changePlan(Plan.premium),
        throwsA(StoreSubscriptionFailure.unavailable),
      );
      verifyNever(
        () =>
            store.buyNonConsumable(purchaseParam: any(named: 'purchaseParam')),
      );
      if (rejectIssue) {
        verifyNever(
          () => api.request(
            'POST',
            '/v1/billing/plan-change-intents/awaiting-store',
            data: {'intentId': 'i' * 43},
          ),
        );
      } else {
        verify(
          () => api.request(
            'POST',
            '/v1/billing/plan-change-intents/awaiting-store',
            data: {'intentId': 'i' * 43},
          ),
        ).called(1);
      }
      await subscriptions.restore();
      verify(
        () => store.restorePurchases(applicationUserName: 'owner'),
      ).called(1);
    }
  });

  test('awaiting-store 成功後に保存が失敗しても再起動後の購入を再開しない', () async {
    final api = _Api();
    final store = _Store();
    final stream = StreamController<List<PurchaseDetails>>();
    when(() => store.purchaseStream).thenAnswer((_) => stream.stream);
    when(() => store.isAvailable()).thenAnswer((_) async => true);
    final products = [
      _appleProduct('standard-product', SK2SubscriptionPeriodUnit.month),
      _appleProduct('premium-product', SK2SubscriptionPeriodUnit.month),
    ];
    when(
      () => store.queryProductDetails({'standard-product', 'premium-product'}),
    ).thenAnswer(
      (_) async => ProductDetailsResponse(
        productDetails: products,
        notFoundIDs: const [],
      ),
    );
    final pendingChangeStore = _PendingChangeStore();
    when(
      () =>
          api.request('GET', '/v1/billing/catalog', query: {'store': 'apple'}),
    ).thenAnswer(
      (_) async => Response<Object?>(
        requestOptions: RequestOptions(path: '/v1/billing/catalog'),
        statusCode: 200,
        data: {
          'salesOpen': true,
          'accountBinding': 'owner',
          'products': {
            'standard': 'standard-product',
            'premium': 'premium-product',
          },
        },
      ),
    );
    when(() => api.request('GET', '/v1/billing/entitlement')).thenAnswer(
      (_) async => Response<Object?>(
        requestOptions: RequestOptions(path: '/v1/billing/entitlement'),
        statusCode: 200,
        data: {
          'store': 'apple',
          'plan': 'standard',
          'entitled': true,
          'nextChange': {'status': 'none'},
        },
      ),
    );
    var intentRequestCount = 0;
    when(
      () => api.request(
        'POST',
        '/v1/billing/plan-change-intents',
        data: {'targetPlan': 'premium'},
        idempotencyKey: any(named: 'idempotencyKey'),
      ),
    ).thenAnswer((_) async {
      intentRequestCount++;
      return Response<Object?>(
        requestOptions: RequestOptions(path: '/v1/billing/plan-change-intents'),
        statusCode: 200,
        data: {
          'intentId': 'i' * 43,
          'status': intentRequestCount == 1 ? 'issued' : 'awaiting_store',
          'expiresAtMs': DateTime.now()
              .add(const Duration(minutes: 5))
              .millisecondsSinceEpoch,
        },
      );
    });
    when(
      () => api.request(
        'POST',
        '/v1/billing/plan-change-intents/awaiting-store',
        data: {'intentId': 'i' * 43},
      ),
    ).thenAnswer((_) async {
      pendingChangeStore.failOnWriteNumber = 3;
      return Response<Object?>(
        requestOptions: RequestOptions(
          path: '/v1/billing/plan-change-intents/awaiting-store',
        ),
        statusCode: 204,
      );
    });
    when(
      () => store.buyNonConsumable(purchaseParam: any(named: 'purchaseParam')),
    ).thenAnswer((_) async => true);

    final subscriptions = DioStoreSubscriptions(
      api,
      store,
      isApple: true,
      supportsCommercialCalls: true,
      pendingPlanChangeStore: pendingChangeStore,
    );
    addTearDown(() async {
      await subscriptions.dispose();
      await stream.close();
    });
    await subscriptions.loadOffers();
    await expectLater(
      subscriptions.changePlan(Plan.premium),
      throwsA(StoreSubscriptionFailure.unavailable),
    );
    final stateBeforeRestart =
        jsonDecode(pendingChangeStore.value!) as Map<String, dynamic>;
    expect(stateBeforeRestart['storeOutcomeUnknown'], isFalse);
    verifyNever(
      () => store.buyNonConsumable(purchaseParam: any(named: 'purchaseParam')),
    );

    final restartedStore = _Store();
    when(
      () => restartedStore.purchaseStream,
    ).thenAnswer((_) => const Stream.empty());
    when(() => restartedStore.isAvailable()).thenAnswer((_) async => true);
    when(
      () => restartedStore.queryProductDetails({
        'standard-product',
        'premium-product',
      }),
    ).thenAnswer(
      (_) async => ProductDetailsResponse(
        productDetails: products,
        notFoundIDs: const [],
      ),
    );
    final restartedSubscriptions = DioStoreSubscriptions(
      api,
      restartedStore,
      isApple: true,
      supportsCommercialCalls: true,
      pendingPlanChangeStore: pendingChangeStore,
    );
    addTearDown(restartedSubscriptions.dispose);
    await restartedSubscriptions.loadOffers();
    await expectLater(
      restartedSubscriptions.changePlan(Plan.premium),
      throwsA(StoreSubscriptionFailure.unavailable),
    );

    expect(intentRequestCount, 2);
    expect(
      (jsonDecode(pendingChangeStore.value!)
          as Map<String, dynamic>)['storeOutcomeUnknown'],
      isTrue,
    );
    verify(
      () => api.request(
        'POST',
        '/v1/billing/plan-change-intents/awaiting-store',
        data: {'intentId': 'i' * 43},
      ),
    ).called(1);
    verifyNever(
      () => restartedStore.buyNonConsumable(
        purchaseParam: any(named: 'purchaseParam'),
      ),
    );
    final idempotencyKeys = verify(
      () => api.request(
        'POST',
        '/v1/billing/plan-change-intents',
        data: {'targetPlan': 'premium'},
        idempotencyKey: captureAny(named: 'idempotencyKey'),
      ),
    ).captured.cast<String>();
    expect(idempotencyKeys, hasLength(2));
    expect(idempotencyKeys.toSet(), hasLength(1));
  });

  test('secure storage 読み込み失敗時も復元を検証し、識別不能の購入変更は止める', () async {
    final api = _Api();
    final store = _Store();
    final stream = StreamController<List<PurchaseDetails>>();
    when(() => store.purchaseStream).thenAnswer((_) => stream.stream);
    var registrationCount = 0;
    var registrationStatus = 204;
    when(
      () => api.request(
        'POST',
        '/v1/billing/purchases',
        data: any(named: 'data'),
      ),
    ).thenAnswer((_) async {
      registrationCount++;
      return Response<Object?>(
        requestOptions: RequestOptions(path: '/v1/billing/purchases'),
        statusCode: registrationStatus,
      );
    });
    final pendingChangeStore = _PendingChangeStore()
      ..readError = StateError('secure storage unavailable');
    final subscriptions = DioStoreSubscriptions(
      api,
      store,
      isApple: true,
      supportsCommercialCalls: false,
      pendingPlanChangeStore: pendingChangeStore,
    );
    addTearDown(() async {
      await subscriptions.dispose();
      await stream.close();
    });

    await expectLater(
      subscriptions.buy(Plan.premium),
      throwsA(StoreSubscriptionFailure.unavailable),
    );
    verifyNever(
      () =>
          api.request('GET', '/v1/billing/catalog', query: any(named: 'query')),
    );
    verifyNever(
      () => store.buyNonConsumable(purchaseParam: any(named: 'purchaseParam')),
    );

    final restoredPurchase = PurchaseDetails(
      purchaseID: 'restored-reference',
      productID: 'configured-product',
      verificationData: PurchaseVerificationData(
        localVerificationData: '',
        serverVerificationData: '',
        source: 'app_store',
      ),
      transactionDate: null,
      status: PurchaseStatus.restored,
    )..pendingCompletePurchase = true;
    when(
      () => store.completePurchase(restoredPurchase),
    ).thenAnswer((_) async {});
    final restored = subscriptions.updates.firstWhere(
      (update) => update == SubscriptionUpdate.verified,
    );
    stream.add([restoredPurchase]);
    expect(await restored, SubscriptionUpdate.verified);
    verify(
      () => api.request(
        'POST',
        '/v1/billing/purchases',
        data: {'store': 'apple', 'reference': 'restored-reference'},
      ),
    ).called(1);
    verify(() => store.completePurchase(restoredPurchase)).called(1);

    final ambiguousPurchase = PurchaseDetails(
      purchaseID: 'ambiguous-change-reference',
      productID: 'configured-product',
      verificationData: PurchaseVerificationData(
        localVerificationData: '',
        serverVerificationData: '',
        source: 'app_store',
      ),
      transactionDate: null,
      status: PurchaseStatus.purchased,
    )..pendingCompletePurchase = true;
    registrationStatus = 409;
    final unavailable = subscriptions.updates.firstWhere(
      (update) => update == SubscriptionUpdate.unavailable,
    );
    stream.add([ambiguousPurchase]);
    expect(await unavailable, SubscriptionUpdate.unavailable);
    expect(registrationCount, 2);
    verify(
      () => api.request(
        'POST',
        '/v1/billing/purchases',
        data: {'store': 'apple', 'reference': 'ambiguous-change-reference'},
      ),
    ).called(1);
    verifyNever(() => store.completePurchase(ambiguousPurchase));
  });

  for (final isApple in [true, false]) {
    test(
      '${isApple ? 'Apple' : 'Google'} の変更購入が復元通知で届いたとき、許可付きで再検証する',
      () async {
        final api = _Api();
        final store = _Store();
        final stream = StreamController<List<PurchaseDetails>>();
        when(() => store.purchaseStream).thenAnswer((_) => stream.stream);
        final storeName = isApple ? 'apple' : 'google';
        final pending = _PendingChangeStore()
          ..value = jsonEncode({
            'version': 1,
            'store': storeName,
            'binding': 'owner',
            'targetPlan': 'premium',
            'idempotencyKey': 'k' * 32,
            'intentId': 'i' * 43,
            'productId': 'premium-product',
            'expiresAtMs': 2000000000000,
            'storeOutcomeUnknown': true,
          });
        var attempts = 0;
        when(
          () => api.request(
            'POST',
            '/v1/billing/purchases',
            data: any(named: 'data'),
          ),
        ).thenAnswer((_) async {
          attempts++;
          return Response<Object?>(
            requestOptions: RequestOptions(path: '/v1/billing/purchases'),
            statusCode: attempts == 1 ? 409 : 204,
            data: attempts == 1
                ? {
                    'error': {'code': 'PLAN_CHANGE_INTENT_REQUIRED'},
                  }
                : null,
          );
        });
        when(
          () => api.request(
            'GET',
            '/v1/billing/catalog',
            query: {'store': storeName},
          ),
        ).thenAnswer(
          (_) async => Response<Object?>(
            requestOptions: RequestOptions(path: '/v1/billing/catalog'),
            statusCode: 200,
            data: {'accountBinding': 'owner', 'salesOpen': false},
          ),
        );
        final subscriptions = DioStoreSubscriptions(
          api,
          store,
          isApple: isApple,
          supportsCommercialCalls: true,
          pendingPlanChangeStore: pending,
        );
        addTearDown(() async {
          await subscriptions.dispose();
          await stream.close();
        });
        final purchase = PurchaseDetails(
          purchaseID: 'apple-reference',
          productID: 'premium-product',
          verificationData: PurchaseVerificationData(
            localVerificationData: '',
            serverVerificationData: 'google-reference',
            source: storeName,
          ),
          transactionDate: null,
          status: PurchaseStatus.restored,
        )..pendingCompletePurchase = isApple;
        if (isApple) {
          when(() => store.completePurchase(purchase)).thenAnswer((_) async {});
        }

        final verified = subscriptions.updates.firstWhere(
          (update) => update == SubscriptionUpdate.verified,
        );
        stream.add([purchase]);
        expect(await verified, SubscriptionUpdate.verified);
        final reference = isApple ? 'apple-reference' : 'google-reference';
        verifyInOrder([
          () => api.request(
            'POST',
            '/v1/billing/purchases',
            data: {'store': storeName, 'reference': reference},
          ),
          () => api.request(
            'GET',
            '/v1/billing/catalog',
            query: {'store': storeName},
          ),
          () => api.request(
            'POST',
            '/v1/billing/purchases',
            data: {
              'store': storeName,
              'reference': reference,
              'intentId': 'i' * 43,
            },
          ),
        ]);
        expect(pending.value, isNull);
        if (isApple) verify(() => store.completePurchase(purchase)).called(1);
      },
    );
  }

  for (final mismatch in [true, false]) {
    test('${mismatch ? '端末の結び付きが異なる' : '許可付き再検証が失敗する'}場合は復元を保留する', () async {
      final api = _Api();
      final store = _Store();
      final stream = StreamController<List<PurchaseDetails>>();
      when(() => store.purchaseStream).thenAnswer((_) => stream.stream);
      var attempts = 0;
      when(
        () => api.request(
          'POST',
          '/v1/billing/purchases',
          data: any(named: 'data'),
        ),
      ).thenAnswer((_) async {
        attempts++;
        return Response<Object?>(
          requestOptions: RequestOptions(path: '/v1/billing/purchases'),
          statusCode: attempts == 1 ? 409 : 503,
          data: attempts == 1
              ? {
                  'error': {'code': 'PLAN_CHANGE_INTENT_REQUIRED'},
                }
              : null,
        );
      });
      when(
        () => api.request(
          'GET',
          '/v1/billing/catalog',
          query: {'store': 'apple'},
        ),
      ).thenAnswer(
        (_) async => Response<Object?>(
          requestOptions: RequestOptions(path: '/v1/billing/catalog'),
          statusCode: 200,
          data: {'accountBinding': mismatch ? 'other' : 'owner'},
        ),
      );
      final pending = _PendingChangeStore()
        ..value = jsonEncode({
          'version': 1,
          'store': 'apple',
          'binding': 'owner',
          'targetPlan': 'premium',
          'idempotencyKey': 'k' * 32,
          'intentId': 'i' * 43,
          'productId': 'premium-product',
          'expiresAtMs': 2000000000000,
          'storeOutcomeUnknown': true,
        });
      final subscriptions = DioStoreSubscriptions(
        api,
        store,
        isApple: true,
        supportsCommercialCalls: true,
        pendingPlanChangeStore: pending,
      );
      addTearDown(() async {
        await subscriptions.dispose();
        await stream.close();
      });
      final purchase = PurchaseDetails(
        purchaseID: 'apple-reference',
        productID: 'premium-product',
        verificationData: PurchaseVerificationData(
          localVerificationData: '',
          serverVerificationData: '',
          source: 'apple',
        ),
        transactionDate: null,
        status: PurchaseStatus.restored,
      )..pendingCompletePurchase = true;
      final unavailable = subscriptions.updates.firstWhere(
        (update) => update == SubscriptionUpdate.unavailable,
      );
      stream.add([purchase]);
      expect(await unavailable, SubscriptionUpdate.unavailable);
      expect(attempts, mismatch ? 1 : 2);
      expect(pending.value, isNotNull);
      verifyNever(() => store.completePurchase(purchase));
    });
  }

  test('復元時に別の競合が返る場合は変更許可を送らず保留する', () async {
    final api = _Api();
    final store = _Store();
    final stream = StreamController<List<PurchaseDetails>>();
    when(() => store.purchaseStream).thenAnswer((_) => stream.stream);
    when(
      () => api.request(
        'POST',
        '/v1/billing/purchases',
        data: any(named: 'data'),
      ),
    ).thenAnswer(
      (_) async => Response<Object?>(
        requestOptions: RequestOptions(path: '/v1/billing/purchases'),
        statusCode: 409,
        data: {
          'error': {'code': 'STATE_CHANGED'},
        },
      ),
    );
    final pending = _PendingChangeStore()
      ..value = jsonEncode({
        'version': 1,
        'store': 'apple',
        'binding': 'owner',
        'targetPlan': 'premium',
        'idempotencyKey': 'k' * 32,
        'intentId': 'i' * 43,
        'productId': 'premium-product',
        'expiresAtMs': 2000000000000,
        'storeOutcomeUnknown': true,
      });
    final subscriptions = DioStoreSubscriptions(
      api,
      store,
      isApple: true,
      supportsCommercialCalls: true,
      pendingPlanChangeStore: pending,
    );
    addTearDown(() async {
      await subscriptions.dispose();
      await stream.close();
    });
    final purchase = PurchaseDetails(
      purchaseID: 'apple-reference',
      productID: 'premium-product',
      verificationData: PurchaseVerificationData(
        localVerificationData: '',
        serverVerificationData: '',
        source: 'apple',
      ),
      transactionDate: null,
      status: PurchaseStatus.restored,
    )..pendingCompletePurchase = true;
    final unavailable = subscriptions.updates.firstWhere(
      (update) => update == SubscriptionUpdate.unavailable,
    );
    stream.add([purchase]);
    expect(await unavailable, SubscriptionUpdate.unavailable);
    expect(pending.value, isNotNull);
    verify(
      () => api.request(
        'POST',
        '/v1/billing/purchases',
        data: any(named: 'data'),
      ),
    ).called(1);
    verifyNever(
      () =>
          api.request('GET', '/v1/billing/catalog', query: any(named: 'query')),
    );
    verifyNever(() => store.completePurchase(purchase));
  });

  test('secure storage の復旧に失敗した場合は購入変更を開始しない', () async {
    final api = _Api();
    final store = _Store();
    when(() => store.purchaseStream).thenAnswer((_) => const Stream.empty());
    final pendingChangeStore = _PendingChangeStore()
      ..readError = StateError('secure storage unavailable');
    final subscriptions = DioStoreSubscriptions(
      api,
      store,
      isApple: true,
      supportsCommercialCalls: true,
      pendingPlanChangeStore: pendingChangeStore,
    );
    addTearDown(subscriptions.dispose);

    await expectLater(
      subscriptions.changePlan(Plan.premium),
      throwsA(StoreSubscriptionFailure.unavailable),
    );
    verifyNever(
      () =>
          api.request('GET', '/v1/billing/catalog', query: any(named: 'query')),
    );
    verifyNever(
      () => api.request(
        'POST',
        '/v1/billing/plan-change-intents',
        data: any(named: 'data'),
        idempotencyKey: any(named: 'idempotencyKey'),
      ),
    );
    verifyNever(
      () => store.buyNonConsumable(purchaseParam: any(named: 'purchaseParam')),
    );
  });

  test('Apple は同一 subscription group のストア更新画面を起動する', () async {
    final api = _Api();
    final store = _Store();
    when(() => store.purchaseStream).thenAnswer((_) => const Stream.empty());
    when(() => store.isAvailable()).thenAnswer((_) async => true);
    final products = [
      _appleProduct('standard-product', SK2SubscriptionPeriodUnit.month),
      _appleProduct('premium-product', SK2SubscriptionPeriodUnit.month),
    ];
    when(
      () => store.queryProductDetails({'standard-product', 'premium-product'}),
    ).thenAnswer(
      (_) async => ProductDetailsResponse(
        productDetails: products,
        notFoundIDs: const [],
      ),
    );
    when(
      () =>
          api.request('GET', '/v1/billing/catalog', query: {'store': 'apple'}),
    ).thenAnswer(
      (_) async => Response<Object?>(
        requestOptions: RequestOptions(path: '/v1/billing/catalog'),
        statusCode: 200,
        data: {
          'salesOpen': true,
          'accountBinding': 'owner',
          'products': {
            'standard': 'standard-product',
            'premium': 'premium-product',
          },
        },
      ),
    );
    when(() => api.request('GET', '/v1/billing/entitlement')).thenAnswer(
      (_) async => Response<Object?>(
        requestOptions: RequestOptions(path: '/v1/billing/entitlement'),
        statusCode: 200,
        data: {
          'store': 'apple',
          'plan': 'premium',
          'entitled': true,
          'nextChange': {'status': 'none'},
        },
      ),
    );
    when(
      () => api.request(
        'POST',
        '/v1/billing/plan-change-intents',
        data: {'targetPlan': 'standard'},
        idempotencyKey: any(named: 'idempotencyKey'),
      ),
    ).thenAnswer(
      (_) async => Response<Object?>(
        requestOptions: RequestOptions(path: '/v1/billing/plan-change-intents'),
        statusCode: 200,
        data: {
          'intentId': 'i' * 43,
          'status': 'issued',
          'expiresAtMs': DateTime.now()
              .add(const Duration(minutes: 5))
              .millisecondsSinceEpoch,
        },
      ),
    );
    when(
      () => api.request(
        'POST',
        '/v1/billing/plan-change-intents/awaiting-store',
        data: {'intentId': 'i' * 43},
      ),
    ).thenAnswer(
      (_) async => Response<Object?>(
        requestOptions: RequestOptions(
          path: '/v1/billing/plan-change-intents/awaiting-store',
        ),
        statusCode: 204,
      ),
    );
    when(
      () => store.buyNonConsumable(purchaseParam: any(named: 'purchaseParam')),
    ).thenAnswer((_) async => true);
    final subscriptions = DioStoreSubscriptions(
      api,
      store,
      isApple: true,
      supportsCommercialCalls: true,
      pendingPlanChangeStore: _PendingChangeStore(),
    );
    addTearDown(subscriptions.dispose);
    await subscriptions.loadOffers();
    await subscriptions.changePlan(Plan.standard);

    final captured =
        verify(
              () => store.buyNonConsumable(
                purchaseParam: captureAny(named: 'purchaseParam'),
              ),
            ).captured.single
            as PurchaseParam;
    expect(captured.productDetails.id, 'standard-product');
    expect(captured.applicationUserName, 'owner');
  });
}
