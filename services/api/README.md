# HaloLang チャット API

> **アカウントレス移行の途中段階**：HaloLang はアカウント・ログインを持たない構成へ移行中である。Cognito・アカウント削除・サーバー側の会話履歴 API・アプリ内問い合わせ API は撤去済みで、API は匿名端末認証（後述）で利用者を区別する。ただし、サーバー側の会話文脈の保存・振り返り・学習記録はまだ DynamoDB に残っており、**ステージ 2 で端末内保存へ移して撤去する予定**のため、最終仕様として扱わない。本書の SAM テンプレートと手順は暫定であり、インフラは後続ステージで CDK に置き換える。問い合わせはログイン不要の公開 API として後続ステージで作り直す（[019 問い合わせ・個人情報請求の受付設計](../../docs/architecture/019_contact-api-design.md)）。OpenAI Realtime / WebRTC を前提とする旧記述も残るため、これらを現行の商用方針や本番設定の根拠にしない。目標構成は[015 システム構成設計](../../docs/architecture/015_system-architecture.md)、原価保護は[018 原価保護・機能停止スイッチ設計](../../docs/architecture/018_cost-guard-design.md)、決定事項は[ストア掲載・開示ワークシート](../../docs/plans/store-listing-disclosures.md)、Go/No-Goは[リリース判定チェックリスト](../../docs/plans/release-readiness.md)を参照する。ローカル開発手順を含め、本番利用前に各項目を現行設計と照合する。

この API は学習用テキストチャットを提供します。履歴と現在のメッセージを生成前に、モデル応答全体を SSE 送信前にモデレーションします。ローカルは会話本文を永続保存しません。商用経路は現時点では匿名端末ごとに会話の直近文脈を DynamoDB に保存します（ステージ 2 で撤去予定）。

## ローカル HTTPS 動作確認

1. 有効期間 30 日のローカル証明書を生成します。

   ```powershell
   .\services\api\scripts\setup-local-https.ps1
   ```

   パスワード保護された秘密鍵と公開 CA 証明書は `%LOCALAPPDATA%\HaloLang\local-api` に保存され、リポジトリには書き込みません。証明書の期限が切れたらスクリプトを再実行してください。

2. 固定応答を返すローカル mock API を起動します。

   ```powershell
   . "$env:LOCALAPPDATA\HaloLang\local-api\local-api-env.ps1"
   npm run api:dev
   ```

   mock provider は外部 AI API を呼び出さず、利用者の入力に依存しない応答を返します。`OPENAI_API_KEY` が環境に残っていても、mock モードでは通話中継を起動しません。Lambda runtime では mock provider を起動できません。

3. Android 端末では USB デバッグを有効にして、次を実行します。

   ```powershell
   adb reverse tcp:8443 tcp:8443
   Set-Location apps\mobile
   $localCa = [Convert]::ToBase64String([IO.File]::ReadAllBytes("$env:LOCALAPPDATA\HaloLang\local-api\local-dev-ca.cer"))
   flutter run -d <device-id> --dart-define=CHAT_API_BASE_URL=https://localhost:8443 --dart-define="CHAT_API_LOCAL_CA_BASE64=$localCa"
   ```

   `adb` が PATH にない場合は Android SDK の `platform-tools\adb.exe` を使ってください。指定するのは公開 CA 証明書であり、秘密鍵や API キーを渡してはいけません。Flutter の通信はこの CA で `localhost` の証明書を検証します。ローカル認証と開発 CA 信頼設定は Flutter debug ビルド限定です。release ビルドでは通常のシステム証明書検証を使います。

4. ローカルから OpenAI を呼び出す場合は、API プロセスに `AI_PROVIDER_MODE=openai` と `OPENAI_API_KEY` を設定します。API キーをアプリ、`--dart-define`、またはコミット対象ファイルに含めないでください。`store: false` だけでは Zero Data Retention は保証されません。標準の不正利用監視ログは通常最大30日（例外あり）保持される場合があり、APIデータは明示的にオプトインしない限り学習に使われません。実ユーザーデータは、対象Project・Endpointの保持、学習利用、地域、契約条件を確認し、法務・セキュリティ承認を記録するまで送信しないでください。ZDRを利用する場合は別途適用条件を確認してください。

   開発用の OpenAI 通話 WebSocket 中継は旧方式のローカル検証専用です。v0.4 の Qwen 音声中継とは異なり、商用公開や Qwen の検証には使えません。

ローカル接続は Free プラン相当の組み合わせ（日本語・英語、daily、男性の声）のみを許可します。ストア購入・利用権 API は商用接続専用です。

ローカル（`CHAT_ENV=local`、Lambda 外）でも、チャット等の API には匿名端末アクセストークンが必要です。端末の登録情報とチャレンジはメモリ上の `MemoryDeviceRepository` に置き、プロセス終了で消えます。端末証明は `POST /v1/device/tokens` に `platform: "local"` と `attestation: "local-development"` を送る開発用検証器だけを使い、App Attest・Play Integrity は呼び出しません。`DEVICE_TOKEN_SECRET` を設定しなければ開発専用の固定鍵で署名します。この開発用検証器は Lambda では有効になりません。

## Qwen Realtime 接続 PoC

`services\api\scripts\qwen-poc.ts` は、検証専用の Qwen workspace に合成音声を1ターン送る独立した CLI です。既存の通話 API・Flutter に接続せず、サーバーは公開しません。既定では返答音声・字幕・本文は検査せず破棄し、再生・保存・表示しません。**安全性検査付き通話、音声中継、日次利用枠の実装ではなく、本番利用できません。**

実行すると外部 API の料金が発生する場合があります。検証環境・リージョン・保持条件・権限を確認し、承認された合成音声だけを使用してください。実ユーザーの音声や会話を送らないでください。`QWEN_POC_PCM_PATH` は WAV ではなくヘッダーなしの mono、16kHz、signed 16-bit little-endian PCM、10秒以内の検証ファイルです。声は [Qwen 公式一覧](https://www.alibabacloud.com/help/en/model-studio/omni-voice-list)から対象モデルで使えるものを指定します。

```powershell
$env:QWEN_POC_WORKSPACE = '<検証用 workspace ID>'
$env:QWEN_POC_REGION = 'ap-southeast-1'
$env:QWEN_POC_VOICE = 'Tina'
$env:QWEN_POC_PCM_PATH = '<合成音声の PCM ファイル>'
$env:QWEN_POC_CONFIRM_SYNTHETIC = 'yes'
$env:QWEN_POC_API_KEY = [System.Net.NetworkCredential]::new('', (Read-Host '検証用 API キー' -AsSecureString)).Password
npx tsx services\api\scripts\qwen-poc.ts
Remove-Item Env:\QWEN_POC_API_KEY
```

キーはサーバー側の環境変数に限定し、リポジトリ・Flutter・コマンド履歴に記載しません。検証終了後は環境変数を消去します。結果には音声入力長・応答音声のバイト数・時間・usage と、オプション検査時は照合・モデレーション結果を表示します。`firstAudioAfterCommitMs` は入力 commit から**未承認音声の初回到着**まで、`responseCompletedAfterCommitMs` は応答完了までの時間です。どちらも安全性承認後の再生開始までの遅延ではありません。料金や合格値として扱わず、ストア・請求・中継・検査費用を含む別途の実測が必要です。通信失敗時は自動再送しません。

追加の検証として、明示的に `QWEN_POC_CONFIRM_TRANSCRIPTION=yes`、`QWEN_POC_LANGUAGE`（下記の4言語）、`OPENAI_API_KEY`、AWS 認証を設定した場合のみ、Qwen の応答音声を Amazon Transcribe 東京リージョンに、Qwen 字幕とその文字起こしを OpenAI のテキストモデレーション API に送ります。入力は承認済みの合成音声だけに限定し、各事業者の処理場所・保持条件・費用を事前に確認してください。結果の `transcriptMatch` は Unicode NFC 正規化後の厳密一致、`moderationBlocked` はモデレーション結果です。いずれも音声安全性・字幕対応の証明ではなく、検査結果にかかわらず音声は破棄し、アプリに送信しません。実ユーザーのデータには使用しないでください。

2026-12-13 の合成音声による各1ターンの参考結果は、英語が厳密一致・検査約3.9秒、日本語が厳密不一致・検査約7.0秒でした。検査時間は Qwen の応答完了後からの時間であり、実機再生開始までの遅延ではありません。不一致の原因は未確認です。少数の単発結果から安全性・P95・採算を判定せず、不一致や検査失敗時に音声を解放しない設計と検証が必要です。

## Qwen 出力文字起こしの単独 PoC

`services\api\scripts\qwen-transcription-poc.ts` は、合成された検証音声を Amazon Transcribe の東京リージョンに送信する独立した CLI です。Qwen やアプリには接続せず、文字起こし本文・音声は表示、保存、再生しません。Amazon Transcribe は品質向上のためコンテンツを一時保存する場合があります。検証環境・権限・保持条件と費用を確認し、実ユーザーの音声や会話を送らないでください。音声は24kHz・16bit・mono の raw PCM、30秒以内です。

```powershell
$env:QWEN_TRANSCRIPTION_POC_CONFIRM_SYNTHETIC = 'yes'
$env:QWEN_TRANSCRIPTION_POC_PCM_PATH = '<合成音声の PCM ファイル>'
$env:QWEN_TRANSCRIPTION_POC_LANGUAGE = 'ja-JP'
$env:AWS_PROFILE = 'halolang-validation'
npx tsx services\api\scripts\qwen-transcription-poc.ts
```

使用できる言語は `ja-JP`、`en-US`、`zh-CN`、`ko-KR` です。出力は音声の長さ、処理時間、文字数だけです。これは字幕との照合、安全性検査、音声再生の承認ではなく、精度・遅延・原価の合格も意味しません。

## Qwen 検証通話中継（検証ユーザー限定・PC 上）

`services\api\scripts\qwen-validation-relay.ts` は、検証スタックの検証端末（`ValidationUnlimitedChatSubject` に設定した匿名端末 ID）だけが、debug アプリから Qwen と通話できるようにする中継です。`127.0.0.1` の HTTPS/WSS（`/v1/validation/qwen-call`）で待ち受け、実機とは USB の `adb reverse` で接続します。**商用の通話基盤（ECS/TLS・利用枠・課金連携）の代わりではなく、本番利用・公開には使えません。**

- 端末は匿名端末アクセストークン（後述の `POST /v1/device/tokens` で取得）を `call.start` で送ります。中継は検証スタック（`halolang-validation-api`）の `DeviceTokenSecretArn` の鍵で署名・発行者・対象・期限を検証し、検証ユーザー以外を `CALL_NOT_AUTHORIZED` で拒否します。同時通話は1件までです。
- AI 応答は応答単位でいったん保持します。最初の音声が届いた時点から Amazon Transcribe（東京）へ音声を流して文字起こしを並行して進め、応答完了後に Qwen 字幕と文字起こしの両方を OpenAI のモデレーションで検査します（字幕の検査は文字起こしの完了待ちと並行し、両者が一致した場合は文字起こしの再検査を省きます）。合格した応答の音声だけを、応答順に端末へ送ります。字幕は正規化後に文字起こしと一致した場合だけ付けます。日本語などは表記ゆれで一致せず字幕が出ないことがあります。検査失敗・タイムアウトでは音声を送らず、3回連続で失敗すると通話を止めます。
- 応答ごとの所要時間（`qwen_validation_response_timing`。発話終了から初回音声・解放まで、生成時間、応答完了後の検査時間とその内訳）を、数値だけで `%LOCALAPPDATA%\HaloLang\local-api\qwen-validation-relay.log` に追記します。
- ユーザー発話の内容検査は未実装です。字幕は仕様どおり AI の読み上げ応答だけに表示し、ユーザーの発話は表示しません。商用の「音声・字幕対応確認」の受け入れ基準は満たしていません。
- 上限は通話10分、無音90秒、応答60件です。音声・会話本文は保存・ログ出力しません。

起動（`setup-local-https.ps1` 実施済み、AWS プロファイル `halolang-validation`、Secrets Manager の `halolang-call-debugkey` に Qwen キーが必要）：

```powershell
.\services\api\scripts\start-qwen-validation-relay.ps1 -Workspace <Qwen workspace ID> -DeviceSerial <adb のシリアル>
```

スクリプトの実行は、実音声を Qwen・Transcribe・OpenAI へ送る検証を行うことの明示確認を兼ねます。秘密情報はこのプロセスの環境変数にだけ置き、終了時に削除します。アプリ側のビルド設定は `apps\mobile\README.md` の「Qwen 検証通話」を参照してください。

## 匿名端末認証

HaloLang はアカウントを持たず、アプリが生成した端末 ID（UUID v4）を利用者の区別に使います。API Gateway にはオーソライザーを置かず、Lambda（`src/handlers/device-api.ts`、`src/security/device-token.ts`）がチャレンジ・端末証明・アクセストークンを検証します。

| API | 動作 |
|---|---|
| `POST /v1/device/challenges` | 認証不要。本文は `{}`。32バイトの base64url `challenge` と `expiresAt`（UNIX 秒）を `200` で返す。有効期間は300秒で1回限り。送信元 IP ごとに1分30回まで |
| `POST /v1/device/tokens` | 認証不要。本文は `deviceId`（UUID v4）、`challenge`、`platform`（`ios` / `android` / `local`）と、プラットフォームごとの証明（下記）。成功すると `200` で `accessToken` と `expiresAt` を返す。送信元 IP ごとに1分30回、端末 ID ごとに1分10回まで |

- **iOS（App Attest）**：初回は `keyId` と `attestation`、2回目以降は `keyId` と `assertion` を送ります。client data hash は `SHA-256("<challenge>.<deviceId>")` です。サーバーが鍵を知らない場合は `401 ATTESTATION_REQUIRED` を返すので、アプリは鍵を作り直して `attestation` からやり直します。検証済みの公開鍵とカウンターは `DEVICE#<deviceId>` / `DEVICE` 項目に保存し、最終利用から90日の TTL を設定します。
- **Android（Play Integrity）**：標準ではなくクラシックリクエストで `integrityToken` を取得して送ります。nonce は `SHA-256("<challenge>.<deviceId>")` の base64url（パディングなし）です。サーバーは Google の `decodeIntegrityToken` で復号し、nonce・パッケージ名・5分以内の発行時刻・`PLAY_RECOGNIZED`・`MEETS_DEVICE_INTEGRITY`（設定時は証明書ダイジェストも）を確認します。
- **local**：`CHAT_ENV=local` のローカルサーバーだけで有効です（「ローカル HTTPS 動作確認」を参照）。
- チャレンジはハッシュ化して `DEVICE_CHALLENGE#<SHA-256>` / `CHALLENGE` 項目に保存し、使用時に削除します。期限切れ・使用済み・証明の不一致は `401 ATTESTATION_FAILED`、本文の形式違反は `400 VALIDATION_ERROR`、回数超過は `429 RATE_LIMITED` です。

`accessToken` は HS256 の JWT（発行者 `halolang-api`、対象 `halolang-app`、主体は端末 ID）で、有効期間は15分です。サーバー側での失効リストはなく、期限まで有効です。`/v1/device/*` と `/health` 以外の API には `Authorization: Bearer <accessToken>` を付けます。トークンがない・無効・期限切れの場合は `401 UNAUTHENTICATED` を返し、アプリはトークンを1回だけ取り直して再送します。DynamoDB 上の利用者キーは `device:<端末 ID>`（例：`OWNER#device:<端末 ID>`、`SESSION#device:<端末 ID>`）です。運用で利用を止める端末は `BLOCKED_DEVICE#<端末 ID の SHA-256>` / `DEVICE` 項目で判定し、対象 API は `403` を返します。

本番 Lambda の環境変数（SAM が設定します。値をリポジトリやアプリに含めないでください）：

| 環境変数 | 内容 |
|---|---|
| `DEVICE_TOKEN_SECRET` | 必須。アクセストークンの署名鍵。32バイト以上のランダム値を Secrets Manager に置く |
| `APPLE_APP_ID` | 任意。`<Team ID>.<Bundle ID>`。設定すると iOS の App Attest 検証を有効にする |
| `APPLE_APP_ATTEST_ENVIRONMENT` | `production`（既定）または `development`。開発署名のビルドは `development` |
| `GOOGLE_PLAY_PACKAGE_NAME` | 任意。設定すると Android の Play Integrity 検証を有効にする |
| `PLAY_INTEGRITY_SERVICE_ACCOUNT_JSON` | `GOOGLE_PLAY_PACKAGE_NAME` 設定時は必須。Play Integrity API を呼べるサービスアカウントの JSON 鍵。Secrets Manager に置く |
| `PLAY_INTEGRITY_CERT_DIGESTS` | 任意。許可するアプリ署名証明書の SHA-256 ダイジェスト（Play Integrity の `certificateSha256Digest` と同じ表記）をカンマ区切りで指定 |

`APPLE_APP_ID` と `GOOGLE_PLAY_PACKAGE_NAME` のどちらも設定されていない場合、Lambda は起動時に失敗します。

## 商用チャット API

送信先は `POST <ChatApiUrl>/v1/chat/responses` です。`Authorization: Bearer <匿名端末アクセストークン>`、`Content-Type: application/json`、`Accept: text/event-stream` を指定します。本文の `history` は空配列にし、送受信済みの会話の続きは `continuation: true` を指定します。同じ端末 ID の保存済み文脈を使い、続きの会話が期限切れなどで見つからない場合は `404` を返します。一時セッションは発行しません。

アプリの既存 WebRTC クライアントと[旧テキスト通話 API 契約](../../docs/architecture/013_call-session-api-contract.md)は検証用です。初版で予定する Premium 通話は AWS 中継経由の Qwen Realtime ですが、商用中継・利用枠・再生前安全性検査は未実装です（検証端末限定の PC 中継は上記を参照）。AWS 検証環境では `CalibratedCallCost=disabled`、`ENABLE_COMMERCIAL_CALLS=false`、`salesOpen: false` を維持し、実際の設定も確認してください。旧中継の商用化や、API キーをアプリへ設定することで代替しないでください。

サーバー側の会話履歴 API（`/v1/chat/history*`）、アカウント削除 API（`/v1/account/*`）、問い合わせ API（`/v1/contact`）、一時セッション API（`/v1/sessions/*`）は撤去済みです。以下はいずれも匿名端末アクセストークンが必要です。

| API | 動作 |
|---|---|
| `POST /v1/ai-reports` | 生成が完了した同じ端末の AI 応答を `requestId` と `reason`（`harmful` / `sexual` / `hate` / `other`）のみで通報。応答が生成されてから7日以内。同じ応答への再送は重複登録しない |
| `GET /v1/billing/catalog?store=apple`（または `google`） | 検証待ちの間は `salesOpen: false` と復元用の `accountBinding` のみを返し、商品 ID は返さない |
| `POST /v1/billing/purchases` / `GET /v1/billing/entitlement` | 購入時の `store` と `reference` をストア API で検証して登録し、利用権照会時もストアの状態を再確認する |
| `GET` / `POST` / `DELETE /v1/feedback/{conversationId}` | 同じ端末の会話の振り返りを取得・生成・削除する。Standard 以上のみ生成可能。既存結果の取得・削除は失効後も可能（ステージ 2 で撤去予定） |
| `GET /v1/feedback/daily` / `POST /v1/feedback/daily/chat`・`/call` / `DELETE /v1/feedback/daily/{日付}/{chat\|call}` | 日次の振り返り（ステージ 2 で撤去予定） |
| `GET /v1/occupations/{occupation}/scenes` | 全プラン。職業別シナリオの場面カタログ（場面 ID・表示文言・語彙の表示用項目）を返す。プロンプト用の項目は返さない。`none`・未知の職業は `404` |
| `GET /v1/learning-records` | 全プラン（解約後も可）。同じ端末の学習記録を `lastUsedAt` の降順で返す。現在の職業設定に存在する ID だけを返す（ステージ 2 で撤去予定） |
| `DELETE /v1/learning-records/{learningLanguage}/{occupation}` / `DELETE /v1/learning-records` | 全プラン。学習記録を個別／全件削除し `204`。不正値は `400`。端末ごとに1分10回まで（ステージ 2 で撤去予定） |

上表は Lambda の実装です。現行の SAM テンプレート（`template.yaml`）の API Gateway が公開するのは、`/v1/device/*`、`/v1/chat/responses`、`/v1/calls*`、`/v1/ai-reports`、`/v1/billing/*`、`/v1/feedback/{conversationId}`、検証スタックの `/v1/validation/call-access` だけです。日次の振り返り・職業別場面・学習記録のルートは SAM には定義していません。

**職業別シナリオ**：`POST /v1/chat/responses` の本文に任意の `scenario: { "occupation": "<職業コード>", "sceneId": "<場面 ID>" }` を指定できます。`conversationMode: "business"` のチャットだけが対象で、Standard / Premium 以外は費用予約より前に `403 NOT_AVAILABLE`、`business` 以外・設定にない値は `400 VALIDATION_ERROR`、通話ターンは `403`、職業設定の未読込は `503` を返します。場面は会話の最初の送信で確定し、保存済み会話と一致しない場合は `409 CONVERSATION_SETTINGS_CONFLICT` です。`scenario` は冪等性の指紋に含めます。職業・場面・語彙は `services/api/config/ai/occupation-config.yml` で管理し、起動時に検証します。詳細は[職業別学習 設計](../../docs/architecture/017_occupation-learning-design.md)を参照してください。

**学習記録**（ステージ 2 で端末内保存へ移行予定）：場面付き会話の応答保存後に、会話テーブルの `OWNER#device:<端末 ID>` / `LEARNING#<学習言語>#<職業>` 項目へ練習場面 ID、提示・使用した語彙 ID、振り返りのヒント回数、最終利用日時を保存します。本文は保存せず、最終利用から365日の TTL を設定します。更新に失敗しても会話・振り返りは失敗させず、ログに本文・ID を出しません。学習記録の削除 API で削除します。

SAM の `OperationsTable` にある `OperationsQueue` インデックスの `AI_REPORTS` パーティションで通報の受付を確認できます。記録は30日間の TTL を持ち、本文は添付しません。公開前に担当者と閲覧権限を決めてください。

テキストチャットには全プランとも商品としての日次・固定件数枠はありません。同時生成ロックと端末・IP 単位の短時間保護は維持します。振り返り生成の設定は別です。

**無料チャットの採算保護**：端末 ID ごとに UTC 暦月で推定原価を15円まで予約します。利用者への請求でもプロバイダーの実課金額でもありません。`CalibratedFreeChatCost` の既定値 `disabled` では無料の外部 AI 処理を開始しません。校正後のみ `モデルID:入力係数:出力係数:固定分` を設定します。入力・出力係数は正整数、固定分は非負整数で、すべてマイクロ円（100万分の1円）単位です。

- 予約額 = `指示文と実際に送る履歴・今回の入力を含む JSON の UTF-8 バイト数 × 入力係数 + 512（最大出力トークン数）× 出力係数 + 固定分`。入力バイト数は課金トークン数ではありません。キャッシュ割引・推定と実使用との差額の返却は前提にしません。
- `docs/strategy/pricing-simulation.md` の入力・出力単価と為替を校正の出発点とし、現行の対象モデルの料金・為替、最大文脈、言語や文字種ごとの実測 usage、出力上限、前後の安全性検査・固定分を確認し、過小評価しない係数を切り上げて承認します。机上の1往復平均・月約12円から固定件数には換算しません。単価・モデル・プロンプト等が変われば一旦停止して再校正します。
- 料金係数の未設定・不正・モデル不一致は `503 SERVICE_UNAVAILABLE`。予約すると15円を超える場合は `429 FREE_MONTHLY_COST_LIMIT` と翌 UTC 月初までの秒数の `Retry-After` を返します。短時間保護の `429 RATE_LIMITED` とは区別し、利用者には料金や購入同意ではなく再開時期を案内します。
- 検証済み利用権を照会後、安全性検査・生成より前に、DynamoDB の同一トランザクションで要求 ID の予約印と対象月の合計を条件付き更新します。予約時点の月に一度だけ算入し、予約後の安全性拒否・中断・失敗でも戻しません。要求 ID は24時間冪等（処理済みは `409`）。利用再開後の新規送信には新しい ID を使用します。月別集計と予約印は `SESSION#device:<端末 ID>` に保存します。
- 旧日次カウンタは参照せず、既存 TTL で消去します。過去件数を推定原価に変換しません。移行月の既使用分を検証できない場合、次の UTC 月初までは無料生成を停止します。公開前に検証スタックで月境界・同時要求・冪等再送、失敗時に外部 AI を呼ばないこと、実利用時の原価監視・アラーム・停止手順を確認してください。

**会話の保持**（ステージ 2 で端末内保存へ移行し、サーバー側の保存は撤去予定）：会話本文はログに出さず、直近最大20メッセージ・12,000コードポイントを保存します。最後の会話更新から90日で生成文脈から除外し、物理削除は DynamoDB TTL の非同期処理に委ねます。読み取りや振り返り操作では期限を延長しません。保持日数は環境別に上書きできません。

既存の会話項目にも保存済み TTL と最終更新＋90日の早い方を適用し、最終更新不明の会話は文脈として使いません。新コードのデプロイだけでは既存項目の TTL は書き換わりません。Cognito 時代の `cognito:` で始まる利用者キーの項目は新しいコードから参照されないため、公開前に書き込みを停止した状態で棚卸しして削除してください。

### AWS へのデプロイ

> SAM テンプレートは暫定です。インフラは後続ステージで CDK に置き換えます。

1. OpenAI API キー、冪等性 HMAC 鍵（32バイト以上）、匿名端末トークンの署名鍵（32バイト以上。冪等性 HMAC 鍵とは別の値）を、Secrets Manager に別々のプレーンテキスト値として登録します。検証環境では `validation-identity.yaml`（スタック `halolang-validation-identity`）が冪等性 HMAC 鍵・端末トークン署名鍵・デプロイ用バケットを作成し、ARN を出力します。このスタックを更新すると旧 Cognito User Pool は削除されるため、変更差分を確認して事前承認を得てください。検証・本番は別スタック・別設定・別の鍵にします。
2. iOS を対象にする場合は Apple Developer で App Attest を有効にし、`AppleAppId`（`<Team ID>.<Bundle ID>`）を決めます。開発署名のビルドで検証する場合だけ `AppleAppAttestEnvironment=development` にします。
3. Android を対象にする場合は Google Play Console でアプリと Google Cloud プロジェクトを Play Integrity API に連携し、`decodeIntegrityToken` を呼べるサービスアカウントの JSON 鍵を Secrets Manager に登録します（`PlayIntegritySecretArn`）。必要に応じて `PlayIntegrityCertDigests` に許可する署名証明書のダイジェストを指定します。
4. API Gateway REST API のレスポンスストリーミング対応リージョンで、リポジトリルートから次を実行します。AWS 変更・課金は事前承認を得てください。`sam deploy --guided` で `OpenAiSecretArn`、`IdempotencySecretArn`、`DeviceTokenSecretArn`、`AppleAppId`・`AppleAppAttestEnvironment`、`GooglePlayPackageName`・`PlayIntegritySecretArn`・`PlayIntegrityCertDigests` を確認し、未校正の `CalibratedFreeChatCost` と `CalibratedCallCost` は `disabled` のままとします。`AppleAppId` と `GooglePlayPackageName` の少なくとも一方が必要で、`GooglePlayPackageName` を指定する場合は `PlayIntegritySecretArn` も必要です（テンプレートの Rules で検証します）。既存スタックから更新する場合は、削除された `CognitoUserPoolArn`・`CognitoClientId`・`EnableAccountDeletion` を設定から除き、アカウント削除ワーカー・履歴・削除・問い合わせのルートが削除される差分を確認してください。

```powershell
npm run api:build
sam validate --lint --template-file services\api\template.yaml
sam deploy --guided --template-file services\api\template.yaml
```

検証専用通話 API（`validation-call-template.yaml`）も Cognito を使わず、`DeviceTokenSecretArn`（チャット API と同じ鍵）で `Authorization: Bearer` の匿名端末トークンを検証します。

通話遅延の診断は既定で無効です。`halolang-validation-api` スタックで `EnableCallTimingDiagnostics=true` を指定した場合のみ、成功した通話ターンの処理区間の所要時間を CloudWatch Logs に記録します。診断項目に会話本文・音声・認証情報・利用者や通話の識別子は含めませんが、Lambda が付与するリクエスト ID などは別途ログに含まれます。ログの保持期間は14日です。計測後は `false` に戻してください。

`EnableCallLowReasoningExperiment` は既定で無効です。検証スタックで `true` を指定すると、`ValidationUnlimitedChatSubject` に一致する端末の通話に限り、同じモデルで `reasoning.effort=low` を指定します。通常のチャット、安全性検査と原価予約は変えません。採用前に応答品質・遅延・費用を検証し、終了後は `false` に戻してください。

### 配布用 Flutter の接続設定

ログインはなく、Cognito 関連の `--dart-define` は不要です。`COMMERCIAL_CHAT_API_BASE_URL` には SAM の `ChatApiUrl` 出力（ステージまで）を設定し、`/v1/chat/responses` は付けません。シークレット・トークンはビルド引数に渡しません。アプリ側のビルド設定は `apps\mobile\README.md` を参照してください。

検証環境では、両 OS の実機で端末証明（iOS は初回 attestation と2回目以降の assertion、Android は Play Integrity）によるトークン取得、期限切れ後の再取得、`401 ATTESTATION_REQUIRED` からの再証明、チャットの同意後の SSE 受信、端末ごとの利用枠の分離、通報が運用キューに届くことを確認してください。正式な法務確認は別途必要です。公開条件を満たすまでは実利用者のデータを扱わないでください。

### 課金・振り返りの公開設定

- **課金**：SAM の `StoreBillingSecretArn` に Secrets Manager の JSON を指定し、アプリに `--dart-define=ENABLE_STORE_BILLING=true` を渡します。JSON には固定の `bindingSecret`（32バイト以上）と、提供するストアの `apple` または `google` を設定します。各ストアには `appId`、`privateKey`、`products`（`standard`、`premium`）が必要です。Apple はさらに `issuer` と `keyId`、Google は `clientEmail` が必要です。`sandbox`（Apple）と `allowTestPurchases`（Google）は検証環境だけで有効にします。`bindingSecret` を変更すると既存の購入を照合できなくなります。
- **チャットの利用権**：サーバーはストア検証結果からビジネスモード・女性の声・無料対象外の学習言語を認可します。有料プランには無料の月間採算保護を適用しません。購入・復元は実装済みですが、プラン変更とストアからの更新通知は未実装です。返金・期限切れは次回のストア照会時に反映します。公開前に対象 OS の購入・保留・復元・失効を両ストアのテスト環境で確認してください。
- **テキストの振り返り**：課金設定に加え、SAM の `FeedbackDailyLimit` に正の値を設定し、アプリに `--dart-define=ENABLE_CHAT_FEEDBACK=true` を渡します。サーバーの既定値は `0`（無効）です。アプリで同意を得て本人の保存済み発言から生成し、5軸のスコアと定型ヒント ID だけを会話と同じ項目に保存します。通話の振り返りは対象外です。
- **新規販売**：課金設定があっても `/v1/billing/catalog` は `salesOpen: false` と本人の復元用 `accountBinding` だけを返し、商品 ID は返しません。配布アプリは購入を開始せず、復元・取引の検証・既存の権利照会は継続します。旧アプリは新契約で復元できないため更新が必要です。ストア側でも商品を一般販売にしないでください。初版には Premium 通話を含める計画ですが、通話機能が使えない状態では販売しません。
- **商用通話**：初版の通話方式は AWS 中継経由の Qwen Realtime です。商用中継・利用枠、認証済み結合検証、音声安全性検査、原価係数の校正、両 OS の実機受入、事業者の保持条件、法務・セキュリティ・ストア審査は未完了です。これらを検証するまで `ENABLE_COMMERCIAL_CALLS` と販売を有効化せず、配布版の通話メニュー・ルートは無効のままにします。

### 直接 WebRTC のプロバイダー検証（公開 API ではありません）

検証専用プロジェクト・予算上限を用意し、専用キーをローカル環境変数 `HALOLANG_WEBRTC_PROBE_API_KEY` に設定して、ルートで `npm run api:probe:webrtc` を実行します。本番キーは使わないでください。表示される1回限りのローカル URL は共有しません。ブラウザーでボタンを押したときだけ、固定モデルと試験文を使う1セッションを開始します。SDP はサーバー経由で交換し、メディアはブラウザーとプロバイダーで直接接続します。マイク・カメラ・音声再生は使用しません。

開始後20秒で、サーバーが [Create call](https://developers.openai.com/api/reference/resources/realtime/subresources/calls/methods/create) の `Location` で得た ID に [Hang up](https://developers.openai.com/api/reference/resources/realtime/subresources/calls/methods/hangup) を要求します。ブラウザーの終了操作なしで通話が切れたかを確認してください。**停止 API の受付、端末の切断、プロバイダーの課金停止は別の証跡**です。接続前の切断、タイムアウト、応答喪失は成功扱いにしません。停止を確認できない場合は検証プロジェクトで残存セッションと利用量を確認し、無条件に作り直さないでください。

この検証が成功しても販売は解禁されません。音声を再生しない検証は「検査が済むまで再生できず、許可された音声だけが後から再生される」ことの証明ではありません。販売前に両 OS で、正常・拒否・検査タイムアウト時の出力順序、アプリ強制終了時・枠到達時のサーバー停止と利用量精算、期限切れ後の再接続拒否を確認します。端末のミュートだけに依存する方式は採用しません。外部での安全性検証完了、製品用の認可・予約・履歴削除の実装、正式文書の承認がそろった後にのみ、別の変更として商品を公開します。
