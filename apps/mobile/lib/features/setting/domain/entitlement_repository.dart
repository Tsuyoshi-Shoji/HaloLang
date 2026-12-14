import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';

abstract interface class EntitlementRepository {
  Future<Result<Plan>> fetchPlan();
}
