import 'package:halolang/core/errors/result.dart';
import 'package:halolang/features/terms/domain/legal_documents.dart';

abstract interface class LegalDocumentRepository {
  Future<Result<LegalDocuments>> load(String languageCode);
}
