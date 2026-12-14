import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/setting/domain/entitlement_repository.dart';

class FetchEntitlementUseCase {
  const FetchEntitlementUseCase(this._repository);

  final EntitlementRepository _repository;

  Future<Result<Plan>> call() => _repository.fetchPlan();
}
