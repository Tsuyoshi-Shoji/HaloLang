import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:dio/dio.dart';
import 'package:flutter/services.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/features/setting/domain/entitlement_repository.dart';
import 'package:halolang/features/setting/domain/pending_plan_change_store.dart';
import 'package:halolang/features/setting/domain/store_subscriptions.dart';
import 'package:halolang/features/setting/data/secure_pending_plan_change_store.dart';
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

typedef _SelectedOffer = ({ProductDetails product, SubscriptionOffer offer});

_SelectedOffer? _selectOffer(
  List<ProductDetails> details,
  String id,
  Plan plan,
) {
  final candidates = details.where((product) => product.id == id).toList();
  final base = candidates.where(_isMonthlySubscription).singleOrNull;
  if (base == null) return null;

  if (base is AppStoreProduct2Details) {
    final introductory = base.sk2Product.subscription?.promotionalOffers
        .where((offer) => offer.type == SK2SubscriptionOfferType.introductory)
        .toList();
    if (introductory == null || introductory.length > 1) return null;
    final trial = introductory.singleOrNull;
    if (trial != null &&
        (plan != Plan.premium ||
            trial.price != 0 ||
            trial.paymentMode != SK2SubscriptionOfferPaymentMode.freeTrial ||
            trial.period.unit != SK2SubscriptionPeriodUnit.day ||
            trial.period.value != 3 ||
            trial.periodCount != 1)) {
      return null;
    }
    return (
      product: base,
      offer: (plan: plan, price: base.price, hasTrial: trial != null),
    );
  }

  if (base is GooglePlayProductDetails) {
    final baseIndex = base.subscriptionIndex;
    final baseOffer = baseIndex == null
        ? null
        : base.productDetails.subscriptionOfferDetails?.elementAtOrNull(
            baseIndex,
          );
    final monthly = baseOffer?.pricingPhases.singleOrNull;
    if (baseOffer == null || monthly == null) return null;
    final trials = candidates.whereType<GooglePlayProductDetails>().where((
      product,
    ) {
      final index = product.subscriptionIndex;
      final offer = index == null
          ? null
          : product.productDetails.subscriptionOfferDetails?.elementAtOrNull(
              index,
            );
      if (plan != Plan.premium ||
          offer == null ||
          offer.offerId == null ||
          offer.basePlanId != baseOffer.basePlanId ||
          offer.installmentPlanDetails != null ||
          offer.pricingPhases.length != 2) {
        return false;
      }
      final trial = offer.pricingPhases[0];
      final renewal = offer.pricingPhases[1];
      return trial.billingPeriod == 'P3D' &&
          trial.priceAmountMicros == 0 &&
          ((trial.billingCycleCount == 1 &&
                  trial.recurrenceMode == RecurrenceMode.finiteRecurring) ||
              (trial.billingCycleCount == 0 &&
                  trial.recurrenceMode == RecurrenceMode.nonRecurring)) &&
          renewal.billingPeriod == 'P1M' &&
          renewal.recurrenceMode == RecurrenceMode.infiniteRecurring &&
          renewal.priceAmountMicros == monthly.priceAmountMicros &&
          renewal.priceCurrencyCode == monthly.priceCurrencyCode;
    }).toList();
    if (trials.length > 1) return null;
    return (
      product: trials.singleOrNull ?? base,
      offer: (plan: plan, price: base.price, hasTrial: trials.isNotEmpty),
    );
  }

  return (
    product: base,
    offer: (plan: plan, price: base.price, hasTrial: false),
  );
}

_SelectedOffer? _selectBaseOffer(
  List<ProductDetails> details,
  String id,
  Plan plan,
) {
  final product = details
      .where((item) => item.id == id && _isMonthlySubscription(item))
      .singleOrNull;
  if (product == null) return null;
  return (
    product: product,
    offer: (plan: plan, price: product.price, hasTrial: false),
  );
}

String? _subscriptionGroup(ProductDetails product) => switch (product) {
  AppStoreProduct2Details(:final sk2Product) =>
    sk2Product.subscription?.subscriptionGroupID,
  AppStoreProductDetails(:final skProduct) =>
    skProduct.subscriptionGroupIdentifier,
  _ => null,
};

/// 販売停止中でも端末認証付きAPIで利用権だけを照会する。
class DioEntitlementRepository implements EntitlementRepository {
  const DioEntitlementRepository(this._api);

  final ApiClient _api;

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
}

class DioStoreSubscriptions
    implements StoreSubscriptions, EntitlementRepository {
  DioStoreSubscriptions(
    this._api,
    this._store, {
    required this.isApple,
    required this.supportsCommercialCalls,
    PendingPlanChangeStore? pendingPlanChangeStore,
  }) {
    _pendingPlanChangeStore =
        pendingPlanChangeStore ?? const SecurePendingPlanChangeStore();
    _pendingPlanChangeStateLoaded = _loadPendingPlanChangeState();
    _subscription = _store.purchaseStream
        .asyncMap((purchases) async {
          await _pendingPlanChangeStateLoaded;
          await _handlePurchases(purchases);
        })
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
  final Map<Plan, SubscriptionOffer> _loadedOffers = {};
  final Map<Plan, String> _loadedProductIDs = {};
  String? _loadedBinding;
  late final PendingPlanChangeStore _pendingPlanChangeStore;
  late final Future<void> _pendingPlanChangeStateLoaded;
  bool _pendingPlanChangeStateLoadFailed = false;
  String? _pendingPlanChangeBinding;
  int? _pendingPlanChangeExpiresAtMs;
  String? _pendingPlanChangeIntentId;
  String? _pendingPlanChangeProductId;
  String? _pendingPlanChangeIdempotencyKey;
  Plan? _pendingPlanChangeTarget;
  bool _storePurchaseInProgress = false;
  bool _planChangeStoreOutcomeUnknown = false;

  String get _storeName => isApple ? 'apple' : 'google';

  @override
  Stream<SubscriptionUpdate> get updates => _updates.stream;

  @override
  Future<Result<Plan>> fetchPlan() =>
      DioEntitlementRepository(_api).fetchPlan();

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
    _loadedOffers.clear();
    _loadedProductIDs.clear();
    _loadedBinding = null;
    final catalog = await _catalog();
    final products = catalog.products;
    if (products == null) throw StoreSubscriptionFailure.salesPaused;
    if (!await _store.isAvailable()) throw StoreSubscriptionFailure.unavailable;
    final details = await _store.queryProductDetails(products.values.toSet());
    if (details.error != null) throw StoreSubscriptionFailure.unavailable;
    final selected = [
      for (final item in products.entries)
        if (_selectOffer(details.productDetails, item.value, item.key)
            case final offer?)
          offer.offer,
    ];
    if (selected.isEmpty) throw StoreSubscriptionFailure.unavailable;
    _loadedOffers.addEntries(
      selected.map((offer) => MapEntry(offer.plan, offer)),
    );
    _loadedProductIDs.addAll(products);
    _loadedBinding = catalog.binding;
    return selected;
  });

  @override
  Future<void> buy(Plan plan) => _runExclusivePurchase(
    () => _storeOperation(() async {
      await _ensurePendingPlanChangeLoaded();
      if (_pendingPlanChangeTarget != null || _planChangeStoreOutcomeUnknown) {
        throw StoreSubscriptionFailure.unavailable;
      }
      final catalog = await _catalog();
      final products = catalog.products;
      if (products == null) throw StoreSubscriptionFailure.salesPaused;
      final id = products[plan];
      final displayedOffer = _loadedOffers[plan];
      if (id == null ||
          id != _loadedProductIDs[plan] ||
          catalog.binding != _loadedBinding ||
          displayedOffer == null ||
          !await _store.isAvailable()) {
        throw StoreSubscriptionFailure.unavailable;
      }
      final verifiedPlan = await fetchPlan();
      if (verifiedPlan is! Success<Plan> || verifiedPlan.value != Plan.free) {
        throw StoreSubscriptionFailure.unavailable;
      }
      final response = await _store.queryProductDetails({id});
      final selected = _selectOffer(response.productDetails, id, plan);
      if (selected == null ||
          selected.offer != displayedOffer ||
          response.error != null) {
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
          productDetails: selected.product,
          applicationUserName: catalog.binding,
        ),
      );
      if (!started) throw StoreSubscriptionFailure.unavailable;
    }),
  );

  @override
  Future<void> changePlan(Plan targetPlan) => _runExclusivePurchase(
    () => _storeOperation(() async {
      await _ensurePendingPlanChangeLoaded();
      if ((_planChangeStoreOutcomeUnknown &&
              _pendingPlanChangeTarget != targetPlan) ||
          (_pendingPlanChangeTarget != null &&
              _pendingPlanChangeTarget != targetPlan)) {
        throw StoreSubscriptionFailure.unavailable;
      }
      if (targetPlan == Plan.free || !supportsCommercialCalls) {
        throw StoreSubscriptionFailure.unavailable;
      }
      final catalog = await _catalog();
      if (_pendingPlanChangeBinding != null &&
          _pendingPlanChangeBinding != catalog.binding) {
        throw StoreSubscriptionFailure.unavailable;
      }
      if (_planChangeStoreOutcomeUnknown) {
        final idempotencyKey = _pendingPlanChangeIdempotencyKey;
        if (idempotencyKey == null) {
          throw StoreSubscriptionFailure.unavailable;
        }
        final intentResponse = await _api.request(
          'POST',
          '/v1/billing/plan-change-intents',
          data: {'targetPlan': targetPlan.name},
          idempotencyKey: idempotencyKey,
        );
        if (intentResponse.statusCode == 403) {
          throw StoreSubscriptionFailure.salesPaused;
        }
        final intent = _readPlanChangeIntent(intentResponse);
        if (_pendingPlanChangeIntentId != null &&
            intent.intentId != _pendingPlanChangeIntentId) {
          throw StoreSubscriptionFailure.unavailable;
        }
        if (intent.status == 'completed') {
          final currentPlanResult = await fetchPlan();
          if (currentPlanResult case Success(
            value: final value,
          ) when value == targetPlan) {
            await _clearPendingPlanChange();
            return;
          }
        }
        _planChangeStoreOutcomeUnknown = true;
        await _persistPendingPlanChange();
        throw StoreSubscriptionFailure.unavailable;
      }
      final products = catalog.products;
      if (products == null) throw StoreSubscriptionFailure.salesPaused;
      if (catalog.binding != _loadedBinding ||
          _loadedProductIDs[targetPlan] != products[targetPlan] ||
          !_loadedOffers.containsKey(targetPlan) ||
          !await _store.isAvailable()) {
        throw StoreSubscriptionFailure.unavailable;
      }

      final entitlementResponse = await _api.request(
        'GET',
        '/v1/billing/entitlement',
      );
      final entitlement = entitlementResponse.data;
      if (entitlementResponse.statusCode != 200 ||
          entitlement is! Map<String, Object?> ||
          entitlement['store'] != _storeName ||
          entitlement['entitled'] != true ||
          entitlement['nextChange'] is! Map<String, Object?> ||
          (entitlement['nextChange'] as Map<String, Object?>)['status'] !=
              'none') {
        throw StoreSubscriptionFailure.unavailable;
      }
      final currentCode = entitlement['plan'];
      final currentPlan = Plan.values
          .where((item) => item.name == currentCode)
          .firstOrNull;
      if (currentPlan == null ||
          currentPlan == Plan.free ||
          currentPlan == targetPlan) {
        throw StoreSubscriptionFailure.unavailable;
      }
      final currentProductId = products[currentPlan];
      final targetProductId = products[targetPlan];
      if (currentProductId == null ||
          targetProductId == null ||
          targetProductId == currentProductId) {
        throw StoreSubscriptionFailure.unavailable;
      }

      final response = await _store.queryProductDetails({
        currentProductId,
        targetProductId,
      });
      final currentProduct = _selectBaseOffer(
        response.productDetails,
        currentProductId,
        currentPlan,
      );
      final targetProduct = _selectBaseOffer(
        response.productDetails,
        targetProductId,
        targetPlan,
      );
      final displayedOffer = _loadedOffers[targetPlan];
      if (response.error != null ||
          currentProduct == null ||
          targetProduct == null ||
          displayedOffer == null ||
          targetProduct.offer.price != displayedOffer.price) {
        throw StoreSubscriptionFailure.unavailable;
      }

      GooglePlayPurchaseDetails? oldGooglePurchase;
      if (isApple) {
        final currentGroup = _subscriptionGroup(currentProduct.product);
        final targetGroup = _subscriptionGroup(targetProduct.product);
        if (currentGroup == null ||
            currentGroup.isEmpty ||
            currentGroup != targetGroup) {
          throw StoreSubscriptionFailure.unavailable;
        }
      } else {
        final addition = _store
            .getPlatformAddition<InAppPurchaseAndroidPlatformAddition>();
        final pastPurchases = await addition.queryPastPurchases(
          applicationUserName: catalog.binding,
        );
        final matches = pastPurchases.pastPurchases
            .where(
              (purchase) =>
                  purchase.productID == currentProductId &&
                  purchase.status == PurchaseStatus.purchased &&
                  purchase.verificationData.serverVerificationData.isNotEmpty,
            )
            .toList();
        if (pastPurchases.error != null || matches.length != 1) {
          throw StoreSubscriptionFailure.unavailable;
        }
        oldGooglePurchase = matches.single;
      }

      final idempotencyKey = _pendingPlanChangeIdempotencyKey ??= List.generate(
        32,
        (_) => Random.secure().nextInt(256).toRadixString(16).padLeft(2, '0'),
      ).join();
      _pendingPlanChangeTarget = targetPlan;
      _pendingPlanChangeBinding ??= catalog.binding;
      await _persistPendingPlanChange();
      final intentResponse = await _api.request(
        'POST',
        '/v1/billing/plan-change-intents',
        data: {'targetPlan': targetPlan.name},
        idempotencyKey: idempotencyKey,
      );
      if (intentResponse.statusCode == 403) {
        throw StoreSubscriptionFailure.salesPaused;
      }
      final intent = _readPlanChangeIntent(intentResponse);
      final intentId = intent.intentId;
      if (intent.status == 'completed') {
        final currentPlanResult = await fetchPlan();
        if (currentPlanResult case Success(
          value: final value,
        ) when value == targetPlan) {
          await _clearPendingPlanChange();
          return;
        }
        _pendingPlanChangeIntentId = intentId;
        _pendingPlanChangeExpiresAtMs = intent.expiresAtMs;
        _planChangeStoreOutcomeUnknown = true;
        await _persistPendingPlanChange();
        throw StoreSubscriptionFailure.unavailable;
      }
      _pendingPlanChangeIntentId = intentId;
      _pendingPlanChangeProductId = targetProductId;
      _pendingPlanChangeExpiresAtMs = intent.expiresAtMs;
      if (intent.status == 'awaiting_store' ||
          intent.status == 'reconcile_required' ||
          _planChangeStoreOutcomeUnknown) {
        _planChangeStoreOutcomeUnknown = true;
        await _persistPendingPlanChange();
        throw StoreSubscriptionFailure.unavailable;
      }
      await _persistPendingPlanChange();
      final PurchaseParam purchaseParam;
      if (isApple) {
        purchaseParam = PurchaseParam(
          productDetails: targetProduct.product,
          applicationUserName: catalog.binding,
        );
      } else {
        final oldPurchase = oldGooglePurchase;
        if (oldPurchase == null ||
            targetProduct.product is! GooglePlayProductDetails) {
          throw StoreSubscriptionFailure.unavailable;
        }
        purchaseParam = GooglePlayPurchaseParam(
          productDetails: targetProduct.product,
          applicationUserName: catalog.binding,
          changeSubscriptionParam: ChangeSubscriptionParam(
            oldPurchaseDetails: oldPurchase,
            replacementMode: targetPlan == Plan.premium
                ? ReplacementMode.chargeProratedPrice
                : ReplacementMode.deferred,
          ),
        );
      }
      final awaitingResponse = await _api.request(
        'POST',
        '/v1/billing/plan-change-intents/awaiting-store',
        data: {'intentId': intentId},
      );
      if (awaitingResponse.statusCode != 204) {
        throw StoreSubscriptionFailure.unavailable;
      }
      _planChangeStoreOutcomeUnknown = true;
      await _persistPendingPlanChange();
      final started = await _store.buyNonConsumable(
        purchaseParam: purchaseParam,
      );
      if (!started) throw StoreSubscriptionFailure.unavailable;
    }),
  );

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
          if (purchase.productID == _pendingPlanChangeProductId) {
            _planChangeStoreOutcomeUnknown = true;
            try {
              await _persistPendingPlanChange();
            } on Object {
              _updates.add(SubscriptionUpdate.unavailable);
            }
          }
          _updates.add(SubscriptionUpdate.pending);
        case PurchaseStatus.canceled:
          if (purchase.productID == _pendingPlanChangeProductId) {
            // ストア通知だけではサーバー側の intent を安全に解決できない。
            _planChangeStoreOutcomeUnknown = true;
            try {
              await _persistPendingPlanChange();
            } on Object {
              _planChangeStoreOutcomeUnknown = true;
              _updates.add(SubscriptionUpdate.unavailable);
            }
          }
          _updates.add(SubscriptionUpdate.canceled);
        case PurchaseStatus.error:
          if (purchase.productID == _pendingPlanChangeProductId) {
            _planChangeStoreOutcomeUnknown = true;
            try {
              await _persistPendingPlanChange();
            } on Object {
              _updates.add(SubscriptionUpdate.unavailable);
            }
          }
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
              var intentId =
                  purchase.status == PurchaseStatus.purchased &&
                      purchase.productID == _pendingPlanChangeProductId
                  ? _pendingPlanChangeIntentId
                  : null;
              if (intentId != null) {
                final catalog = await _catalog();
                if (catalog.binding != _pendingPlanChangeBinding) {
                  throw StoreSubscriptionFailure.unavailable;
                }
              }
              var result = await _api.request(
                'POST',
                '/v1/billing/purchases',
                data: {
                  'store': _storeName,
                  'reference': reference,
                  'intentId': ?intentId,
                },
              );
              final needsIntent = switch (result.data) {
                {'error': {'code': 'PLAN_CHANGE_INTENT_REQUIRED'}} => true,
                _ => false,
              };
              if (purchase.status == PurchaseStatus.restored &&
                  purchase.productID == _pendingPlanChangeProductId &&
                  _pendingPlanChangeIntentId != null &&
                  result.statusCode == 409 &&
                  needsIntent) {
                final catalog = await _catalog();
                if (catalog.binding != _pendingPlanChangeBinding) {
                  throw StoreSubscriptionFailure.unavailable;
                }
                intentId = _pendingPlanChangeIntentId;
                result = await _api.request(
                  'POST',
                  '/v1/billing/purchases',
                  data: {
                    'store': _storeName,
                    'reference': reference,
                    'intentId': intentId,
                  },
                );
              }
              if (result.statusCode != 204) {
                throw result.statusCode == 403
                    ? StoreSubscriptionFailure.unverified
                    : StoreSubscriptionFailure.unavailable;
              }
              if (isApple && purchase.pendingCompletePurchase) {
                await _store.completePurchase(purchase);
              }
              if (intentId != null) {
                await _clearPendingPlanChange();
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

  Future<void> _runExclusivePurchase(Future<void> Function() action) {
    if (_storePurchaseInProgress) {
      return Future.error(StoreSubscriptionFailure.unavailable);
    }
    _storePurchaseInProgress = true;
    return Future<void>.sync(action).whenComplete(() {
      _storePurchaseInProgress = false;
    });
  }

  Future<void> _loadPendingPlanChangeState() async {
    try {
      final value = await _pendingPlanChangeStore.read();
      if (value == null) return;
      final data = jsonDecode(value);
      if (data is! Map<String, dynamic> ||
          data['version'] != 1 ||
          data['store'] != _storeName ||
          data['binding'] is! String ||
          (data['binding'] as String).isEmpty ||
          data['targetPlan'] is! String ||
          !const {'standard', 'premium'}.contains(data['targetPlan']) ||
          data['idempotencyKey'] is! String ||
          !RegExp(
            r'^[A-Za-z0-9._~-]{16,128}$',
          ).hasMatch(data['idempotencyKey'] as String) ||
          (data['intentId'] != null &&
              (data['intentId'] is! String ||
                  (data['intentId'] as String).length < 32 ||
                  (data['intentId'] as String).length > 128)) ||
          (data['productId'] != null &&
              (data['productId'] is! String ||
                  (data['productId'] as String).isEmpty)) ||
          (data['expiresAtMs'] != null &&
              (data['expiresAtMs'] is! int ||
                  (data['expiresAtMs'] as int) <= 0)) ||
          data['storeOutcomeUnknown'] is! bool) {
        throw const FormatException('Invalid pending plan-change state');
      }
      _pendingPlanChangeBinding = data['binding'] as String;
      _pendingPlanChangeTarget = Plan.values.firstWhere(
        (plan) => plan.name == data['targetPlan'],
      );
      _pendingPlanChangeIdempotencyKey = data['idempotencyKey'] as String;
      _pendingPlanChangeIntentId = data['intentId'] as String?;
      _pendingPlanChangeProductId = data['productId'] as String?;
      _pendingPlanChangeExpiresAtMs = data['expiresAtMs'] as int?;
      _planChangeStoreOutcomeUnknown = data['storeOutcomeUnknown'] as bool;
    } on Object {
      _pendingPlanChangeStateLoadFailed = true;
    }
  }

  Future<void> _ensurePendingPlanChangeLoaded() async {
    await _pendingPlanChangeStateLoaded;
    if (_pendingPlanChangeStateLoadFailed) {
      throw StoreSubscriptionFailure.unavailable;
    }
  }

  Future<void> _persistPendingPlanChange() async {
    final binding = _pendingPlanChangeBinding;
    final targetPlan = _pendingPlanChangeTarget;
    final idempotencyKey = _pendingPlanChangeIdempotencyKey;
    if (binding == null || targetPlan == null || idempotencyKey == null) {
      throw StoreSubscriptionFailure.unavailable;
    }
    try {
      await _pendingPlanChangeStore.write(
        jsonEncode({
          'version': 1,
          'store': _storeName,
          'binding': binding,
          'targetPlan': targetPlan.name,
          'idempotencyKey': idempotencyKey,
          'intentId': _pendingPlanChangeIntentId,
          'productId': _pendingPlanChangeProductId,
          'expiresAtMs': _pendingPlanChangeExpiresAtMs,
          'storeOutcomeUnknown': _planChangeStoreOutcomeUnknown,
        }),
      );
    } on Object {
      throw StoreSubscriptionFailure.unavailable;
    }
  }

  Future<void> _clearPendingPlanChange() async {
    try {
      await _pendingPlanChangeStore.delete();
    } on Object {
      throw StoreSubscriptionFailure.unavailable;
    }
    _pendingPlanChangeIntentId = null;
    _pendingPlanChangeProductId = null;
    _pendingPlanChangeIdempotencyKey = null;
    _pendingPlanChangeTarget = null;
    _pendingPlanChangeBinding = null;
    _pendingPlanChangeExpiresAtMs = null;
    _planChangeStoreOutcomeUnknown = false;
  }

  ({String intentId, String status, int expiresAtMs}) _readPlanChangeIntent(
    Response<Object?> response,
  ) {
    final data = response.data;
    if (response.statusCode != 200 ||
        data is! Map<String, Object?> ||
        data['intentId'] is! String ||
        (data['intentId'] as String).length < 32 ||
        !const {
          'issued',
          'awaiting_store',
          'completed',
          'reconcile_required',
        }.contains(data['status']) ||
        data['expiresAtMs'] is! int ||
        (data['expiresAtMs'] as int) <= 0) {
      throw StoreSubscriptionFailure.unavailable;
    }
    return (
      intentId: data['intentId'] as String,
      status: data['status'] as String,
      expiresAtMs: data['expiresAtMs'] as int,
    );
  }

  Future<void> dispose() async {
    await _subscription.cancel();
    await _updates.close();
  }
}
