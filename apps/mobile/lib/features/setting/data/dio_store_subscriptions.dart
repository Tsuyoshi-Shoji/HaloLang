import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/services.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/features/setting/domain/entitlement_repository.dart';
import 'package:halolang/features/setting/domain/store_subscriptions.dart';
import 'package:in_app_purchase/in_app_purchase.dart';
import 'package:in_app_purchase_android/billing_client_wrappers.dart';
import 'package:in_app_purchase_android/in_app_purchase_android.dart';
import 'package:in_app_purchase_storekit/in_app_purchase_storekit.dart';
import 'package:in_app_purchase_storekit/store_kit_2_wrappers.dart';
import 'package:in_app_purchase_storekit/store_kit_wrappers.dart';

// 月額の表示を使えるのは、ストアで通常の月額商品と確認できた場合のみ。
bool _isMonthlySubscription(ProductDetails product) {
  switch (product) {
    case AppStoreProduct2Details(:final sk2Product):
      final period = sk2Product.subscription?.subscriptionPeriod;
      return sk2Product.type == SK2ProductType.autoRenewable &&
          period?.unit == SK2SubscriptionPeriodUnit.month &&
          period?.value == 1;
    case AppStoreProductDetails(:final skProduct):
      final period = skProduct.subscriptionPeriod;
      return period?.unit == SKSubscriptionPeriodUnit.month &&
          period?.numberOfUnits == 1 &&
          skProduct.introductoryPrice == null;
    case GooglePlayProductDetails(
      :final productDetails,
      :final subscriptionIndex,
    ):
      final offer = subscriptionIndex == null
          ? null
          : productDetails.subscriptionOfferDetails?.elementAtOrNull(
              subscriptionIndex,
            );
      final phase = offer?.pricingPhases.singleOrNull;
      return offer?.offerId == null &&
          offer?.installmentPlanDetails == null &&
          phase?.billingPeriod == 'P1M' &&
          phase?.recurrenceMode == RecurrenceMode.infiniteRecurring;
    default:
      return false;
  }
}

class DioStoreSubscriptions
    implements StoreSubscriptions, EntitlementRepository {
  DioStoreSubscriptions(
    this._api,
    this._store, {
    required this.isApple,
    required this.supportsCommercialCalls,
  }) {
    _subscription = _store.purchaseStream
        .asyncMap(_handlePurchases)
        .listen(
          null,
          onError: (Object _) => _updates.add(SubscriptionUpdate.unavailable),
        );
  }

  final ApiClient _api;
  final InAppPurchase _store;
  final bool isApple;
  final bool supportsCommercialCalls;
  final _updates = StreamController<SubscriptionUpdate>.broadcast();
  late final StreamSubscription<void> _subscription;

  String get _storeName => isApple ? 'apple' : 'google';

  @override
  Stream<SubscriptionUpdate> get updates => _updates.stream;

  @override
  Future<Result<Plan>> fetchPlan() async {
    try {
      final result = await _api.request('GET', '/v1/billing/entitlement');
      if (result.data case {
        'plan': final String code,
      } when result.statusCode == 200) {
        final plan = Plan.values.where((item) => item.name == code).firstOrNull;
        if (plan != null) return Success(plan);
      }
    } on DioException {
      return const Failure(FailureKind.unavailable);
    } on ApiAuthFailure {
      return const Failure(FailureKind.unavailable);
    }
    return const Failure(FailureKind.unavailable);
  }

  Future<({String binding, Map<Plan, String>? products})> _catalog() async {
    final response = await _api.request(
      'GET',
      '/v1/billing/catalog',
      query: {'store': _storeName},
    );
    final data = response.data;
    if (response.statusCode != 200 || data is! Map<String, Object?>) {
      throw StoreSubscriptionFailure.unavailable;
    }
    final binding = data['accountBinding'];
    if (binding is! String || binding.isEmpty) {
      throw StoreSubscriptionFailure.unavailable;
    }
    // 旧 API と通話非対応の配布版では、既存購入の復元だけを許可する。
    if (!supportsCommercialCalls ||
        !data.containsKey('salesOpen') ||
        data['salesOpen'] == false) {
      return (binding: binding, products: null);
    }
    if (data case {
      'salesOpen': true,
      'products': {
        'standard': final String standard,
        'premium': final String premium,
      },
    } when standard.isNotEmpty && premium.isNotEmpty && standard != premium) {
      return (
        binding: binding,
        products: {Plan.standard: standard, Plan.premium: premium},
      );
    }
    throw StoreSubscriptionFailure.unavailable;
  }

  @override
  Future<List<SubscriptionOffer>> loadOffers() => _storeOperation(() async {
    final catalog = await _catalog();
    final products = catalog.products;
    if (products == null) throw StoreSubscriptionFailure.salesPaused;
    if (!await _store.isAvailable()) throw StoreSubscriptionFailure.unavailable;
    final details = await _store.queryProductDetails(products.values.toSet());
    if (details.error != null) throw StoreSubscriptionFailure.unavailable;
    final offers = [
      for (final item in products.entries)
        if (details.productDetails
                .where(
                  (product) =>
                      product.id == item.value &&
                      _isMonthlySubscription(product),
                )
                .singleOrNull
            case final product?)
          (plan: item.key, price: product.price),
    ];
    if (offers.isEmpty) throw StoreSubscriptionFailure.unavailable;
    return offers;
  });

  @override
  Future<void> buy(Plan plan) => _storeOperation(() async {
    final catalog = await _catalog();
    final products = catalog.products;
    if (products == null) throw StoreSubscriptionFailure.salesPaused;
    final id = products[plan];
    if (id == null || !await _store.isAvailable()) {
      throw StoreSubscriptionFailure.unavailable;
    }
    final verifiedPlan = await fetchPlan();
    if (verifiedPlan is! Success<Plan> || verifiedPlan.value != Plan.free) {
      throw StoreSubscriptionFailure.unavailable;
    }
    final response = await _store.queryProductDetails({id});
    final product = response.productDetails
        .where((item) => item.id == id && _isMonthlySubscription(item))
        .singleOrNull;
    if (product == null || response.error != null) {
      throw StoreSubscriptionFailure.unavailable;
    }
    final boundAccount = await _catalog();
    if (boundAccount.products == null) {
      throw StoreSubscriptionFailure.salesPaused;
    }
    if (boundAccount.binding != catalog.binding ||
        boundAccount.products?[plan] != id) {
      throw StoreSubscriptionFailure.unavailable;
    }
    final started = await _store.buyNonConsumable(
      purchaseParam: PurchaseParam(
        productDetails: product,
        applicationUserName: catalog.binding,
      ),
    );
    if (!started) throw StoreSubscriptionFailure.unavailable;
  });

  @override
  Future<void> restore() => _storeOperation(() async {
    final catalog = await _catalog();
    if (!await _store.isAvailable()) throw StoreSubscriptionFailure.unavailable;
    await _store.restorePurchases(applicationUserName: catalog.binding);
  });

  Future<void> _handlePurchases(List<PurchaseDetails> purchases) async {
    if (purchases.isEmpty) _updates.add(SubscriptionUpdate.unverified);
    for (final purchase in purchases) {
      switch (purchase.status) {
        case PurchaseStatus.pending:
          _updates.add(SubscriptionUpdate.pending);
        case PurchaseStatus.canceled:
          _updates.add(SubscriptionUpdate.canceled);
        case PurchaseStatus.error:
          _updates.add(SubscriptionUpdate.unavailable);
        case PurchaseStatus.purchased:
        case PurchaseStatus.restored:
          try {
            await _storeOperation(() async {
              final reference = isApple
                  ? purchase.purchaseID
                  : purchase.verificationData.serverVerificationData;
              if (reference == null || reference.isEmpty) {
                throw StoreSubscriptionFailure.unverified;
              }
              final result = await _api.request(
                'POST',
                '/v1/billing/purchases',
                data: {'store': _storeName, 'reference': reference},
              );
              if (result.statusCode != 204) {
                throw result.statusCode == 403
                    ? StoreSubscriptionFailure.unverified
                    : StoreSubscriptionFailure.unavailable;
              }
              if (isApple && purchase.pendingCompletePurchase) {
                await _store.completePurchase(purchase);
              }
            });
            _updates.add(SubscriptionUpdate.verified);
          } on StoreSubscriptionFailure catch (failure) {
            _updates.add(
              failure == StoreSubscriptionFailure.unverified
                  ? SubscriptionUpdate.unverified
                  : SubscriptionUpdate.unavailable,
            );
          }
      }
    }
  }

  Future<T> _storeOperation<T>(Future<T> Function() action) async {
    try {
      return await action();
    } on DioException {
      throw StoreSubscriptionFailure.unavailable;
    } on ApiAuthFailure {
      throw StoreSubscriptionFailure.unavailable;
    } on PlatformException {
      throw StoreSubscriptionFailure.unavailable;
    } on MissingPluginException {
      throw StoreSubscriptionFailure.unavailable;
    } on IAPError {
      throw StoreSubscriptionFailure.unavailable;
    }
  }

  Future<void> dispose() async {
    await _subscription.cancel();
    await _updates.close();
  }
}
