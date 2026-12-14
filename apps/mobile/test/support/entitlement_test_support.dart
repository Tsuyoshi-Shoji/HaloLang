import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/setting/application/fetch_entitlement_use_case.dart';
import 'package:halolang/features/setting/domain/entitlement_repository.dart';

FetchEntitlementUseCase testFetchEntitlement(Plan? plan) =>
    FetchEntitlementUseCase(_FixedEntitlementRepository(plan));

class _FixedEntitlementRepository implements EntitlementRepository {
  const _FixedEntitlementRepository(this.plan);

  final Plan? plan;

  @override
  Future<Result<Plan>> fetchPlan() async {
    final confirmedPlan = plan;
    return confirmedPlan == null
        ? const Failure(FailureKind.unavailable)
        : Success(confirmedPlan);
  }
}
