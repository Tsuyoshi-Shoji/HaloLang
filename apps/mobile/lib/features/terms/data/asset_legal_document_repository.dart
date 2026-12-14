import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/logging/app_logger.dart';
import 'package:halolang/features/terms/domain/legal_document_repository.dart';
import 'package:halolang/features/terms/domain/legal_documents.dart';

class AssetLegalDocumentRepository implements LegalDocumentRepository {
  const AssetLegalDocumentRepository(this._bundle);

  final AssetBundle _bundle;

  @override
  Future<Result<LegalDocuments>> load(String languageCode) async {
    final code = switch (languageCode) {
      'ja' || 'en' || 'ko' => languageCode,
      'zh' => 'zh_Hans',
      _ => 'en',
    };
    try {
      final terms = await _bundle.loadString('assets/legal/terms_$code.txt');
      final privacy = await _bundle.loadString(
        'assets/legal/privacy_$code.txt',
      );
      if (terms.trim().isEmpty || privacy.trim().isEmpty) {
        AppLogger.warning('legal_document_empty');
        return const Failure(FailureKind.document);
      }
      return Success(
        LegalDocuments(
          terms: terms,
          privacy: privacy,
          version: currentLegalVersion,
        ),
      );
    } on FlutterError {
      AppLogger.warning('legal_document_load_failed');
      return const Failure(FailureKind.document);
    } on FormatException {
      AppLogger.warning('legal_document_encoding_invalid');
      return const Failure(FailureKind.document);
    }
  }
}
