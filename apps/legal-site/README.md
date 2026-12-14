# HaloLang 公開情報サイト

`apps/legal-site/` は利用規約・アプリのプライバシー情報・Webサイト閲覧者向けプライバシー告知・特定商取引法に基づく表記・アカウント削除・問い合わせ先を配信する、依存パッケージ不要の静的サイトです。アプリ規約とプライバシーの本文は `apps/mobile/assets/legal/` を唯一の原本として共有し、Webサイト専用文書は `apps/legal-site/legal-documents/` に置きます。

## ローカル確認

リポジトリルートで実行します。

```powershell
node --test apps/legal-site/test/build.node.mjs
node apps/legal-site/scripts/build.mjs --mode preview --out-dir apps/legal-site/_site
```

プレビューは開発用の草案であることを全ページに表示します。削除用Webフォームは未設定時に申請不可の案内を表示し、窓口メール未設定時はメールリンクを生成しません。`apps/legal-site/_site/` は生成物で、コミットしません。

## GitHub Pages 公開設定

公開先は GitHub Pages（プロジェクトサイト）を想定し、モバイルアプリ/APIとは別の workflow でデプロイします。GitHub リポジトリの **Settings → Pages → Build and deployment → Source** を **GitHub Actions** に設定し、`github-pages` Environment に公開承認者を登録してください。

正式公開前に、Repository variables に次を設定します。

| Variable | 内容 |
|---|---|
| `LEGAL_SITE_APPROVED` | 法務承認と公開窓口の確認が完了した後だけ `true` |
| `ACCOUNT_DELETION_VERIFIED` | 外部申請から本人確認・削除処理・完了案内まで運用確認した後だけ `true` |
| `ACCOUNT_DELETION_URL` | Cognito再認証を伴う削除フォームのHTTPS URL。クエリ・フラグメントなし |
| `APPROVED_LEGAL_VERSION` | アプリで承認する正式な文書版 |
| `SUPPORT_EMAIL` | 実際に監視・返信する公開メールアドレス |

`Legal site` workflow は Pull Request と `main` への変更でテスト・草案プレビューのビルドを行いますが、自動公開はしません。公開は `main` から手動実行し、`publish_approved` を明示的に有効にした上で、GitHub Environment の承認も必要です。production build は以下を検証し、満たさない場合は失敗します。

- 16の法務文書（4言語×アプリ規約・アプリプライバシー・商取引表示・Webサイトプライバシー）が草案・未承認表示や未確定事項を含まないこと
- サイトの承認版、モバイルの `currentLegalVersion` と `approvedLegalVersion` が一致すること
- 公開窓口メールが設定されていること
- Cognito再認証付き削除フォームのHTTPS URLが設定されていること。削除フォームの実装・運用確認は `ACCOUNT_DELETION_VERIFIED` による別ゲート

現在の `development-5` 文書は未承認のため、production build と公開は意図的にブロックされます。法務確認前に承認済みのように見えるページをストアへ提出しないでください。

GitHub Pages の標準 URL はリポジトリの公開状態と設定後に確定します。独自ドメインへ切り替える場合も、サイトの相対リンクはそのまま使えます。公開 URL は確定後に Play Console、App Store Connect、アプリ内の法務リンクへ登録してください。

## 削除申請

削除ページは、ログインできない利用者向けにCognito再認証付きの外部削除フォームへリンクします。URLは `ACCOUNT_DELETION_URL` で設定し、認証情報をクエリやフラグメントに含めないでください。現在このフォームは未実装・未検証であり、`ACCOUNT_DELETION_VERIFIED=true` を設定して公開してはいけません。フォームの本人確認、削除受付、バックエンド削除、完了案内を公開前に受入確認します。申請受付とバックエンド削除完了を区別し、ストア定期購入は別途解約が必要と案内します。
