import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/features/setting/data/dio_store_subscriptions.dart';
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

ProductDetails _appleProduct(String id, SK2SubscriptionPeriodUnit unit) {
  final product = _Product();
  when(() => product.type).thenReturn(SK2ProductType.autoRenewable);
  when(() => product.subscription).thenReturn(
    SK2SubscriptionInfo(
      subscriptionGroupID: 'group',
      promotionalOffers: const [],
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

void main() {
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
      );
      addTearDown(subscriptions.dispose);
      expect(await subscriptions.loadOffers(), [
        (plan: Plan.standard, price: '€12.34'),
      ]);
    });
  }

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
    test('$label のとき、購入を開始せず本人の復元はストアへ渡す', () async {
      final api = _Api();
      final store = _Store();
      when(() => store.purchaseStream).thenAnswer((_) => const Stream.empty());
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
          data: catalog,
        ),
      );
      final subscriptions = DioStoreSubscriptions(
        api,
        store,
        isApple: true,
        supportsCommercialCalls: supported,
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
}
