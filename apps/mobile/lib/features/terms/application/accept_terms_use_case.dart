import 'package:halolang/core/errors/result.dart';
import 'package:halolang/features/splash/domain/startup_repository.dart';
import 'package:halolang/features/terms/domain/legal_documents.dart';

class AcceptTermsUseCase {
  const AcceptTermsUseCase(this._repository);

  final StartupRepository _repository;

  Future<Result<void>> call(LegalDocuments documents) {
    if (documents.version != currentLegalVersion ||
        documents.terms.trim().isEmpty ||
        documents.privacy.trim().isEmpty) {
      return Future.value(const Failure(FailureKind.document));
    }
    return _repository.acceptLegalVersion(documents.version);
  }
}
