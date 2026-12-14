# セキュリティポリシー

## 脆弱性の報告

HaloLang の脆弱性を発見した場合は、**公開の Issue や SNS には投稿せず**、GitHub の [Private vulnerability reporting](https://docs.github.com/ja/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)（リポジトリの「Security」タブ →「Report a vulnerability」）から報告してください。

報告には、可能な範囲で以下を含めてください。

- 脆弱性の種類と影響
- 再現手順（端末・OS・アプリのバージョン）
- 概念実証（PoC）

## 対応方針

| 段階 | 目安 |
|------|------|
| 受領の連絡 | 3 営業日以内 |
| 初期評価（深刻度の判定） | 7 営業日以内 |
| 修正・リリース | 深刻度に応じて対応。Critical / High は最優先 |

修正の公開後、報告者の同意を得たうえで謝辞を掲載することがあります。

## 対象範囲

- HaloLang の iOS / Android アプリの最新版
- HaloLang のバックエンド API

他のユーザーのデータへのアクセス、サービスを妨害する行為（DoS）、ソーシャルエンジニアリングは行わないでください。

## 開発者向け

開発時に守るセキュリティ原則は [docs/security/security-principles.md](docs/security/security-principles.md) を参照してください。
