import 'package:dio/dio.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/features/setting/domain/privacy_request_gateway.dart';

const _maximumJstDailyRetryAfterSeconds = 86400;

bool _hasExactKeys(Map<dynamic, dynamic> body, Set<String> expected) =>
    body.length == expected.length &&
    body.keys.every((key) => key is String && expected.contains(key));

class DioPrivacyRequestGateway implements PrivacyRequestGateway {
  const DioPrivacyRequestGateway(this._api);

  final ApiClient _api;

  PrivacyRequestError<T> _failure<T>(int? status, String? retryAfter) {
    final seconds = int.tryParse(retryAfter ?? '');
    final isValidRetryAfter =
        seconds != null &&
        seconds > 0 &&
        (status != 429 || seconds <= _maximumJstDailyRetryAfterSeconds);
    return PrivacyRequestError(switch (status) {
      400 || 413 => PrivacyRequestFailure.invalid,
      401 => PrivacyRequestFailure.authentication,
      409 => PrivacyRequestFailure.conflict,
      429 => PrivacyRequestFailure.rateLimited,
      _ => PrivacyRequestFailure.unavailable,
    }, retryAfter: isValidRetryAfter ? Duration(seconds: seconds) : null);
  }

  @override
  Future<PrivacyRequestResult<PrivacyRequestCode>> issue() async {
    try {
      final response = await _api.request(
        'POST',
        '/v1/privacy-request-codes',
        data: <String, Object>{},
      );
      final body = response.data;
      if (response.statusCode == 201 &&
          body is Map &&
          _hasExactKeys(body, {'requestCode', 'expiresAt'})) {
        final code = body['requestCode'];
        final expiry = body['expiresAt'];
        if (code is String &&
            RegExp(r'^[A-Za-z0-9_-]{43}$').hasMatch(code) &&
            expiry is int &&
            expiry > 0 &&
            expiry <= 253402300799) {
          return PrivacyRequestSuccess((
            code: code,
            expiresAt: DateTime.fromMillisecondsSinceEpoch(
              expiry * 1000,
              isUtc: true,
            ),
          ));
        }
      }
      return _failure(
        response.statusCode,
        response.headers.value('retry-after'),
      );
    } on ApiAuthFailure {
      return const PrivacyRequestError(PrivacyRequestFailure.authentication);
    } on DioException {
      return const PrivacyRequestError(PrivacyRequestFailure.unavailable);
    }
  }

  @override
  Future<PrivacyRequestResult<void>> confirm({
    required String caseNumber,
    required String requestCode,
    required String idempotencyKey,
  }) async {
    try {
      final response = await _api.request(
        'POST',
        '/v1/privacy-request-confirmations',
        idempotencyKey: idempotencyKey,
        data: {'caseNumber': caseNumber, 'requestCode': requestCode},
      );
      final body = response.data;
      if (response.statusCode == 200 &&
          body is Map &&
          _hasExactKeys(body, {'status'}) &&
          body['status'] == 'confirmed') {
        return const PrivacyRequestSuccess(null);
      }
      return _failure(
        response.statusCode,
        response.headers.value('retry-after'),
      );
    } on ApiAuthFailure {
      return const PrivacyRequestError(PrivacyRequestFailure.authentication);
    } on DioException {
      return const PrivacyRequestError(PrivacyRequestFailure.unavailable);
    }
  }
}
