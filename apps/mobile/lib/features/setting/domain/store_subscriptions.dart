import 'package:halolang/core/models/learning_preferences.dart';

typedef SubscriptionOffer = ({Plan plan, String price, bool hasTrial});

enum SubscriptionUpdate { pending, canceled, verified, unverified, unavailable }

abstract interface class StoreSubscriptions {
  Stream<SubscriptionUpdate> get updates;
  Future<List<SubscriptionOffer>> loadOffers();
  Future<void> buy(Plan plan);
  Future<void> changePlan(Plan targetPlan);
  Future<void> restore();
}

enum StoreSubscriptionFailure implements Exception {
  unavailable,
  unverified,
  salesPaused,
}
