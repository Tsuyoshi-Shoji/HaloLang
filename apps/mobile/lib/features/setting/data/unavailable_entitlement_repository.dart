import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/setting/domain/entitlement_repository.dart';

// サーバー連携前は Free や購入済みと推測せず、未確認を明示する。
class UnavailableEntitlementRepository implements EntitlementRepository {
  const UnavailableEntitlementRepository();

  @override
  Future<Result<Plan>> fetchPlan() async =>
      const Failure(FailureKind.unavailable);
}
