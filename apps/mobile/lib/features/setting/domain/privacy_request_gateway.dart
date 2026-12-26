enum PrivacyRequestFailure {
  invalid,
  authentication,
  rateLimited,
  conflict,
  unavailable,
}

sealed class PrivacyRequestResult<T> {
  const PrivacyRequestResult();
}

final class PrivacyRequestSuccess<T> extends PrivacyRequestResult<T> {
  const PrivacyRequestSuccess(this.value);

  final T value;
}

final class PrivacyRequestError<T> extends PrivacyRequestResult<T> {
  const PrivacyRequestError(this.failure, {this.retryAfter});

  final PrivacyRequestFailure failure;
  final Duration? retryAfter;
}

typedef PrivacyRequestCode = ({String code, DateTime expiresAt});

abstract interface class PrivacyRequestGateway {
  Future<PrivacyRequestResult<PrivacyRequestCode>> issue();

  Future<PrivacyRequestResult<void>> confirm({
    required String caseNumber,
    required String requestCode,
    required String idempotencyKey,
  });
}
