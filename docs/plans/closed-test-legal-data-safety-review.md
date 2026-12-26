# クローズドテスト向け 問い合わせ・法務・データ セーフティ確認（エージェント5）

作成：2026-12-24（Fleet エージェント5）。更新：2026-12-25（2回目のFleet。外部AI一括同意の統合、配布エントリポイントの確認、公開前確認表を反映。§3・§5・§8・§9）。本書は**ローカルのコード・文書を照合した結果**であり、法的承認、ストア審査の証跡、実環境での受入には当たらない。商用 No-Go、問い合わせ受付の固定拒否、販売停止、商用通話の無効化を維持する。推測を含む箇所は「未確認」と明記する。

凡例：**確定**＝コード・文書の証拠で確認済み／**保留**＝契約・実設定・ビルドの確認待ち／**前提**＝記載の条件を満たす場合に限り成り立つ。

## 1. 問い合わせ・個人情報請求の現行導線

### 1.1 アプリから到達できる範囲

| 経路 | 到達可否 | 証拠 |
|---|---|---|
| `ContactScreen`（メール入力欄あり） | **到達不可**（確定）。lib 内のどこからも参照されていない。`ContactGateway` の lib 側実装もない（テストの偽実装のみ） | `apps\mobile\lib\features\setting\presentation\pages\contact_screen.dart` |
| `MockContactScreen`（入力欄はあるが、送信は模擬通知のみ） | **配布ビルドからは到達不可**（ソース上で確定、2026-12-25）。import しているのは `mock_app.dart` だけで、`mock_app.dart` を import しているのは `main_mock.dart` だけ。`main.dart` の import 経路には含まれない。配布手順の `flutter build appbundle`（`apps\mobile\README.md:130`）は `-t` を指定しないため、既定の `lib\main.dart` が使われる。`-t lib\main_mock.dart` は web の模擬ビルド（README:102,141）だけ | `mock_app.dart:135`、`main_mock.dart:2,5`。実際の AAB で確認するのは親（§9.2） |
| 設定 →「問い合わせ」→ `/setting/contact` → `PrivacyRequestScreen` | `ENABLE_PRIVACY_REQUESTS` を dart-define で指定し、かつ Gateway が登録されている場合だけ表示される（既定は非表示） | `dependencies.dart:174`、`app_router.dart:206-243`、`setting_screen.dart:229-235` |
| 外部ブラウザーの公開フォーム | `openExternalContactForm(CONTACT_FORM_URL)`。https のみ許可、クエリ・フラグメント不可、`LaunchMode.externalApplication` で開く。アプリ内に入力欄は置かない | `external_contact_form` 系、019設計書:10 |

結論：配布アプリには**問い合わせの入力欄がない**。メールアドレスなどは、外部ブラウザー上の公開 Web フォーム（オープンウェブ）でのみ入力される。請求コードの発行・確認（`/v1/privacy-request-codes`、`/confirmations`）は、上記フラグが有効な場合に限ってアプリから送信される。

### 1.2 サーバー側の状態（すべてローカルコードの確認）

| 項目 | 状態 | 証拠 |
|---|---|---|
| 受付の固定拒否 | 本番でもローカルでも `CONTACT_API_ENABLED=true` を例外で拒否する。SAM のルール `ContactApiReleaseBlocked` で `EnableContactApi=false` を強制 | `api-runtime.ts:47-52`、`tests\api-runtime.test.ts:63-69`、`template.yaml:134-137` |
| 管理 API の固定拒否（**今回追加**） | `contactAdminReleaseBlocked = true` のとき、`handler` の先頭で 503 `{"error":"UNAVAILABLE"}`（`no-store`）を返す。DynamoDB・KMS には一切触れない | `contact-admin-lambda.ts:27,45`、`tests\contact-admin-lambda.test.ts` |
| 公開 API のレート制限 | ネットワーク指紋（IP のハッシュ）ごとに 1時間3件・1日10件。請求コードは端末認証必須で 1分20件 | `chat-api.ts:332-335,994-995,1018` |
| 30日保持 | ケースと通知の `ttlAt` は受付から30日、冪等記録は24時間。請求コードの期限も30日、発行は1日3回まで | `contact-repository.ts:34,89`、`contact-api.ts:127` |
| 期限後の封止 | 一覧・詳細では、読み取り後・復号前・返却前に毎回 `ttlAt > now` を確認する | `contact-admin-repository.ts:104,111,258` |
| 削除の再試行 | 期限削除サイクルは、checkpoint・再開・失敗時の処理をローカルで実装済み。runtime・定期実行・監視には未接続 | release-readiness.md:9,13 |
| 保全の例外 | 購入削除が `pending_review` の間は、それ以外の詳細を拒否する。監査記録・処理証跡（PROOF）は本文を含めず90日保持 | `contact-admin-repository.ts:30` 付近 |
| 未接続の処理 | 照合済み匿名記録の完了処理（237行）、端末記録の開示（21行）、自動案内の配送（`contact-guidance-delivery.ts:22`） | 同左 |
| 通知 | 送信前に毎回、期限・完了を再確認する。5分間隔で最大4回。送る内容はケース番号と区分のみ。**送信者（SES など）の実装がなく、定期実行の Lambda も template にないため停止状態** | `contact-notifier.ts` |
| 暗号・秘匿 | 本文・返信先は KMS で暗号化。請求コードは256bitの乱数で、SHA-256 のハッシュのみ保存。CORS は許可した https origin のみ | `contact-api.ts:155-156` |

### 1.3 実受付を開始する条件（すべて未達）

1. 通知の送信者、maintenance・期限削除の定期実行、耐久 cursor、監視・アラートを runtime と SAM に接続し、実配送を試験する。
2. WAF・ボット確認（CAPTCHA）、生 IP を永続化しないこと、不正事案を仮名化して30日保持することを、本番設定で確認する。
3. 管理画面の Cognito MFA、Google Workspace の返信運用と保持設定を確認する。
4. 公開フォームの URL（`CONTACT_FORM_URL`）と `CONTACT_API_ORIGIN` を確定し、法務文書の承認版を公開する（§4）。
5. 照合済み匿名記録の削除・開示、自動案内の配送を接続する。
6. 承認を得て、次の3つを**同時に**解除する：api-runtime の例外、`ContactApiReleaseBlocked`、`contactAdminReleaseBlocked`。
7. 段階7の受入（§6）を記録し、P0-03 を完了させる。

## 2. 法務文書と実装の突き合わせ（未確定事項の一覧）

対象：`privacy_ja.txt`・`terms_ja.txt`（development-7）、サイト専用文書（development-5）。いずれも**未承認の草案**。

| 項目 | 文書の記載 | 実装・予定 | 状態・差異 |
|---|---|---|---|
| AI事業者 | チャットは OpenAI（privacy:7,11）。通話は Qwen と OpenAI Moderation の予定（privacy:13） | `openai-client.ts:31,68`（https）、`store: false`（75行）。Qwen は wss | 契約主体・ZDR・学習利用・再委託は**未確認**（P0-06） |
| 処理地域 | AWS 東京は計画段階。OpenAI・Google の地域は断定しない | template のリージョンは配備時に決まる | **未確定** |
| 保持 | 会話は端末内90日（terms:11）。利用量・濫用対策記録90日、購入1年、会計7年（privacy:17）。問い合わせ30日（privacy:15） | 端末記録 TTL 90日（`device-repository.ts:14`）。問い合わせ30日。AI報告は requestId と理由を30日（`user-operations-repository.ts:51-76`） | **AI報告の30日保持が文書に記載されていない** |
| 共有・委託 | OpenAI・ストア・問い合わせ基盤 | Play Integrity・App Attest・Block Store を使用（`DeviceChannelHandler.kt:4-10,36-38`） | **Play Integrity・App Attest・Block Store の記載がない** |
| 未成年 | 日本向け・全年齢、年齢確認なし（privacy:3、terms:5） | 年齢ゲートなし | 保護者の同意や、OpenAI など外部事業者の年齢条件との整合が**未確定** |
| 課金・返金・解約 | 価格は予定。解約・返金はストアの手続きに従う（terms:7-9） | 販売停止中（`salesOpen:false`） | 価格・無料体験・利用枠は**未確定** |
| 削除 | 端末内の削除、問い合わせからの請求（terms:11、privacy:19） | 照合済み匿名記録の削除は未接続 | 削除請求の窓口は**停止中** |
| 問い合わせ先・運営者・準拠法 | 法務確認中（terms:15、website_privacy:17） | 公開用の変数が未設定 | **未確定** |
| 特商法の開示期限 | `content.mjs:16,85` は「原則5日以内」 | 019設計書:96 は「2営業日以内」 | **不整合**。どちらを正とするか、親・法務の判断が必要 |
| 会話の振り返り | privacy に記載なし。同意画面は「外部のAIサービス」とだけ記載 | `ENABLE_CHAT_FEEDBACK` が有効なとき `/v1/feedback/*` に送信（`dependencies.dart:244`）。サーバーは発話テキスト（3〜120件、合計12,000字以内）を OpenAI Moderation で検査し、OpenAI Responses で生成した後、出力も再検査する（`chat-api.ts:448-462,531-555`、`openai-client.ts:31,68,75`）。結果は応答として返すだけで、サーバーには保存しない（排他ロックのみ）。商用では有料プランに限る（`chat-api.ts:474`） | **記載漏れ**。差分案は `r2-agent5-legal-diffs.md` の A-3 |

## 3. データ セーフティの種類別分類（Google Play）

前提：配布 AAB は `main.dart` から起動する（ソース上で確定。§1.1）。`ENABLE_STORE_BILLING`・`ENABLE_PRIVACY_REQUESTS`・`ENABLE_CHAT_FEEDBACK` の扱いは、親が作るビルド定義に従う（**未確認**）。リリースの DI では通話が `UnavailableRealtimeCallClient` になる（`dependencies.dart:289`）。2026-12-25 から、チャット・振り返り・通話の外部 AI 送信は、外部AI一括同意（`ExternalAiConsent`、`core\storage\external_ai_consent.dart`）の現行版に同意した場合だけ許可される。同意を読み込めない場合も送信を拒否する（`allowsExternalSend`）。

| データ種類（Console） | 収集 | 共有 | 任意/必須 | 一時処理 | 目的 | 証拠 | 状態 |
|---|---|---|---|---|---|---|---|
| デバイスまたはその他のID（匿名端末ID・短期トークン） | はい | 保留（AWS は委託先の例外に当たる見込みで**未確認**。Play Integrity のトークン要求が「共有」に当たるかは**未確認**。Block Store は `setShouldBackupToCloud(false)` で、端末の Google Play 開発者サービス領域に置く） | 必須（外部AI同意の有無に関係なく、API 利用のため起動時に発行） | いいえ | アプリの機能、不正防止・セキュリティ・コンプライアンス | `/v1/device/tokens`、`device-repository.ts:14`、`DeviceChannelHandler.kt:68,77-88,101`、`build.gradle.kts:92,94` | 収集は確定、共有は保留 |
| アプリ内メッセージ（チャット本文・履歴の文脈、振り返りに送る発話） | はい（外部AIに同意した場合のみ） | 保留（OpenAI への送信が委託先の例外に当たるかは契約確認後） | 判断待ち（§9.5 判断1。推奨は「必須」のまま） | いいえ（親の確定方針） | アプリの機能 | `dio_ai_chat_client.dart:150-170`、`openai-client.ts:68`、`chat-api.ts:531-555`、`external_ai_consent_gated_chat_client.dart` | 収集は確定、共有と任意/必須は保留 |
| その他のアプリ内アクティビティ（学習言語・モード・職業コード・場面ID・語彙ID、AI報告の理由） | 候補 | 保留 | 必須 | 保留 | アプリの機能、安全性 | 同上、`/v1/ai-reports`（requestId と理由4種のみ、30日：`user-operations-repository.ts:10,51-72`） | **保留**（区分の判定が必要） |
| 購入履歴 | 候補 | 保留 | 必須（購入時） | いいえ | アプリの機能 | `/v1/billing/*`（`ENABLE_STORE_BILLING`） | **前提**：課金ありのビルドなら選択する |
| ユーザーID | いいえの見込み | — | — | — | — | アカウントなし（terms:5） | 見込み（**未確認**：匿名端末IDとの区分を最終確認する） |
| メールアドレス・氏名・問い合わせ本文 | 選択しない | — | — | — | — | 外部ブラウザーのオープンウェブのみ。アプリ内の入力画面は配布ビルドから到達不可（§1.1） | 確定 |
| 音声 | 選択しない見込み | — | — | — | — | 通話が無効（`dependencies.dart:289`）。同意画面は「音声通話（提供時）」として説明するのみ | **前提**：AAB で通話が無効であること |
| 写真・表示名 | 選択しない | — | — | — | — | 端末内のみ。チャット要求に含まれない | 確定（画像ピッカー SDK の挙動は**未確認**） |
| クラッシュログ・診断 | 選択しない | — | — | — | — | クラッシュ・分析 SDK なし（`pubspec.yaml` に firebase・sentry・crashlytics 等なし、Android 依存は Block Store・Integrity のみ：`build.gradle.kts:92,94`、`google-services.json` なし。2026-12-25 確認） | 保留（統合 Manifest と依存の推移的 SDK は親が確認） |
| 広告ID | いいえの見込み | — | — | — | — | 広告 SDK なし | 保留（統合 Manifest は親が確認） |
| おおよその位置情報・IP | 選択しない見込み | — | — | — | — | IP はハッシュ化してレート制限にのみ使用（`chat-api.ts:332-335`） | **保留**（API Gateway・Lambda の実ログ設定を確認） |

転送時の暗号化：アプリの API は https のみ許可（`dependencies.dart:467`）。検証用の WS は debug かつ wss のみ。Manifest の main に cleartext 設定はない。サーバーから外部への通信は https・wss。ただし Google Play services・Block Store・Play Integrity、画像ピッカー、ストア課金の経路は**未確認**のため、**保留**とする。

バックアップ：`allowBackup=true`。`data_extraction_rules.xml` で sharedpref（暗号鍵・端末ID）を除外し、会話 DB は no_backup に置く。

## 4. 法務ページ

### 4.1 構成（未公開・予定）

- 生成パスは `/{locale}/{page}/index.html`。locale は `ja`、`en`、`zh_Hans`、`ko`。
- page は `privacy`、`website-privacy`、`terms`、`commerce`、`deletion`、`support`。`/ja/contact/` は `CONTACT_API_ORIGIN` を設定した場合のみ生成する（`build.mjs:340-396`）。
- 予定URL（いずれも未公開）
  - 利用規約：`https://tsuyoshi-shoji.github.io/HaloLang/ja/terms/`
  - プライバシーポリシー（Console に入力する URL）：`https://tsuyoshi-shoji.github.io/HaloLang/ja/privacy/`（**未確認**。リポジトリ名の大文字小文字と Pages の設定に依存）
  - 削除：`.../ja/deletion/`、サポート：`.../ja/support/`

### 4.2 草案・承認ゲート

- 文書は development-7・development-5 の草案。本番ビルドは `LEGAL_SITE_APPROVED`、`APPROVED_LEGAL_VERSION`、`CONTACT_FORM_URL`、`CONTACT_API_ORIGIN`、`PUBLIC_SUPPORT_EMAIL`、`OPERATOR_PUBLIC_NAME` が揃わない限り失敗する。
- 公開 workflow（`.github\workflows\legal-site.yml:17-89`）は、main からの手動実行で `publish_approved=true` と `vars.LEGAL_SITE_APPROVED == 'true'` を必要とし、さらに `github-pages` Environment の承認を経て `deploy-pages` を実行する。
- GitHub Pages は未設定。公開は本エージェントの作業範囲外（禁止）。

### 4.3 ログイン不要・世界中から HTTPS でアクセスできることの確認手順（承認・公開後に実施）

1. Pages の設定で「Enforce HTTPS」を有効にし、リポジトリが Public であること（Private の Pages ではアクセス制御が付かないこと）を確認する。
2. `curl.exe -sSI https://tsuyoshi-shoji.github.io/HaloLang/ja/privacy/` が `200`、`content-type: text/html` を返すこと。`/ja/terms/` など全ページでも同様に確認する。
3. `curl.exe -sSI http://tsuyoshi-shoji.github.io/HaloLang/ja/privacy/` が `301` で https にリダイレクトされること。
4. ログアウトした状態・シークレットウィンドウで開き、ログイン画面や認証を求められないこと。
5. 日本以外の複数地域（VPN または外部の到達性確認サービス）から 200 を確認し、Google Play がクロールできること（`robots`・noindex で拒否していないこと）を確認する。
6. PDF や地域による制限がないこと、ページ内に運営者名・問い合わせ先・版が表示されていることを確認する。
7. 実施日時・URL・結果を release-readiness の P0-03 の証跡に記録する。

## 5. Google Play Console 最終回答案

| 設問 | 回答案 | 区分 | 根拠・条件 |
|---|---|---|---|
| ユーザーデータを収集・共有するか | はい | 確定（親） | 匿名端末ID・チャット本文 |
| 転送時に暗号化しているか | はい（見込み） | 保留 | §3：Google SDK などの経路を確認するまで |
| アカウント作成の方法 | アカウント作成をアプリで許可していない | 確定（親） | terms:5 |
| データ削除をリクエストする方法を提供しているか | いいえ | 前提 | 受付窓口が停止中。§1.3 を満たし、`/ja/deletion/` を公開したら「はい」に変更する |
| デバイスまたはその他のID | 収集・必須・一時処理でない／目的：アプリの機能、不正防止・セキュリティ・コンプライアンス／共有：保留 | 収集は確定、共有は保留 | §3 |
| アプリ内メッセージ | 収集・一時処理でない／目的：アプリの機能／任意か必須かは §9.5 判断1（推奨は必須）／共有：保留 | 収集は確定、その他は保留 | OpenAI との契約確認 |
| その他のアプリ内アクティビティ | 候補 | 保留 | 学習メタデータ・AI報告 |
| 購入履歴 | 収集（課金ありのビルドの場合） | 前提 | `ENABLE_STORE_BILLING` |
| ユーザーID | 選択しない | 見込み（未確認） | アカウントなし |
| メールアドレス・個人情報 | 選択しない | 確定（親） | オープンウェブのみ |
| 音声 | 選択しない | 前提 | 通話が無効な AAB |
| 写真・動画 | 選択しない | 見込み | 端末内のみ |
| クラッシュログ・診断 | 選択しない | 保留 | SDK なし（2026-12-25 にソースと Gradle で再確認）。統合 Manifest・推移的依存の確認後に確定 |
| 広告ID（広告 ID の設問） | いいえ | 保留 | 統合 Manifest で AD_ID 権限がないこと（親） |
| プライバシーポリシー URL | `https://tsuyoshi-shoji.github.io/HaloLang/ja/privacy/` | 前提 | 承認・公開と §4.3 の確認 |

## 6. 段階7の人手・外部受入と必要な承認

- 法務承認：privacy・terms・サイト文書の正式版1.0、運営者表示、準拠法、特商法の開示期限（5日か2営業日か）、未成年の扱い。
- 外部契約の確認（P0-06）：OpenAI（ZDR・学習・地域）、AWS、Google Workspace、Google Play services（Integrity・Block Store）。
- AWS 受入：問い合わせ API、WAF、Cognito MFA、通知の実配送、30日の物理削除、監視。
- GitHub Pages の公開承認と §4.3 の確認。
- 実機：配布 AAB の統合 Manifest、エントリポイント、dart-define、実際の通信先（https・wss）の確認。
- Console の回答と公開文書の一致確認（P0-07）。

## 7. 親が所有するファイルへの差分案（2026-12-24版）

2026-12-25 の状態：7.1 は親が反映済み。7.2〜7.5 は、2回目の差分案 `C:\Users\ihsoy\.copilot\session-state\1c0b4ecd-b605-46e6-aa28-e7e2bdcc2da7\files\r2-agent5-legal-diffs.md`（A・C・D）に置き換える。

### 7.1 `docs\plans\store-listing-disclosures.md:435`（問い合わせの行）【反映済み】

- 変更前：`| 問い合わせ本文・返信先 | アプリ内と公開Webフォームで区分・本文・任意の返信先を受け付け、サポート目的に利用。…`
- 変更後：`| 問い合わせ本文・返信先 | アプリ内に入力欄は置かず、アプリは外部ブラウザーで公開Webフォームを開くだけとする（オープンウェブのためアプリのデータ セーフティ申告対象外）。公開Webフォームで区分・本文・任意の返信先を受け付け、サポート目的に利用。個人情報請求ではアプリ発行の匿名請求コード（アプリからは発行・確認APIのみ送信）を受け取る。…`（以降は既存の文面のまま）

### 7.2 `apps\mobile\assets\legal\privacy_ja.txt:7`（匿名端末・チャット）の末尾に追記

- 変更前：`…会話本文はHaloLangサーバーに履歴として永続保存…`（既存の文面）
- 変更後（追記）：`端末の正当性確認と匿名端末IDの復元のため、AndroidではGoogle Play Integrity APIとBlock Store、iOSではApp Attestを利用し、各提供者の条件に従って処理されます。AIの応答を報告した場合は、要求IDと報告理由（本文は含めません）を受付から30日間保存します。`（**未確認**の内容を含むため、法務確認後に確定する）

### 7.3 `apps\legal-site\content.mjs:16`（および85行など各言語）

- 変更前：`…原則として請求から5日以内にメールで案内します。…`
- 変更後（019の設計書に合わせる場合）：`…原則として請求から2営業日以内にメールで案内します。…`。逆に019を「5日以内」に揃える案もある。どちらを正とするかは親・法務が判断する。

### 7.4 `docs\architecture\019_contact-api-design.md` と `apps\legal-site\README.md`

- 追記案：`問い合わせ管理APIの Lambda（contact-admin-lambda.ts）も、コード上の定数 contactAdminReleaseBlocked=true により、SAMの条件に関係なく503を返す。受付の固定拒否（api-runtime・ContactApiReleaseBlocked）と同時に、承認を得て解除する。`

### 7.5 `docs\plans\release-readiness.md`（2026-12-24のローカル進捗として追記）

- 追記案：`追加のローカル進捗（2026-12-24）：問い合わせ管理Lambdaにコードレベルの固定拒否（503、AWS非接触）を追加し、問い合わせ関連20ファイル168件・型検査が成功。配布アプリに問い合わせ入力欄がないこと（外部ブラウザーの公開フォームのみ）を確認し、データ セーフティの回答案を docs/plans/closed-test-legal-data-safety-review.md に整理した。実配送・公開・Console入力は未実施で、No-Goを維持する。`

## 8. GitHub Pages 公開前の確認表（利用規約・プライバシーポリシー）

公開・Pages 設定・Console 入力は行っていない。各行は公開の承認を得た後に親・責任者が実施し、結果を P0-03 に記録する。

| # | 確認項目 | 確認方法 | 合格基準 | 現状（2026-12-25） |
|---|---|---|---|---|
| 1 | 承認版であること | `apps\mobile\lib\features\terms\domain\legal_documents.dart` の `currentLegalVersion` と `approvedLegalVersion`、Actions 変数 `APPROVED_LEGAL_VERSION` | 3つが同じ版で、法務承認の記録がある | 未達：`development-7`・`null`（1行・4行） |
| 2 | 草案表示の扱い | 本番ビルドは、本文に草案・未承認の表示が残っていると失敗する（`build.mjs:10-11,268-269`）。プレビューは全ページに草案の注意書きを出す（`build.mjs:129-130,163-164`） | 公開物に草案の表示・注意書きがない。プレビュー（草案）は公開しない、ストアにも登録しない | ゲートは実装済み。プレビューを公開する経路はない（workflow は本番ビルドのみ） |
| 3 | 公開の手順ゲート | `.github\workflows\legal-site.yml:17-89` | main からの手動実行、`publish_approved=true`、`vars.LEGAL_SITE_APPROVED=='true'`、`github-pages` Environment の承認 | 実装済み。Pages は未設定 |
| 4 | 必須の変数 | `LEGAL_SITE_APPROVED`、`APPROVED_LEGAL_VERSION`、`CONTACT_FORM_URL`、`CONTACT_API_ORIGIN`、`PUBLIC_SUPPORT_EMAIL`、`OPERATOR_PUBLIC_NAME` | すべて設定され、ビルドが成功する | 未設定 |
| 5 | URL | 利用規約 `https://tsuyoshi-shoji.github.io/HaloLang/ja/terms/`、プライバシーポリシー `.../ja/privacy/`、削除 `.../ja/deletion/`、サポート `.../ja/support/`、特商法 `.../ja/commerce/` | 実際の URL がこの表と一致する（リポジトリ名の大文字小文字を含む）。Console・アプリ内リンク・ストア掲載が同じ URL を指す | 予定（未公開・**未確認**） |
| 6 | HTTPS | Pages の「Enforce HTTPS」。`curl.exe -sSI https://…/ja/privacy/` | `200`、`content-type: text/html`、証明書が有効 | 未実施 |
| 7 | http からの転送 | `curl.exe -sSI http://…/ja/privacy/` | `301` で同じパスの https へ転送される | 未実施 |
| 8 | ログイン不要 | リポジトリが Public であることを確認し、ログアウト状態・シークレットウィンドウで全ページを開く | 認証・ログイン画面・Cookie 同意の壁がない | 未実施 |
| 9 | 世界中からのアクセス | 日本以外の複数地域（VPN または外部の到達性確認サービス）から取得する | すべて `200`、地域による遮断がない | 未実施 |
| 10 | Google のクローラーが読めること | ページの `<meta name="robots">`、`robots.txt` | noindex・Disallow がない（build.mjs は robots を出力しない：2026-12-25 確認）。PDF ではなく HTML | 実装上は問題なし。公開後に確認 |
| 11 | 内容 | 各ページの本文 | 運営者名・問い合わせ先・版・発効日が表示され、アプリ内の同梱版と一致する。データ セーフティの回答（§5）と矛盾しない | 未達（運営者表示・問い合わせ先は法務確認中） |
| 12 | 4言語 | `/en/`・`/zh_Hans/`・`/ko/` の各ページ | 日本語版を正文とする旨が表示される。参考訳の版が日本語版と一致する | 未実施 |
| 13 | 記録 | 実施日時・URL・HTTP 応答・確認者 | release-readiness P0-03 に記録する | 未実施 |

## 9. 2回目（2026-12-25）の追加確認

### 9.1 外部AI一括同意の統合後の確認

- 同意の判定：未回答・拒否・旧版・読み込み失敗は、すべて送信不可になる（`external_ai_consent.dart` の `allowsExternalSend`）。fail closed を確認した。
- 同意画面の文言とプライバシーポリシー・ストア申告の整合を点検した。差分案は `r2-agent5-legal-diffs.md` の B。
  - 重要：`externalAiConsentIntro` は、外部AIを含めて「学習・品質改善に利用しない」と断定している。privacy:11（「学習利用されないとされているが、確認は未完了」）と食い違う。
  - 振り返りの処理先は OpenAI であることをサーバーのコードで確認した（§2）。同意画面は「外部のAIサービス」とだけ書いているので、明示する案を出した。
  - 日本語・韓国語の「当社」「당사」は、個人運営で運営者表示が未確定の現状と合わない。
- プライバシーポリシーの追記案（外部AI一括同意、振り返り、Play Integrity・App Attest・Block Store、AI報告30日）は `r2-agent5-legal-diffs.md` の A。

### 9.2 配布エントリポイント

- ソース上で確定：配布手順の `flutter build appbundle --release …`（`apps\mobile\README.md:130`）は `-t` を指定しないため `lib\main.dart` が使われる。`main.dart` から `mock_app.dart`・`mock_contact_screen.dart`・`contact_screen.dart` への import 経路はない。`main_mock.dart` を指定するのは web の模擬ビルドだけ（README:102,141）。CI は `flutter build apk --debug`（`ci.yml:130`）のみ。
- 実際の AAB での確認（親が行う。担当はビルドしない）：署名済み AAB を作る実際のコマンドに `-t`・`--target` がないことをビルド記録に残す。Dart コードは AOT でまとめてコンパイルされるため、ファイル単位で中身を検証するのは難しい。ビルドコマンドの記録を証拠とする。

### 9.3 リリースビルドの法務ゲートとクローズドテスト

- `main.dart` は、リリースビルドで `currentLegalVersion != approvedLegalVersion` のとき、端末内 DB を開かず、理由だけを表示する（`main.dart` 冒頭、`apps\mobile\README.md:13`）。現状は `approvedLegalVersion = null` なので、**今の状態で作った AAB は、クローズドテストでも起動画面から先に進めない**。
- このため、クローズドテストの前に法務文書の承認版（または、テスト用として承認した版）を決める必要がある（判断2）。

### 9.4 データ セーフティ回答表の更新点（§3・§5 に反映済み）

- アプリ内メッセージ：外部AIに同意した場合だけ収集する。振り返りに送る発話も含める。任意か必須かは判断1。
- デバイスなどのID：同意とは関係なく、起動時に発行する（必須）。Block Store はクラウドへのバックアップを無効にしている。
- クラッシュ：クラッシュ・分析 SDK がないことを、pubspec と Gradle で再確認した。統合 Manifest と推移的依存の確認は親が行う。
- 問い合わせ：アプリ内の入力画面は、配布ビルドから到達できない（§1.1）。

確定に必要な証拠（保留の項目）

| 保留の項目 | 確定に必要な証拠 | 担当 |
|---|---|---|
| ID・メッセージの「共有」 | OpenAI・AWS の契約が委託（サービス提供者）に当たるという確認。Play Integrity の扱いについての Google の一次資料 | 責任者（P0-06） |
| 転送時の暗号化 | 統合 Manifest（cleartext を許可していない）、リリース AAB の通信先がすべて https・wss であること（実機でのプロキシ観察など） | 親（実機は別途承認） |
| クラッシュ・広告ID | リリース AAB の統合 Manifest、依存の一覧（`AD_ID`、Firebase 系がないこと） | 親 |
| 購入履歴・振り返り | テストで使うビルドの dart-define（`ENABLE_STORE_BILLING`、`ENABLE_CHAT_FEEDBACK`、`ENABLE_PRIVACY_REQUESTS`） | 親・責任者（テスト範囲） |
| IP | API Gateway・Lambda のアクセスログの設定 | 親（AWS 照会は別途承認） |
| 削除請求 | 問い合わせ受付の開始条件（§1.3）を満たすこと | 責任者 |

### 9.5 責任者の判断事項（選択肢・影響・推奨案。確定はしない）

**判断1：データ セーフティで、アプリ内メッセージを「任意」とするか「必須」とするか**

| 案 | 影響 | 評価 |
|---|---|---|
| 必須 | 同意しなくても使える A案 と比べると、表示は保守的（実態より強い表示）。虚偽にはならない | **推奨**（チャットはアプリの中心機能で、親の既存方針とも一致） |
| 任意 | 拒否しても先へ進める実装とは一致する。ただし、同意しないとチャットが使えないので、「任意」の表示が利用者の誤解を招くおそれがある | 一次資料で定義を確認したうえで検討 |

**判断2：クローズドテストで使う法務文書の版（§9.3）**

| 案 | 内容 | 影響 | 評価 |
|---|---|---|---|
| A | 正式版1.0 の承認を得てから、クローズドテストを始める | 遅れるが、ゲートを変更する必要がない。公開 URL も正式版になる | **推奨** |
| B | テスト範囲に限った版（例：`closed-test-1`）を法務が承認し、その版を `approvedLegalVersion` と Pages の変数に設定する | コードの判定ロジックはそのまま。正式版で再同意が必要。テスト版の公開ページにも草案の表示は残せない（本番ビルドのゲート）。テスト範囲の文面の法務確認が必要 | 次点 |
| C | リリースビルドの法務ゲートを、テスト用に緩める | ゲートが弱くなる。契約の固定条件に反するおそれがある | 非推奨 |

**判断3：外部AI同意を撤回する導線**

| 案 | 内容 | 影響 | 評価 |
|---|---|---|---|
| A | 設定画面に「外部AI処理の同意」を追加し、確認・撤回できるようにする（担当6・親の実装、ARB の追加） | 利用者の分かりやすさが上がる。文面で「設定から撤回できる」と書ける | **推奨**（正式版まで） |
| B | クローズドテストでは導線を追加せず、文面で「撤回方法は正式版までに定める」と書く | 実装は不要。テストの参加者への説明が必要 | クローズドテストに限るなら可 |

**判断4：特商法の開示期限** — `r2-agent5-legal-diffs.md` の C（推奨は案A：「原則5日以内」に統一し、019 だけを修正）。

### 9.6 2回目の検証

- 担当の変更は文書（本書と session-state の差分案）だけで、コード・テストの変更はない。
- `npx vitest run tests/contact`（services\api）と、法務サイトの `node --test` を、回帰確認として再実行した（結果は最終報告に記載）。
