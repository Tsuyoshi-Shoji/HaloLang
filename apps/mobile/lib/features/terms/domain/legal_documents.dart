const currentLegalVersion = '1.0.0';

// 全言語の文面と本番条件の確認後、運営者が公開を承認するまで未設定とする。
const String? approvedLegalVersion = null;

class LegalDocuments {
  const LegalDocuments({
    required this.terms,
    required this.privacy,
    required this.version,
  });

  final String terms;
  final String privacy;
  final String version;
}
