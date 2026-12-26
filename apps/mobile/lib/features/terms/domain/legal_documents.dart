const currentLegalVersion = 'development-7';

// 公開窓口・公開先が確定し、全言語の文面が正式承認されるまで未設定とする。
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
