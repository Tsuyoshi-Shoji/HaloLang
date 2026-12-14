import 'package:halolang/core/errors/result.dart';

abstract interface class CallConsentRepository {
  Future<Result<bool>> hasCurrentConsent();
  Future<Result<void>> acceptCurrentNotice();
}
