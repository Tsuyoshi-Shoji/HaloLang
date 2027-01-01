import 'package:dio/dio.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/features/setting/domain/entitlement_repository.dart';

/// 通話画面だけで使用する。購入状態やチャットのプランには反映しない。
class ClosedTestCallEntitlement implements EntitlementRepository {
  const ClosedTestCallEntitlement(this._api);

  final ApiClient _api;

  @override
  Future<Result<Plan>> fetchPlan() =>
      _fetchValidationAccess(_api, '/v1/calls/access', Plan.premium);
}

class LocalValidationCallEntitlement implements EntitlementRepository {
  const LocalValidationCallEntitlement(this._api);

  final ApiClient _api;

  @override
  Future<Result<Plan>> fetchPlan() =>
      _fetchValidationAccess(_api, '/v1/validation/call-access', Plan.premium);
}

class LocalValidationFeedbackEntitlement implements EntitlementRepository {
  const LocalValidationFeedbackEntitlement(this._api);

  final ApiClient _api;

  @override
  Future<Result<Plan>> fetchPlan() => _fetchValidationAccess(
    _api,
    '/v1/validation/chat-feedback-access',
    Plan.standard,
  );
}

Future<Result<Plan>> _fetchValidationAccess(
  ApiClient api,
  String path,
  Plan plan,
) async {
  try {
    final response = await api.request('GET', path);
    if (response.data case {'allowed': true} when response.statusCode == 200) {
      return Success(plan);
    }
  } on DioException {
    return const Failure(FailureKind.unavailable);
  } on ApiAuthFailure {
    return const Failure(FailureKind.unavailable);
  }
  return const Failure(FailureKind.unavailable);
}
