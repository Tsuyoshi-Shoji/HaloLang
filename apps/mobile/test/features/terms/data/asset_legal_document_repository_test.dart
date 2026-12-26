import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/features/terms/data/asset_legal_document_repository.dart';
import 'package:halolang/features/terms/domain/legal_documents.dart';

import '../../../support/startup_test_support.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const allAgesByLanguage = {
    'ja': '全年齢',
    'en': 'all ages',
    'zh': '所有年龄段',
    'ko': '모든 연령',
  };
  for (final entry in allAgesByLanguage.entries) {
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
      expect(documents.privacy, contains('180'));
      expect(documents.terms, contains('900'));
      expect(documents.terms, contains('Qwen Realtime'));
      expect(documents.privacy, contains('Qwen Realtime'));
      expect(documents.terms, isNot(contains('930')));
      expect(documents.terms, isNot(contains('Cognito')));
      expect(documents.privacy, isNot(contains('Cognito')));
      expect(documents.privacy, isNot(contains('OpenAI Realtime API')));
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
