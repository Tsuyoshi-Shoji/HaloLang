import 'package:halolang/core/errors/result.dart';
import 'package:halolang/features/terms/domain/legal_document_repository.dart';
import 'package:halolang/features/terms/domain/legal_documents.dart';

class LoadLegalDocumentsUseCase {
  const LoadLegalDocumentsUseCase(this._repository);

  final LegalDocumentRepository _repository;

  Future<Result<LegalDocuments>> call(String languageCode) =>
      _repository.load(languageCode);
}
