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
  const closedTestTermsByLanguage = {
    'ja': 'クローズドテスト特則（草案）',
    'en': 'Closed test terms (draft)',
    'zh': '封闭测试特别条款（草案）',
    'ko': '비공개 테스트 특칙(초안)',
  };
  const closedTestPrivacyByLanguage = {
    'ja': 'クローズドテストの情報取扱い（草案）',
    'en': 'Closed test data handling (draft)',
    'zh': '封闭测试的数据处理（草案）',
    'ko': '비공개 테스트의 정보 처리(초안)',
  };
  const restartConsentByLanguage = {
    'ja': 'アプリの再起動後は改めて同意を確認',
    'en': 'the app asks again after it restarts',
    'zh': '应用重新启动后也会再次确认',
    'ko': '앱이 다시 시작되면 동의 여부를 다시 확인',
  };
  for (final entry in allAgesByLanguage.entries) {
    test('${entry.key}の同梱文書を読むとき、対象年齢と候補バージョンが取得できる', () async {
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
      expect(documents.terms, contains(closedTestTermsByLanguage[code]));
      expect(documents.privacy, contains(closedTestPrivacyByLanguage[code]));
      expect(documents.terms, contains('halolang.help@gmail.com'));
      expect(documents.privacy, contains('halolang.help@gmail.com'));
      expect(documents.privacy, contains('ZDR'));
      expect(documents.privacy, contains(restartConsentByLanguage[code]));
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
