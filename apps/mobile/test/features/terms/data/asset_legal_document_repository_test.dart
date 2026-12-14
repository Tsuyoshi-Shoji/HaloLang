import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/features/terms/data/asset_legal_document_repository.dart';
import 'package:halolang/features/terms/domain/legal_documents.dart';

import '../../../support/startup_test_support.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const ageRequirementByLanguage = {
    'ja': '18歳以上',
    'en': '18 or older',
    'zh': '18周岁',
    'ko': '18세 이상',
  };
  for (final entry in ageRequirementByLanguage.entries) {
    test('${entry.key}の同梱文書を読むとき、対象年齢と暫定バージョンが取得できる', () async {
      final code = entry.key;
      final result = await AssetLegalDocumentRepository(rootBundle).load(code);
      final documents = (result as Success<LegalDocuments>).value;
      expect(documents.terms.split('\n').first, contains(currentLegalVersion));
      expect(
        documents.privacy.split('\n').first,
        contains(currentLegalVersion),
      );
      expect(documents.version, currentLegalVersion);
      expect(documents.terms, contains(entry.value));
      expect(documents.privacy, contains(entry.value));
    });
  }

  test('片方の本文が空のとき、文書の読み込みに失敗する', () async {
    final bundle = TestLegalBundle()..emptyPrivacy = true;
    expect(
      (await AssetLegalDocumentRepository(bundle).load('ja')
              as Failure<LegalDocuments>)
          .kind,
      FailureKind.document,
    );
  });
}
